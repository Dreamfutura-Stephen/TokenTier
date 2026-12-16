package core

import (
	"context"
	"fmt"
	"testing"

	"github.com/redis/go-redis/v9"
)

func newTestRatioGuard(t *testing.T) (*RatioGuard, *redis.Client) {
	t.Helper()
	rdb := redis.NewClient(&redis.Options{Addr: "localhost:6379", DB: 15})
	if err := rdb.Ping(context.Background()).Err(); err != nil {
		t.Skipf("Redis not available, skipping: %v", err)
	}
	t.Cleanup(func() { rdb.FlushDB(context.Background()); rdb.Close() })
	return NewRatioGuard(rdb), rdb
}

func setRatioKeys(t *testing.T, rdb *redis.Client, peerID string, seeded, leeched int64) {
	t.Helper()
	ctx := context.Background()
	rdb.Set(ctx, fmt.Sprintf("karma:seeded:%s", peerID), seeded, 0)
	rdb.Set(ctx, fmt.Sprintf("karma:leeched:%s", peerID), leeched, 0)
}

// ──────────────── CheckRatio ────────────────

func TestCheckRatio_NewbieProtection(t *testing.T) {
	g, rdb := newTestRatioGuard(t)
	setRatioKeys(t, rdb, "peer-newbie", 0, 100)

	result, err := g.CheckRatio(context.Background(), "peer-newbie")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !result.IsAllowed {
		t.Error("newbie should be allowed")
	}
	if result.Reason != "newbie_protection" {
		t.Errorf("expected newbie_protection, got %s", result.Reason)
	}
}

func TestCheckRatio_HealthyRatio(t *testing.T) {
	g, rdb := newTestRatioGuard(t)
	// seeded=10000, leeched=10000 → ratio=1.0, leeched>=5000 so not newbie
	setRatioKeys(t, rdb, "peer-healthy", 10000, 10000)

	result, err := g.CheckRatio(context.Background(), "peer-healthy")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !result.IsAllowed {
		t.Error("healthy peer should be allowed")
	}
	if result.IsThrottled {
		t.Error("healthy peer should not be throttled")
	}
}

func TestCheckRatio_ThrottledBelowHalf(t *testing.T) {
	g, rdb := newTestRatioGuard(t)
	// ratio = 2000/10000 = 0.2  → 0.2 < 0.5 but exactly 0.2, not < 0.2 → throttled only
	setRatioKeys(t, rdb, "peer-throttle", 2000, 10000)

	result, err := g.CheckRatio(context.Background(), "peer-throttle")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !result.IsAllowed {
		t.Error("peer at ratio 0.2 should still be allowed (not suspended)")
	}
	if !result.IsThrottled {
		t.Error("peer at ratio 0.2 should be throttled")
	}
}

func TestCheckRatio_SuspendedBelowThreshold(t *testing.T) {
	g, rdb := newTestRatioGuard(t)
	// ratio = 100/10000 = 0.01 < 0.2 → suspended
	setRatioKeys(t, rdb, "peer-suspended", 100, 10000)

	result, err := g.CheckRatio(context.Background(), "peer-suspended")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if result.IsAllowed {
		t.Error("peer at ratio 0.01 should be suspended")
	}
}

func TestCheckRatio_UnavailableRedisDefaultsAllow(t *testing.T) {
	g := NewRatioGuard(nil)
	result, err := g.CheckRatio(context.Background(), "any-peer")
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if !result.IsAllowed {
		t.Error("nil redis should default to allow")
	}
}

// ──────────────── RatioPenaltyScore ────────────────

func TestRatioPenaltyScore_Nil(t *testing.T) {
	if RatioPenaltyScore(nil) != 0 {
		t.Error("nil result should return 0")
	}
}

func TestRatioPenaltyScore_Suspended(t *testing.T) {
	r := &RatioCheckResult{IsAllowed: false, IsThrottled: true}
	if RatioPenaltyScore(r) != 1.0 {
		t.Error("suspended should return 1.0")
	}
}

func TestRatioPenaltyScore_Throttled(t *testing.T) {
	r := &RatioCheckResult{IsAllowed: true, IsThrottled: true}
	if RatioPenaltyScore(r) != 0.6 {
		t.Error("throttled should return 0.6")
	}
}

func TestRatioPenaltyScore_Healthy(t *testing.T) {
	r := &RatioCheckResult{IsAllowed: true, IsThrottled: false}
	if RatioPenaltyScore(r) != 0 {
		t.Error("healthy should return 0")
	}
}

// ──────────────── TierExchangeGuard ────────────────

func TestCanExchange_FreeTierBlocked(t *testing.T) {
	g := NewTierExchangeGuard()
	seeder := &ModelTierInfo{ModelName: "llama-3-free", Tier: "F", IsFreeTier: true}
	target := &ModelTierInfo{ModelName: "gpt-4o", Tier: "A", IsFreeTier: false}
	allowed, _ := g.CanExchange(seeder, target)
	if allowed {
		t.Error("free-tier seeder should not exchange for paid model")
	}
}

func TestCanExchange_FreeTierToFreeTierAllowed(t *testing.T) {
	g := NewTierExchangeGuard()
	seeder := &ModelTierInfo{ModelName: "llama-3-free", Tier: "F", IsFreeTier: true}
	target := &ModelTierInfo{ModelName: "gemini-1.0-pro-free", Tier: "F", IsFreeTier: true}
	allowed, _ := g.CanExchange(seeder, target)
	if !allowed {
		t.Error("free-tier to free-tier should be allowed")
	}
}

func TestCanExchange_SameTierAllowed(t *testing.T) {
	g := NewTierExchangeGuard()
	seeder := &ModelTierInfo{ModelName: "gpt-4o", Tier: "A", IsFreeTier: false}
	target := &ModelTierInfo{ModelName: "claude-3-5-sonnet", Tier: "A", IsFreeTier: false}
	allowed, _ := g.CanExchange(seeder, target)
	if !allowed {
		t.Error("same-tier exchange should be allowed")
	}
}

func TestCanExchange_LowToHighAllowedWithPremium(t *testing.T) {
	g := NewTierExchangeGuard()
	seeder := &ModelTierInfo{ModelName: "gpt-3.5-turbo", Tier: "B", IsFreeTier: false}
	target := &ModelTierInfo{ModelName: "gpt-4o", Tier: "A", IsFreeTier: false}
	allowed, reason := g.CanExchange(seeder, target)
	if !allowed {
		t.Error("low-to-high should be allowed (with premium)")
	}
	if reason == "" {
		t.Error("reason should be set")
	}
}

func TestTierRank_AllTiersPresent(t *testing.T) {
	for _, tier := range []string{"F", "B", "A", "S"} {
		if _, ok := TierRank[tier]; !ok {
			t.Errorf("TierRank missing tier %s", tier)
		}
	}
}
