package core

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"math"
	"sort"
	"strings"

	"github.com/redis/go-redis/v9"
)

const legacyReputationFloor = 1000

// MatchingEngine 负责处理 C2C 的 P2P 匹配逻辑。
type MatchingEngine struct {
	redisClient *redis.Client
	db          *sql.DB
}

func NewMatchingEngine(rdb *redis.Client, db ...*sql.DB) *MatchingEngine {
	engine := &MatchingEngine{redisClient: rdb}
	if len(db) > 0 {
		engine.db = db[0]
	}
	return engine
}

// NodeStats is the scorer-facing view of an online provider node.
type NodeStats struct {
	NodeID          string   `json:"node_id"`
	PeerID          string   `json:"peer_id"`
	Model           string   `json:"model"`
	ModelTier       string   `json:"model_tier"`
	SupportedModels []string `json:"supported_models"`
	LatencyMs       int      `json:"latency_ms"`
	Reputation      int      `json:"reputation"`
	Region          string   `json:"region"`
	GeoHints        []string `json:"geo_hints"`
	Status          string   `json:"status"`
	PriceMicro      int64    `json:"price_micro,omitempty"` // legacy field kept for compatibility
}

type MatchingExplain struct {
	PolicyVersion     string             `json:"policy_version"`
	SelectedNodeID    string             `json:"selected_node_id,omitempty"`
	CompatibilityMode bool               `json:"compatibility_mode"`
	Candidates        []CandidateExplain `json:"candidates"`
	Reason            string             `json:"reason,omitempty"`
}

type CandidateExplain struct {
	NodeID            string            `json:"node_id"`
	FinalScore        float64           `json:"final_score"`
	Selected          bool              `json:"selected"`
	Excluded          bool              `json:"excluded"`
	ExclusionReasons  []string          `json:"exclusion_reasons,omitempty"`
	DegradedSignals   map[string]bool   `json:"degraded_signals,omitempty"`
	CompatibilityMode bool              `json:"compatibility_mode"`
	Features          CandidateFeatures `json:"features"`
}

type CandidateFeatures struct {
	ModelFit          float64 `json:"model_fit"`
	Reputation        float64 `json:"reputation"`
	Latency           float64 `json:"latency"`
	Geo               float64 `json:"geo"`
	ModelContribution float64 `json:"model_contribution"`
	RatioPenalty      float64 `json:"ratio_penalty"`
}

type CandidateScore struct {
	Node       NodeStats
	FinalScore float64
	Explain    CandidateExplain
}

type MatchResult struct {
	Node    *NodeStats      `json:"node"`
	Policy  MatchingPolicy  `json:"policy"`
	Explain MatchingExplain `json:"explain"`
}

// QueueWithPriority matches a provider for a leecher and applies contribution bonus into the scorer.
func (e *MatchingEngine) QueueWithPriority(ctx context.Context, leecherID, model string) (*NodeStats, error) {
	result, err := e.MatchShareSession(ctx, leecherID, model, "")
	if err != nil {
		return nil, err
	}
	return result.Node, nil
}

// RouteDidiBlindMode preserves the old entry point but now routes through the policy-driven P2P scorer.
func (e *MatchingEngine) RouteDidiBlindMode(ctx context.Context, requestedModel string, _ float64) (*NodeStats, error) {
	result, err := e.MatchShareSession(ctx, "", requestedModel, "")
	if err != nil {
		return nil, err
	}
	return result.Node, nil
}

// MatchShareSession performs the new P2P matching flow and returns explain data for observability.
func (e *MatchingEngine) MatchShareSession(ctx context.Context, leecherID, requestedModel, requesterRegion string) (*MatchResult, error) {
	policy, err := e.LoadActivePolicy(ctx)
	if err != nil {
		return nil, err
	}

	candidates, compatibilityMode, err := e.loadCandidates(ctx, requestedModel)
	if err != nil {
		return nil, err
	}
	if len(candidates) == 0 {
		return nil, fmt.Errorf("no available nodes for %s", requestedModel)
	}

	scores := e.ScoreCandidates(ctx, policy, leecherID, requestedModel, requesterRegion, candidates, compatibilityMode)
	if len(scores) == 0 {
		return nil, fmt.Errorf("no eligible nodes for %s", requestedModel)
	}

	var selected *CandidateScore
	for i := range scores {
		if !scores[i].Explain.Excluded {
			selected = &scores[i]
			break
		}
	}
	if selected == nil {
		return nil, fmt.Errorf("no eligible nodes for %s", requestedModel)
	}
	selected.Explain.Selected = true

	explain := MatchingExplain{
		PolicyVersion:     policy.Version,
		SelectedNodeID:    selected.Node.NodeID,
		CompatibilityMode: compatibilityMode,
		Candidates:        make([]CandidateExplain, 0, len(scores)),
	}
	for _, score := range scores {
		explain.Candidates = append(explain.Candidates, score.Explain)
	}
	log.Printf("[MATCH] policy=%s requested_model=%s selected=%s compatibility=%t", policy.Version, requestedModel, selected.Node.NodeID, compatibilityMode)

	return &MatchResult{
		Node:    &selected.Node,
		Policy:  policy,
		Explain: explain,
	}, nil
}

// ScoreCandidates scores providers without any implicit fallback to the legacy price path.
func (e *MatchingEngine) ScoreCandidates(ctx context.Context, policy MatchingPolicy, leecherID, requestedModel, requesterRegion string, candidates []NodeStats, compatibilityMode bool) []CandidateScore {
	ranking := NewRankingEngine(e.redisClient)
	ratioGuard := NewRatioGuard(e.redisClient)
	scores := make([]CandidateScore, 0, len(candidates))
	priorityBonus := 0.0
	if leecherID != "" {
		priorityBonus = normalizePriorityBonus(ranking.GetUserPriorityBonus(ctx, leecherID, requestedModel))
	}

	for _, candidate := range candidates {
		score := CandidateScore{
			Node: candidate,
			Explain: CandidateExplain{
				NodeID:            candidate.NodeID,
				DegradedSignals:   map[string]bool{},
				CompatibilityMode: compatibilityMode,
			},
		}

		if !strings.EqualFold(candidate.Status, "") && !strings.EqualFold(candidate.Status, "ONLINE") {
			score.Explain.Excluded = true
			score.Explain.ExclusionReasons = append(score.Explain.ExclusionReasons, "node_not_online")
			scores = append(scores, score)
			continue
		}
		if candidate.Reputation < policy.Thresholds.MinReputation {
			score.Explain.Excluded = true
			score.Explain.ExclusionReasons = append(score.Explain.ExclusionReasons, "reputation_below_threshold")
			scores = append(scores, score)
			continue
		}

		modelFit, modelSupported := calculateModelFit(requestedModel, candidate)
		if policy.Thresholds.RequireModelSupport && !modelSupported {
			score.Explain.Excluded = true
			score.Explain.ExclusionReasons = append(score.Explain.ExclusionReasons, "requested_model_not_supported")
			scores = append(scores, score)
			continue
		}
		score.Explain.Features.ModelFit = modelFit

		reputationScore := normalizeReputation(candidate.Reputation)
		score.Explain.Features.Reputation = reputationScore

		latencyScore, degradedLatency := normalizeLatency(candidate.LatencyMs, policy.Thresholds.MaxLatencyMs)
		score.Explain.Features.Latency = latencyScore
		if degradedLatency {
			score.Explain.DegradedSignals["latency_missing"] = true
		}

		geoScore, degradedGeo := calculateGeoScore(requesterRegion, candidate.Region, candidate.GeoHints, policy.GeoStrategy)
		score.Explain.Features.Geo = geoScore
		if degradedGeo {
			score.Explain.DegradedSignals["geo_missing"] = true
		}

		contributionScore := ranking.GetModelContributionRelevance(ctx, candidate.NodeID, requestedModel)
		score.Explain.Features.ModelContribution = contributionScore
		if contributionScore == 0 {
			score.Explain.DegradedSignals["model_contribution_missing"] = true
		}

		ratioResult, ratioErr := ratioGuard.CheckRatio(ctx, candidate.PeerID)
		if ratioErr != nil {
			score.Explain.Excluded = true
			score.Explain.ExclusionReasons = append(score.Explain.ExclusionReasons, "ratio_check_failed")
			scores = append(scores, score)
			continue
		}
		if !ratioResult.IsAllowed {
			score.Explain.Excluded = true
			score.Explain.ExclusionReasons = append(score.Explain.ExclusionReasons, ratioResult.Reason)
			scores = append(scores, score)
			continue
		}
		score.Explain.Features.RatioPenalty = RatioPenaltyScore(ratioResult)

		score.FinalScore = (score.Explain.Features.ModelFit * policy.Weights.ModelFit) +
			(score.Explain.Features.Reputation * policy.Weights.Reputation) +
			(score.Explain.Features.Latency * policy.Weights.Latency) +
			(score.Explain.Features.Geo * policy.Weights.Geo) +
			(score.Explain.Features.ModelContribution * policy.Weights.ModelContribution) -
			(score.Explain.Features.RatioPenalty * policy.Weights.RatioPenalty) +
			priorityBonus
		score.Explain.FinalScore = score.FinalScore
		scores = append(scores, score)
	}

	sort.SliceStable(scores, func(i, j int) bool {
		return scores[i].FinalScore > scores[j].FinalScore
	})
	return scores
}

func (e *MatchingEngine) loadCandidates(ctx context.Context, requestedModel string) ([]NodeStats, bool, error) {
	if e.redisClient == nil {
		return nil, false, errors.New("redis client is required for candidate discovery")
	}
	keys, err := e.redisClient.Keys(ctx, "node:*").Result()
	if err != nil {
		return nil, false, err
	}

	var (
		candidates        []NodeStats
		compatibilityMode bool
	)
	for _, key := range keys {
		raw, err := e.redisClient.Get(ctx, key).Result()
		if err != nil {
			continue
		}
		var node NodeStats
		if err := json.Unmarshal([]byte(raw), &node); err != nil {
			continue
		}
		if node.Status == "" {
			node.Status = "ONLINE"
		}
		if len(node.SupportedModels) == 0 {
			node.SupportedModels = []string{node.Model}
			compatibilityMode = true
		}
		if node.Reputation <= 0 {
			node.Reputation = legacyReputationFloor
			compatibilityMode = true
		}
		if node.Region == "" && len(node.GeoHints) == 0 {
			compatibilityMode = true
		}
		// Keep all online nodes in the pool and let the scorer enforce support/threshold rules.
		if strings.EqualFold(node.Status, "ONLINE") {
			candidates = append(candidates, node)
		}
	}
	if len(candidates) == 0 {
		return nil, compatibilityMode, fmt.Errorf("no online nodes discovered for %s", requestedModel)
	}
	return candidates, compatibilityMode, nil
}

func calculateModelFit(requestedModel string, candidate NodeStats) (float64, bool) {
	if candidate.Model == requestedModel {
		return 1.0, true
	}
	for _, supported := range candidate.SupportedModels {
		if supported == requestedModel {
			return 0.82, true
		}
	}

	requestedTier := DefaultKarmaRates["default"].Tier
	if rate, ok := DefaultKarmaRates[requestedModel]; ok {
		requestedTier = rate.Tier
	}
	candidateTier := candidate.ModelTier
	if candidateTier == "" {
		if rate, ok := DefaultKarmaRates[candidate.Model]; ok {
			candidateTier = rate.Tier
		}
	}
	if candidateTier != "" && requestedTier == candidateTier {
		return 0.35, false
	}
	return 0.0, false
}

func normalizeReputation(reputation int) float64 {
	if reputation <= 0 {
		return 0
	}
	return clamp(float64(reputation)/10000.0, 0, 1)
}

func normalizeLatency(latencyMs, maxLatency int) (float64, bool) {
	if latencyMs <= 0 {
		return 0.25, true
	}
	if latencyMs >= maxLatency {
		return 0, false
	}
	return clamp(1.0-(float64(latencyMs)/float64(maxLatency)), 0, 1), false
}

func calculateGeoScore(requesterRegion, nodeRegion string, geoHints []string, strategy string) (float64, bool) {
	if requesterRegion == "" {
		return 0.5, true
	}
	if nodeRegion == "" && len(geoHints) == 0 {
		return 0.5, true
	}
	if strings.EqualFold(requesterRegion, nodeRegion) {
		return 1.0, false
	}
	for _, hint := range geoHints {
		if strings.EqualFold(requesterRegion, hint) {
			return 0.9, false
		}
	}
	if strategy == "region-first" {
		return 0.4, false
	}
	return 0.5, false
}

func clamp(v, min, max float64) float64 {
	return math.Max(min, math.Min(max, v))
}

func normalizePriorityBonus(raw float64) float64 {
	if raw <= 0 {
		return 0
	}
	return clamp(raw/1000.0, 0, 0.15)
}

// ClaimXianyuSpotMode: 闲鱼现货模式 (定单直拍)
func (e *MatchingEngine) ClaimXianyuSpotMode(ctx context.Context, targetNodeID string, maxPrice int64) error {
	lockKey := fmt.Sprintf("node:lock:%s", targetNodeID)
	locked, err := e.redisClient.SetNX(ctx, lockKey, "LOCKED_BY_BUYER", 300000000000).Result()
	if err != nil {
		return err
	}
	if !locked {
		return fmt.Errorf("node %s is already occupied or offline", targetNodeID)
	}
	_ = maxPrice
	return nil
}

// AckProofOfStream 记录微账单流式确认，防止买家白嫖。
func (e *MatchingEngine) AckProofOfStream(ctx context.Context, orderID string, tokensConsumed int) error {
	key := fmt.Sprintf("order:consumption:%s", orderID)
	_, err := e.redisClient.IncrBy(ctx, key, int64(tokensConsumed)).Result()
	if err != nil {
		return fmt.Errorf("PoS failed to record: %v", err)
	}
	return nil
}
