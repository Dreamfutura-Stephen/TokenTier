package core

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/url"
	"sort"
	"strings"
	"time"
)

var ErrNoRouteChainConfigured = errors.New("no route chain configured")

type RouteFailureType string

const (
	RouteFailureNone                   RouteFailureType = ""
	RouteFailureCircuitOpen            RouteFailureType = "circuit_open"
	RouteFailureQuotaExhausted         RouteFailureType = "quota_exhausted"
	RouteFailureBalanceInsufficient    RouteFailureType = "balance_insufficient"
	RouteFailureModelCallFailed        RouteFailureType = "model_call_failed"
	RouteFailureModelUnavailable       RouteFailureType = "model_unavailable"
	RouteFailureProviderError          RouteFailureType = "provider_error"
	RouteFailureNetworkUnreachable     RouteFailureType = "network_unreachable"
	RouteFailureTimeoutConnect         RouteFailureType = "timeout_connect"
	RouteFailureTimeoutRead            RouteFailureType = "timeout_read"
	RouteFailureAuthInvalid            RouteFailureType = "auth_invalid"
	RouteFailureUnknownUpstreamFailure RouteFailureType = "unknown_upstream_failure"
)

type RouteFailureDecision string

const (
	RouteDecisionAdvance RouteFailureDecision = "advance"
	RouteDecisionStop    RouteFailureDecision = "stop"
)

type ProviderChannel struct {
	ChannelID   string
	OwnerPeerID string
	Name        string
	VendorType  string
	BaseURL     string
	Status      string
}

type ChannelModel struct {
	ChannelModelID string
	ChannelID      string
	ModelName      string
	IsEnabled      bool
}

type ModelAccount struct {
	ModelAccountID   string
	ChannelModelID   string
	AccountLabel     string
	CredentialRef    string
	QuotaLimit       int64
	QuotaUsed        int64
	BalanceAvailable int64
	Status           string
	LastHealthState  string
	LastFailureType  string
}

type RouteChainEntry struct {
	RouteEntryID      string
	ChannelID         string
	ChannelName       string
	VendorType        string
	Position          int
	ChannelModelID    string
	ModelName         string
	ModelEnabled      bool
	ModelAccountID    string
	AccountLabel      string
	CredentialRef     string
	BaseURL           string
	IsEnabled         bool
	OnFailureAction   string
	AccountStatus     string
	QuotaLimit        int64
	QuotaUsed         int64
	BalanceAvailable  int64
	LastHealthState   string
	LastFailureType   string
	LastFailureReason string
	FailureCount      int
	CircuitOpenUntil  time.Time
}

type RouteSwitchLog struct {
	RequestID        string
	ChannelID        string
	RouteEntryID     string
	FromRouteEntryID string
	ToRouteEntryID   string
	AttemptNo        int
	Result           string
	FailureType      RouteFailureType
	FailureReason    string
	NoticeStatus     string
	CreatedAt        time.Time
}

type RouteNoticeEvent struct {
	RequestID          string
	ChannelID          string
	FromRouteEntryID   string
	ToRouteEntryID     string
	FailureType        RouteFailureType
	UserVisibleMessage string
	CreatedAt          time.Time
}

type RouteExecutionRequest struct {
	RequestID      string
	OwnerPeerID    string
	ChannelName    string
	OriginalModel  string
	EffectiveModel string
}

type RouteAttemptResult struct {
	Success       bool
	FailureType   RouteFailureType
	FailureReason string
}

type RouteExecutionResult struct {
	SelectedEntry *RouteChainEntry
	Attempted     []RouteSwitchLog
	Stopped       bool
	FailureType   RouteFailureType
	FailureReason string
	NoticeEvent   *RouteNoticeEvent
}

type RouteRepository interface {
	LoadRouteChain(ctx context.Context, ownerPeerID, channelName string) ([]RouteChainEntry, error)
	RecordSwitchLog(ctx context.Context, log RouteSwitchLog) error
}

type RouteHealthRepository interface {
	RecordRouteAttemptHealth(ctx context.Context, routeEntryID, modelAccountID string, success bool, failureType RouteFailureType, failureReason string, circuitOpenUntil *time.Time) error
}

type RouteNoticeHook interface {
	Emit(ctx context.Context, event RouteNoticeEvent) error
}

type LogRouteNoticeHook struct{}

func (LogRouteNoticeHook) Emit(ctx context.Context, event RouteNoticeEvent) error {
	_ = ctx
	_ = event
	return nil
}

type RouteExecutor struct {
	repo RouteRepository
	hook RouteNoticeHook
}

func NewRouteExecutor(repo RouteRepository, hook RouteNoticeHook) *RouteExecutor {
	if hook == nil {
		hook = LogRouteNoticeHook{}
	}
	return &RouteExecutor{repo: repo, hook: hook}
}

func (e *RouteExecutor) Execute(ctx context.Context, req RouteExecutionRequest, attemptFn func(context.Context, RouteChainEntry) RouteAttemptResult) (*RouteExecutionResult, error) {
	if e.repo == nil || req.ChannelName == "" || req.OwnerPeerID == "" {
		return nil, ErrNoRouteChainConfigured
	}
	entries, err := e.repo.LoadRouteChain(ctx, req.OwnerPeerID, req.ChannelName)
	if err != nil {
		return nil, err
	}
	if len(entries) == 0 {
		return nil, ErrNoRouteChainConfigured
	}

	sort.Slice(entries, func(i, j int) bool { return entries[i].Position < entries[j].Position })
	result := &RouteExecutionResult{Attempted: make([]RouteSwitchLog, 0, len(entries))}

	for i, entry := range entries {
		if skipReason, shouldSkip := routeEntrySkipReason(entry); shouldSkip {
			logLine := RouteSwitchLog{
				RequestID:     req.RequestID,
				ChannelID:     entry.ChannelID,
				RouteEntryID:  entry.RouteEntryID,
				AttemptNo:     i + 1,
				Result:        "SKIPPED",
				FailureReason: skipReason,
				NoticeStatus:  "SKIPPED",
				CreatedAt:     time.Now().UTC(),
			}
			result.Attempted = append(result.Attempted, logLine)
			if err := e.recordSwitchLog(ctx, logLine); err != nil {
				return nil, err
			}
			continue
		}

		attempt := attemptFn(ctx, entry)
		if attempt.Success {
			if err := e.recordAttemptHealth(ctx, entry, attempt, true); err != nil {
				return nil, err
			}
			logLine := RouteSwitchLog{
				RequestID:    req.RequestID,
				ChannelID:    entry.ChannelID,
				RouteEntryID: entry.RouteEntryID,
				AttemptNo:    i + 1,
				Result:       "SUCCESS",
				NoticeStatus: "SKIPPED",
				CreatedAt:    time.Now().UTC(),
			}
			result.Attempted = append(result.Attempted, logLine)
			result.SelectedEntry = &entry
			if err := e.recordSwitchLog(ctx, logLine); err != nil {
				return nil, err
			}
			return result, nil
		}

		decision := classifyDecision(attempt.FailureType)
		if err := e.recordAttemptHealth(ctx, entry, attempt, false); err != nil {
			return nil, err
		}
		nextIndex := nextRunnableRouteIndex(entries, i+1)
		if decision == RouteDecisionStop || nextIndex == -1 {
			notice := buildNoticeEvent(req, entry, "", attempt)
			noticeStatus := emitNotice(ctx, e.hook, &notice)
			logLine := RouteSwitchLog{
				RequestID:     req.RequestID,
				ChannelID:     entry.ChannelID,
				RouteEntryID:  entry.RouteEntryID,
				AttemptNo:     i + 1,
				Result:        "STOPPED",
				FailureType:   attempt.FailureType,
				FailureReason: attempt.FailureReason,
				NoticeStatus:  noticeStatus,
				CreatedAt:     time.Now().UTC(),
			}
			result.Attempted = append(result.Attempted, logLine)
			result.Stopped = true
			result.FailureType = attempt.FailureType
			result.FailureReason = attempt.FailureReason
			result.NoticeEvent = &notice
			if err := e.recordSwitchLog(ctx, logLine); err != nil {
				return nil, err
			}
			return result, nil
		}

		next := entries[nextIndex]
		notice := buildNoticeEvent(req, entry, next.RouteEntryID, attempt)
		noticeStatus := emitNotice(ctx, e.hook, &notice)
		logLine := RouteSwitchLog{
			RequestID:        req.RequestID,
			ChannelID:        entry.ChannelID,
			RouteEntryID:     entry.RouteEntryID,
			FromRouteEntryID: entry.RouteEntryID,
			ToRouteEntryID:   next.RouteEntryID,
			AttemptNo:        i + 1,
			Result:           "SWITCHED",
			FailureType:      attempt.FailureType,
			FailureReason:    attempt.FailureReason,
			NoticeStatus:     noticeStatus,
			CreatedAt:        time.Now().UTC(),
		}
		result.Attempted = append(result.Attempted, logLine)
		result.NoticeEvent = &notice
		if err := e.recordSwitchLog(ctx, logLine); err != nil {
			return nil, err
		}
	}

	return result, nil
}

func (e *RouteExecutor) recordSwitchLog(ctx context.Context, logLine RouteSwitchLog) error {
	if e == nil || e.repo == nil {
		return nil
	}
	if err := e.repo.RecordSwitchLog(ctx, logLine); err != nil {
		return fmt.Errorf("record route switch log: %w", err)
	}
	return nil
}

func (e *RouteExecutor) recordAttemptHealth(ctx context.Context, entry RouteChainEntry, attempt RouteAttemptResult, success bool) error {
	if e == nil || e.repo == nil {
		return nil
	}
	healthRepo, ok := e.repo.(RouteHealthRepository)
	if !ok {
		return nil
	}
	var openUntil *time.Time
	if !success {
		openUntil = nextCircuitOpenUntil(entry, attempt.FailureType)
	}
	if err := healthRepo.RecordRouteAttemptHealth(ctx, entry.RouteEntryID, entry.ModelAccountID, success, attempt.FailureType, attempt.FailureReason, openUntil); err != nil {
		return fmt.Errorf("record route attempt health: %w", err)
	}
	return nil
}

func routeEntrySkipReason(entry RouteChainEntry) (string, bool) {
	switch {
	case !entry.IsEnabled:
		return "route_entry_disabled", true
	case !entry.ModelEnabled:
		return "channel_model_disabled", true
	case strings.EqualFold(entry.AccountStatus, "DISABLED"):
		return "model_account_disabled", true
	case strings.EqualFold(entry.AccountStatus, "COOLDOWN"):
		return "model_account_cooldown", true
	case strings.EqualFold(entry.LastHealthState, "CIRCUIT_OPEN") && entry.CircuitOpenUntil.After(time.Now().UTC()):
		return "provider_circuit_open", true
	default:
		return "", false
	}
}

func nextRunnableRouteIndex(entries []RouteChainEntry, start int) int {
	for idx := start; idx < len(entries); idx++ {
		if _, shouldSkip := routeEntrySkipReason(entries[idx]); shouldSkip {
			continue
		}
		return idx
	}
	return -1
}

func classifyDecision(failureType RouteFailureType) RouteFailureDecision {
	switch failureType {
	case RouteFailureQuotaExhausted, RouteFailureBalanceInsufficient, RouteFailureModelCallFailed, RouteFailureModelUnavailable, RouteFailureProviderError, RouteFailureAuthInvalid:
		return RouteDecisionAdvance
	case RouteFailureNetworkUnreachable, RouteFailureTimeoutConnect, RouteFailureTimeoutRead, RouteFailureUnknownUpstreamFailure:
		return RouteDecisionStop
	default:
		return RouteDecisionStop
	}
}

func nextCircuitOpenUntil(entry RouteChainEntry, failureType RouteFailureType) *time.Time {
	switch failureType {
	case RouteFailureProviderError, RouteFailureNetworkUnreachable, RouteFailureTimeoutConnect, RouteFailureTimeoutRead, RouteFailureUnknownUpstreamFailure:
		if entry.FailureCount+1 < 3 {
			return nil
		}
	case RouteFailureQuotaExhausted, RouteFailureBalanceInsufficient, RouteFailureAuthInvalid:
		// These are account-state failures. Keep them observable, but do not rely on repeated failing calls.
	default:
		return nil
	}

	duration := time.Minute
	if failureType == RouteFailureQuotaExhausted || failureType == RouteFailureBalanceInsufficient || failureType == RouteFailureAuthInvalid {
		duration = 15 * time.Minute
	}
	openUntil := time.Now().UTC().Add(duration)
	return &openUntil
}

func buildNoticeEvent(req RouteExecutionRequest, from RouteChainEntry, toRouteEntryID string, attempt RouteAttemptResult) RouteNoticeEvent {
	message := attempt.FailureReason
	if message == "" {
		message = string(attempt.FailureType)
	}
	if classifyDecision(attempt.FailureType) == RouteDecisionStop {
		message = fmt.Sprintf("route stopped on %s: %s", from.AccountLabel, message)
	} else {
		message = fmt.Sprintf("route switched after %s: %s", from.AccountLabel, message)
	}
	return RouteNoticeEvent{
		RequestID:          req.RequestID,
		ChannelID:          from.ChannelID,
		FromRouteEntryID:   from.RouteEntryID,
		ToRouteEntryID:     toRouteEntryID,
		FailureType:        attempt.FailureType,
		UserVisibleMessage: message,
		CreatedAt:          time.Now().UTC(),
	}
}

func emitNotice(ctx context.Context, hook RouteNoticeHook, notice *RouteNoticeEvent) string {
	if hook == nil || notice == nil {
		return "SKIPPED"
	}
	if err := hook.Emit(ctx, *notice); err != nil {
		return "FAILED"
	}
	return "SENT"
}

func ClassifyRouteFailure(err error, statusCode int, body string) RouteFailureType {
	if err != nil {
		msg := strings.ToLower(err.Error())
		var netErr net.Error
		if errors.As(err, &netErr) {
			if netErr.Timeout() {
				return RouteFailureTimeoutRead
			}
			return RouteFailureNetworkUnreachable
		}
		var opErr *net.OpError
		if errors.As(err, &opErr) {
			if opErr.Timeout() {
				return RouteFailureTimeoutConnect
			}
			return RouteFailureNetworkUnreachable
		}
		var urlErr *url.Error
		if errors.As(err, &urlErr) {
			if urlErr.Timeout() {
				return RouteFailureTimeoutConnect
			}
			return RouteFailureNetworkUnreachable
		}
		switch {
		case strings.Contains(msg, "connection refused"), strings.Contains(msg, "no such host"), strings.Contains(msg, "network is unreachable"), strings.Contains(msg, "tls"):
			return RouteFailureNetworkUnreachable
		case strings.Contains(msg, "timeout"):
			return RouteFailureTimeoutRead
		}
	}

	text := strings.ToLower(body)
	switch {
	case statusCode == 401 || strings.Contains(text, "invalid api key") || strings.Contains(text, "unauthorized"):
		return RouteFailureAuthInvalid
	case statusCode == 402 || strings.Contains(text, "insufficient balance") || strings.Contains(text, "not enough balance") ||
		strings.Contains(text, "balance_not_enough") || strings.Contains(text, "insufficient funds") ||
		strings.Contains(text, "payment required") || strings.Contains(text, "欠费") || strings.Contains(text, "余额不足") ||
		strings.Contains(text, "账户余额") && strings.Contains(text, "不足"):
		return RouteFailureBalanceInsufficient
	case statusCode == 429 || strings.Contains(text, "quota") || strings.Contains(text, "rate limit") ||
		strings.Contains(text, "too many requests") || strings.Contains(text, "额度") || strings.Contains(text, "限流"):
		return RouteFailureQuotaExhausted
	case statusCode >= 500 || strings.Contains(text, "provider error"):
		return RouteFailureProviderError
	case strings.Contains(text, "model unavailable") || strings.Contains(text, "unsupported model"):
		return RouteFailureModelUnavailable
	case statusCode >= 400:
		return RouteFailureModelCallFailed
	default:
		return RouteFailureUnknownUpstreamFailure
	}
}
