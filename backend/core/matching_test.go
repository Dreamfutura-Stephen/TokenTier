package core

import (
	"context"
	"testing"
)

func TestParseMatchingPolicyRejectsInvalidWeights(t *testing.T) {
	_, err := ParseMatchingPolicy(`{"model_fit":"oops"}`, `{"min_reputation":1000,"max_latency_ms":3000,"require_model_support":true}`, "region-first", "v1")
	if err == nil {
		t.Fatalf("expected invalid weights_json to fail")
	}
}

func TestScoreCandidatesReputationCanOutrankModelFit(t *testing.T) {
	engine := NewMatchingEngine(nil)
	policy := DefaultMatchingPolicy()
	policy.Weights.ModelFit = 0.40
	policy.Weights.Reputation = 0.45
	policy.Weights.Latency = 0.15

	candidates := []NodeStats{
		{
			NodeID:          "node-primary",
			PeerID:          "peer-primary",
			Model:           "gpt-4o",
			ModelTier:       "A",
			SupportedModels: []string{"gpt-4o"},
			LatencyMs:       80,
			Reputation:      4000,
			Region:          "cn-east",
			Status:          "ONLINE",
		},
		{
			NodeID:          "node-reputation",
			PeerID:          "peer-reputation",
			Model:           "gpt-4o-mini",
			ModelTier:       "B",
			SupportedModels: []string{"gpt-4o", "gpt-4o-mini"},
			LatencyMs:       90,
			Reputation:      9800,
			Region:          "cn-east",
			Status:          "ONLINE",
		},
	}

	scores := engine.ScoreCandidates(context.Background(), policy, "", "gpt-4o", "cn-east", candidates, false)
	if len(scores) != 2 {
		t.Fatalf("expected 2 scored candidates, got %d", len(scores))
	}
	if scores[0].Node.NodeID != "node-reputation" {
		t.Fatalf("expected higher reputation candidate to outrank, got %s", scores[0].Node.NodeID)
	}
}

func TestScoreCandidatesRejectsUnsupportedModel(t *testing.T) {
	engine := NewMatchingEngine(nil)
	policy := DefaultMatchingPolicy()
	candidates := []NodeStats{
		{
			NodeID:          "node-unsupported",
			PeerID:          "peer-unsupported",
			Model:           "claude-3-haiku",
			ModelTier:       "B",
			SupportedModels: []string{"claude-3-haiku"},
			LatencyMs:       50,
			Reputation:      9000,
			Region:          "cn-east",
			Status:          "ONLINE",
		},
	}

	scores := engine.ScoreCandidates(context.Background(), policy, "", "gpt-4o", "cn-east", candidates, false)
	if len(scores) != 1 || !scores[0].Explain.Excluded {
		t.Fatalf("expected unsupported candidate to be excluded")
	}
}

func TestScoreCandidatesDegradesMissingSignals(t *testing.T) {
	engine := NewMatchingEngine(nil)
	policy := DefaultMatchingPolicy()
	candidates := []NodeStats{
		{
			NodeID:          "node-legacy",
			PeerID:          "peer-legacy",
			Model:           "gpt-4o",
			ModelTier:       "A",
			SupportedModels: []string{"gpt-4o"},
			Reputation:      9000,
			Status:          "ONLINE",
		},
	}

	scores := engine.ScoreCandidates(context.Background(), policy, "", "gpt-4o", "cn-east", candidates, true)
	if len(scores) != 1 {
		t.Fatalf("expected 1 score, got %d", len(scores))
	}
	if !scores[0].Explain.DegradedSignals["latency_missing"] {
		t.Fatalf("expected missing latency to be marked as degraded")
	}
	if !scores[0].Explain.DegradedSignals["geo_missing"] {
		t.Fatalf("expected missing geo to be marked as degraded")
	}
	if !scores[0].Explain.CompatibilityMode {
		t.Fatalf("expected compatibility mode to be preserved in explain output")
	}
}

func TestRatioPenaltyScore(t *testing.T) {
	if RatioPenaltyScore(&RatioCheckResult{IsAllowed: false}) != 1.0 {
		t.Fatalf("expected suspended peer to receive max penalty")
	}
	if RatioPenaltyScore(&RatioCheckResult{IsAllowed: true, IsThrottled: true}) != 0.6 {
		t.Fatalf("expected throttled peer penalty")
	}
	if RatioPenaltyScore(&RatioCheckResult{IsAllowed: true}) != 0 {
		t.Fatalf("expected healthy peer penalty to be zero")
	}
}

func TestNormalizePriorityBonus(t *testing.T) {
	if normalizePriorityBonus(0) != 0 {
		t.Fatalf("expected zero raw bonus to stay zero")
	}
	if normalizePriorityBonus(50) <= 0 {
		t.Fatalf("expected positive raw bonus to produce positive normalized bonus")
	}
	if normalizePriorityBonus(100000) != 0.15 {
		t.Fatalf("expected normalized bonus to be capped")
	}
}
