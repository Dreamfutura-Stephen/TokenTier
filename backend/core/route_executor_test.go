package core

import (
	"context"
	"errors"
	"testing"
	"time"
)

type fakeRouteRepo struct {
	entries []RouteChainEntry
	logs    []RouteSwitchLog
	health  []fakeHealthRecord
	err     error
}

type fakeHealthRecord struct {
	routeEntryID     string
	modelAccountID   string
	success          bool
	failureType      RouteFailureType
	failureReason    string
	circuitOpenUntil *time.Time
}

func (f *fakeRouteRepo) LoadRouteChain(ctx context.Context, ownerPeerID, channelName string) ([]RouteChainEntry, error) {
	_ = ctx
	_ = ownerPeerID
	_ = channelName
	if len(f.entries) == 0 {
		return nil, ErrNoRouteChainConfigured
	}
	return f.entries, nil
}

func (f *fakeRouteRepo) RecordSwitchLog(ctx context.Context, logLine RouteSwitchLog) error {
	_ = ctx
	if f.err != nil {
		return f.err
	}
	f.logs = append(f.logs, logLine)
	return nil
}

func (f *fakeRouteRepo) RecordRouteAttemptHealth(ctx context.Context, routeEntryID, modelAccountID string, success bool, failureType RouteFailureType, failureReason string, circuitOpenUntil *time.Time) error {
	_ = ctx
	f.health = append(f.health, fakeHealthRecord{
		routeEntryID:     routeEntryID,
		modelAccountID:   modelAccountID,
		success:          success,
		failureType:      failureType,
		failureReason:    failureReason,
		circuitOpenUntil: circuitOpenUntil,
	})
	return nil
}

type fakeNoticeHook struct {
	events []RouteNoticeEvent
	err    error
}

func (f *fakeNoticeHook) Emit(ctx context.Context, event RouteNoticeEvent) error {
	_ = ctx
	f.events = append(f.events, event)
	return f.err
}

func TestRouteExecutorStrictOrderAndFallback(t *testing.T) {
	repo := &fakeRouteRepo{entries: []RouteChainEntry{
		{RouteEntryID: "e1", ChannelID: "c1", Position: 1, AccountLabel: "a1", IsEnabled: true, ModelEnabled: true},
		{RouteEntryID: "e2", ChannelID: "c1", Position: 2, AccountLabel: "a2", IsEnabled: true, ModelEnabled: true},
		{RouteEntryID: "e3", ChannelID: "c1", Position: 3, AccountLabel: "a3", IsEnabled: true, ModelEnabled: true},
	}}
	hook := &fakeNoticeHook{}
	executor := NewRouteExecutor(repo, hook)
	order := make([]string, 0, 3)

	result, err := executor.Execute(context.Background(), RouteExecutionRequest{
		RequestID:   "req-1",
		OwnerPeerID: "peer-1",
		ChannelName: "openai",
	}, func(ctx context.Context, entry RouteChainEntry) RouteAttemptResult {
		_ = ctx
		order = append(order, entry.RouteEntryID)
		switch entry.RouteEntryID {
		case "e1":
			return RouteAttemptResult{FailureType: RouteFailureQuotaExhausted, FailureReason: "quota"}
		case "e2":
			return RouteAttemptResult{FailureType: RouteFailureBalanceInsufficient, FailureReason: "balance"}
		default:
			return RouteAttemptResult{Success: true}
		}
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if result.SelectedEntry == nil || result.SelectedEntry.RouteEntryID != "e3" {
		t.Fatalf("expected e3 to win, got %#v", result.SelectedEntry)
	}
	if len(order) != 3 || order[0] != "e1" || order[1] != "e2" || order[2] != "e3" {
		t.Fatalf("unexpected execution order: %#v", order)
	}
	if len(repo.logs) != 3 {
		t.Fatalf("expected 3 logs, got %d", len(repo.logs))
	}
}

func TestRouteExecutorNetworkFailureStops(t *testing.T) {
	repo := &fakeRouteRepo{entries: []RouteChainEntry{
		{RouteEntryID: "e1", ChannelID: "c1", Position: 1, AccountLabel: "a1", IsEnabled: true, ModelEnabled: true},
		{RouteEntryID: "e2", ChannelID: "c1", Position: 2, AccountLabel: "a2", IsEnabled: true, ModelEnabled: true},
	}}
	hook := &fakeNoticeHook{}
	executor := NewRouteExecutor(repo, hook)
	order := []string{}

	result, err := executor.Execute(context.Background(), RouteExecutionRequest{
		RequestID:   "req-2",
		OwnerPeerID: "peer-1",
		ChannelName: "openai",
	}, func(ctx context.Context, entry RouteChainEntry) RouteAttemptResult {
		_ = ctx
		order = append(order, entry.RouteEntryID)
		return RouteAttemptResult{FailureType: RouteFailureNetworkUnreachable, FailureReason: "dns error"}
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !result.Stopped || result.FailureType != RouteFailureNetworkUnreachable {
		t.Fatalf("expected stopped network failure, got %#v", result)
	}
	if len(order) != 1 {
		t.Fatalf("expected single attempt, got %#v", order)
	}
	if len(hook.events) != 1 {
		t.Fatalf("expected one notice event")
	}
}

func TestRouteExecutorUnknownFailureStops(t *testing.T) {
	repo := &fakeRouteRepo{entries: []RouteChainEntry{
		{RouteEntryID: "e1", ChannelID: "c1", Position: 1, AccountLabel: "a1", IsEnabled: true, ModelEnabled: true},
		{RouteEntryID: "e2", ChannelID: "c1", Position: 2, AccountLabel: "a2", IsEnabled: true, ModelEnabled: true},
	}}
	executor := NewRouteExecutor(repo, &fakeNoticeHook{})

	result, err := executor.Execute(context.Background(), RouteExecutionRequest{
		RequestID:   "req-3",
		OwnerPeerID: "peer-1",
		ChannelName: "openai",
	}, func(ctx context.Context, entry RouteChainEntry) RouteAttemptResult {
		_ = ctx
		_ = entry
		return RouteAttemptResult{FailureType: RouteFailureUnknownUpstreamFailure, FailureReason: "weird provider crash"}
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !result.Stopped || result.FailureType != RouteFailureUnknownUpstreamFailure {
		t.Fatalf("expected unknown failure stop")
	}
}

func TestRouteExecutorSkipsDisabledEntriesAndLogs(t *testing.T) {
	repo := &fakeRouteRepo{entries: []RouteChainEntry{
		{RouteEntryID: "e1", ChannelID: "c1", Position: 1, AccountLabel: "disabled", IsEnabled: false, ModelEnabled: true},
		{RouteEntryID: "e2", ChannelID: "c1", Position: 2, AccountLabel: "active", IsEnabled: true, ModelEnabled: true},
	}}
	executor := NewRouteExecutor(repo, &fakeNoticeHook{})
	order := []string{}

	result, err := executor.Execute(context.Background(), RouteExecutionRequest{
		RequestID:   "req-4",
		OwnerPeerID: "peer-1",
		ChannelName: "openai",
	}, func(ctx context.Context, entry RouteChainEntry) RouteAttemptResult {
		_ = ctx
		order = append(order, entry.RouteEntryID)
		return RouteAttemptResult{Success: true}
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if result.SelectedEntry == nil || result.SelectedEntry.RouteEntryID != "e2" {
		t.Fatalf("expected e2 selected")
	}
	if len(order) != 1 || order[0] != "e2" {
		t.Fatalf("disabled entry should not be attempted: %#v", order)
	}
	if len(repo.logs) < 1 || repo.logs[0].Result != "SKIPPED" {
		t.Fatalf("expected skipped log, got %#v", repo.logs)
	}
}

func TestRouteExecutorAuthInvalidAdvances(t *testing.T) {
	repo := &fakeRouteRepo{entries: []RouteChainEntry{
		{RouteEntryID: "e1", ChannelID: "c1", Position: 1, AccountLabel: "a1", IsEnabled: true, ModelEnabled: true},
		{RouteEntryID: "e2", ChannelID: "c1", Position: 2, AccountLabel: "a2", IsEnabled: true, ModelEnabled: true},
	}}
	executor := NewRouteExecutor(repo, &fakeNoticeHook{})

	result, err := executor.Execute(context.Background(), RouteExecutionRequest{
		RequestID:   "req-5",
		OwnerPeerID: "peer-1",
		ChannelName: "openai",
	}, func(ctx context.Context, entry RouteChainEntry) RouteAttemptResult {
		_ = ctx
		if entry.RouteEntryID == "e1" {
			return RouteAttemptResult{FailureType: RouteFailureAuthInvalid, FailureReason: "bad key"}
		}
		return RouteAttemptResult{Success: true}
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if result.SelectedEntry == nil || result.SelectedEntry.RouteEntryID != "e2" {
		t.Fatalf("expected auth_invalid to advance to e2")
	}
}

func TestRouteExecutorSkipsDisabledAccountAndModel(t *testing.T) {
	repo := &fakeRouteRepo{entries: []RouteChainEntry{
		{RouteEntryID: "e1", ChannelID: "c1", Position: 1, AccountLabel: "a1", IsEnabled: true, ModelEnabled: false, AccountStatus: "ACTIVE"},
		{RouteEntryID: "e2", ChannelID: "c1", Position: 2, AccountLabel: "a2", IsEnabled: true, ModelEnabled: true, AccountStatus: "DISABLED"},
		{RouteEntryID: "e3", ChannelID: "c1", Position: 3, AccountLabel: "a3", IsEnabled: true, ModelEnabled: true, AccountStatus: "ACTIVE"},
	}}
	executor := NewRouteExecutor(repo, &fakeNoticeHook{})
	order := []string{}

	result, err := executor.Execute(context.Background(), RouteExecutionRequest{
		RequestID:   "req-5b",
		OwnerPeerID: "peer-1",
		ChannelName: "openai",
	}, func(ctx context.Context, entry RouteChainEntry) RouteAttemptResult {
		_ = ctx
		order = append(order, entry.RouteEntryID)
		return RouteAttemptResult{Success: true}
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if result.SelectedEntry == nil || result.SelectedEntry.RouteEntryID != "e3" {
		t.Fatalf("expected e3 selected after skips")
	}
	if len(order) != 1 || order[0] != "e3" {
		t.Fatalf("expected only runnable entry attempted, got %#v", order)
	}
	if len(repo.logs) != 3 {
		t.Fatalf("expected three logs, got %d", len(repo.logs))
	}
	if repo.logs[0].FailureReason != "channel_model_disabled" || repo.logs[1].FailureReason != "model_account_disabled" {
		t.Fatalf("unexpected skip reasons: %#v", repo.logs)
	}
}

func TestRouteExecutorNoticeFailureDoesNotBlock(t *testing.T) {
	repo := &fakeRouteRepo{entries: []RouteChainEntry{
		{RouteEntryID: "e1", ChannelID: "c1", Position: 1, AccountLabel: "a1", IsEnabled: true, ModelEnabled: true},
		{RouteEntryID: "e2", ChannelID: "c1", Position: 2, AccountLabel: "a2", IsEnabled: true, ModelEnabled: true},
	}}
	executor := NewRouteExecutor(repo, &fakeNoticeHook{err: errors.New("hook down")})

	_, err := executor.Execute(context.Background(), RouteExecutionRequest{
		RequestID:   "req-6",
		OwnerPeerID: "peer-1",
		ChannelName: "openai",
	}, func(ctx context.Context, entry RouteChainEntry) RouteAttemptResult {
		_ = ctx
		if entry.RouteEntryID == "e1" {
			return RouteAttemptResult{FailureType: RouteFailureQuotaExhausted, FailureReason: "quota"}
		}
		return RouteAttemptResult{Success: true}
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if repo.logs[0].NoticeStatus != "FAILED" {
		t.Fatalf("expected failed notice status, got %#v", repo.logs[0])
	}
}

func TestRouteExecutorFailsWhenSwitchLogCannotPersist(t *testing.T) {
	repo := &fakeRouteRepo{
		entries: []RouteChainEntry{
			{RouteEntryID: "e1", ChannelID: "c1", Position: 1, AccountLabel: "a1", IsEnabled: true, ModelEnabled: true},
		},
		err: errors.New("db down"),
	}
	executor := NewRouteExecutor(repo, &fakeNoticeHook{})

	_, err := executor.Execute(context.Background(), RouteExecutionRequest{
		RequestID:   "req-log-fail",
		OwnerPeerID: "peer-1",
		ChannelName: "openai",
	}, func(ctx context.Context, entry RouteChainEntry) RouteAttemptResult {
		_ = ctx
		_ = entry
		return RouteAttemptResult{Success: true}
	})
	if err == nil || err.Error() != "record route switch log: db down" {
		t.Fatalf("expected switch log persistence error, got %v", err)
	}
}

func TestRouteExecutorSwitchTargetsNextRunnableEntry(t *testing.T) {
	repo := &fakeRouteRepo{entries: []RouteChainEntry{
		{RouteEntryID: "e1", ChannelID: "c1", Position: 1, AccountLabel: "a1", IsEnabled: true, ModelEnabled: true, AccountStatus: "ACTIVE"},
		{RouteEntryID: "e2", ChannelID: "c1", Position: 2, AccountLabel: "a2", IsEnabled: true, ModelEnabled: true, AccountStatus: "DISABLED"},
		{RouteEntryID: "e3", ChannelID: "c1", Position: 3, AccountLabel: "a3", IsEnabled: true, ModelEnabled: true, AccountStatus: "ACTIVE"},
	}}
	hook := &fakeNoticeHook{}
	executor := NewRouteExecutor(repo, hook)

	result, err := executor.Execute(context.Background(), RouteExecutionRequest{
		RequestID:   "req-7",
		OwnerPeerID: "peer-1",
		ChannelName: "openai",
	}, func(ctx context.Context, entry RouteChainEntry) RouteAttemptResult {
		_ = ctx
		if entry.RouteEntryID == "e1" {
			return RouteAttemptResult{FailureType: RouteFailureQuotaExhausted, FailureReason: "quota"}
		}
		return RouteAttemptResult{Success: true}
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if result.SelectedEntry == nil || result.SelectedEntry.RouteEntryID != "e3" {
		t.Fatalf("expected e3 selected, got %#v", result.SelectedEntry)
	}
	if len(repo.logs) < 2 || repo.logs[0].ToRouteEntryID != "e3" {
		t.Fatalf("expected first switch log to point to e3, got %#v", repo.logs)
	}
	if len(hook.events) != 1 || hook.events[0].ToRouteEntryID != "e3" {
		t.Fatalf("expected notice target e3, got %#v", hook.events)
	}
}

func TestRouteExecutorDoesNotPreferSameModelOverConfiguredOrder(t *testing.T) {
	repo := &fakeRouteRepo{entries: []RouteChainEntry{
		{RouteEntryID: "e1", ChannelID: "c1", Position: 1, ModelName: "gpt-4o", AccountLabel: "a1", IsEnabled: true, ModelEnabled: true, AccountStatus: "ACTIVE"},
		{RouteEntryID: "e2", ChannelID: "c1", Position: 2, ModelName: "claude-3-5-sonnet", AccountLabel: "a2", IsEnabled: true, ModelEnabled: true, AccountStatus: "ACTIVE"},
		{RouteEntryID: "e3", ChannelID: "c1", Position: 3, ModelName: "gpt-4o", AccountLabel: "a3", IsEnabled: true, ModelEnabled: true, AccountStatus: "ACTIVE"},
	}}
	executor := NewRouteExecutor(repo, &fakeNoticeHook{})
	order := []string{}

	result, err := executor.Execute(context.Background(), RouteExecutionRequest{
		RequestID:   "req-7b",
		OwnerPeerID: "peer-1",
		ChannelName: "openai",
	}, func(ctx context.Context, entry RouteChainEntry) RouteAttemptResult {
		_ = ctx
		order = append(order, entry.RouteEntryID)
		if entry.RouteEntryID == "e1" {
			return RouteAttemptResult{FailureType: RouteFailureQuotaExhausted, FailureReason: "quota"}
		}
		return RouteAttemptResult{Success: true}
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if result.SelectedEntry == nil || result.SelectedEntry.RouteEntryID != "e2" {
		t.Fatalf("expected next configured entry e2, got %#v", result.SelectedEntry)
	}
	if len(order) != 2 || order[0] != "e1" || order[1] != "e2" {
		t.Fatalf("expected strict configured order, got %#v", order)
	}
}

func TestRouteExecutorStopsWhenNoRunnableFallbackRemains(t *testing.T) {
	repo := &fakeRouteRepo{entries: []RouteChainEntry{
		{RouteEntryID: "e1", ChannelID: "c1", Position: 1, AccountLabel: "a1", IsEnabled: true, ModelEnabled: true, AccountStatus: "ACTIVE"},
		{RouteEntryID: "e2", ChannelID: "c1", Position: 2, AccountLabel: "a2", IsEnabled: true, ModelEnabled: false, AccountStatus: "ACTIVE"},
		{RouteEntryID: "e3", ChannelID: "c1", Position: 3, AccountLabel: "a3", IsEnabled: true, ModelEnabled: true, AccountStatus: "DISABLED"},
	}}
	executor := NewRouteExecutor(repo, &fakeNoticeHook{})

	result, err := executor.Execute(context.Background(), RouteExecutionRequest{
		RequestID:   "req-8",
		OwnerPeerID: "peer-1",
		ChannelName: "openai",
	}, func(ctx context.Context, entry RouteChainEntry) RouteAttemptResult {
		_ = ctx
		return RouteAttemptResult{FailureType: RouteFailureQuotaExhausted, FailureReason: "quota"}
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !result.Stopped || result.FailureType != RouteFailureQuotaExhausted {
		t.Fatalf("expected stop on exhausted runnable chain, got %#v", result)
	}
	if len(repo.logs) != 1 || repo.logs[0].Result != "STOPPED" {
		t.Fatalf("expected immediate stop when no runnable fallback remains, got %#v", repo.logs)
	}
}

func TestClassifyRouteFailure(t *testing.T) {
	if got := ClassifyRouteFailure(nil, 401, "invalid api key"); got != RouteFailureAuthInvalid {
		t.Fatalf("expected auth_invalid, got %s", got)
	}
	if got := ClassifyRouteFailure(nil, 429, "quota exhausted"); got != RouteFailureQuotaExhausted {
		t.Fatalf("expected quota_exhausted, got %s", got)
	}
	if got := ClassifyRouteFailure(nil, 402, "balance_not_enough"); got != RouteFailureBalanceInsufficient {
		t.Fatalf("expected balance_insufficient, got %s", got)
	}
	if got := ClassifyRouteFailure(nil, 400, "账户余额不足，请充值"); got != RouteFailureBalanceInsufficient {
		t.Fatalf("expected Chinese balance failure, got %s", got)
	}
	if got := ClassifyRouteFailure(errors.New("connection refused"), 0, ""); got != RouteFailureNetworkUnreachable {
		t.Fatalf("expected network_unreachable, got %s", got)
	}
	if got := ClassifyRouteFailure(errors.New("read timeout"), 0, ""); got != RouteFailureTimeoutRead {
		t.Fatalf("expected timeout_read, got %s", got)
	}
	if got := ClassifyRouteFailure(errors.New("tls handshake failure"), 0, ""); got != RouteFailureNetworkUnreachable {
		t.Fatalf("expected tls to classify as network_unreachable, got %s", got)
	}
	if got := ClassifyRouteFailure(nil, 0, ""); got != RouteFailureUnknownUpstreamFailure {
		t.Fatalf("expected unknown_upstream_failure, got %s", got)
	}
}

func TestRouteExecutorSkipsOpenCircuitUntilRecoveryWindow(t *testing.T) {
	future := time.Now().UTC().Add(time.Minute)
	repo := &fakeRouteRepo{entries: []RouteChainEntry{
		{
			RouteEntryID:     "e1",
			ChannelID:        "c1",
			Position:         1,
			AccountLabel:     "cooling",
			IsEnabled:        true,
			ModelEnabled:     true,
			AccountStatus:    "ACTIVE",
			LastHealthState:  "CIRCUIT_OPEN",
			CircuitOpenUntil: future,
		},
		{RouteEntryID: "e2", ChannelID: "c1", Position: 2, AccountLabel: "healthy", IsEnabled: true, ModelEnabled: true, AccountStatus: "ACTIVE"},
	}}
	executor := NewRouteExecutor(repo, &fakeNoticeHook{})
	order := []string{}

	result, err := executor.Execute(context.Background(), RouteExecutionRequest{
		RequestID:   "req-circuit-skip",
		OwnerPeerID: "peer-1",
		ChannelName: "openai",
	}, func(ctx context.Context, entry RouteChainEntry) RouteAttemptResult {
		_ = ctx
		order = append(order, entry.RouteEntryID)
		return RouteAttemptResult{Success: true}
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if result.SelectedEntry == nil || result.SelectedEntry.RouteEntryID != "e2" {
		t.Fatalf("expected e2 selected, got %#v", result.SelectedEntry)
	}
	if len(order) != 1 || order[0] != "e2" {
		t.Fatalf("open circuit entry should not be attempted, got %#v", order)
	}
	if len(repo.logs) < 1 || repo.logs[0].FailureReason != "provider_circuit_open" {
		t.Fatalf("expected provider_circuit_open skip log, got %#v", repo.logs)
	}
}

func TestRouteExecutorAllowsHalfOpenRecoveryAfterCircuitWindow(t *testing.T) {
	past := time.Now().UTC().Add(-time.Minute)
	repo := &fakeRouteRepo{entries: []RouteChainEntry{
		{
			RouteEntryID:     "e1",
			ModelAccountID:   "a1",
			ChannelID:        "c1",
			Position:         1,
			AccountLabel:     "recovering",
			IsEnabled:        true,
			ModelEnabled:     true,
			AccountStatus:    "ACTIVE",
			LastHealthState:  "CIRCUIT_OPEN",
			CircuitOpenUntil: past,
		},
	}}
	executor := NewRouteExecutor(repo, &fakeNoticeHook{})

	result, err := executor.Execute(context.Background(), RouteExecutionRequest{
		RequestID:   "req-circuit-recover",
		OwnerPeerID: "peer-1",
		ChannelName: "openai",
	}, func(ctx context.Context, entry RouteChainEntry) RouteAttemptResult {
		_ = ctx
		if entry.RouteEntryID != "e1" {
			t.Fatalf("unexpected entry %s", entry.RouteEntryID)
		}
		return RouteAttemptResult{Success: true}
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if result.SelectedEntry == nil || result.SelectedEntry.RouteEntryID != "e1" {
		t.Fatalf("expected recovered entry selected")
	}
	if len(repo.health) != 1 || !repo.health[0].success {
		t.Fatalf("expected success health reset, got %#v", repo.health)
	}
}

func TestRouteExecutorOpensCircuitAfterRepeatedTransientFailures(t *testing.T) {
	repo := &fakeRouteRepo{entries: []RouteChainEntry{
		{
			RouteEntryID:   "e1",
			ModelAccountID: "a1",
			ChannelID:      "c1",
			Position:       1,
			AccountLabel:   "flaky",
			IsEnabled:      true,
			ModelEnabled:   true,
			AccountStatus:  "ACTIVE",
			FailureCount:   2,
		},
	}}
	executor := NewRouteExecutor(repo, &fakeNoticeHook{})

	result, err := executor.Execute(context.Background(), RouteExecutionRequest{
		RequestID:   "req-circuit-open",
		OwnerPeerID: "peer-1",
		ChannelName: "openai",
	}, func(ctx context.Context, entry RouteChainEntry) RouteAttemptResult {
		_ = ctx
		_ = entry
		return RouteAttemptResult{FailureType: RouteFailureProviderError, FailureReason: "provider 500"}
	})
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !result.Stopped || result.FailureType != RouteFailureProviderError {
		t.Fatalf("expected stopped provider error, got %#v", result)
	}
	if len(repo.health) != 1 || repo.health[0].circuitOpenUntil == nil {
		t.Fatalf("expected circuit open health record, got %#v", repo.health)
	}
}
