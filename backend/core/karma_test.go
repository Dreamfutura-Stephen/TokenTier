package core

import (
	"context"
	"fmt"
	"testing"

	"github.com/redis/go-redis/v9"
)

// newTestKarma 返回一个连接本地测试 Redis 的 Karma 实例
// 若 Redis 不可用，部分测试会 skip
func newTestKarma(t *testing.T) (*Karma, *redis.Client) {
	t.Helper()
	rdb := redis.NewClient(&redis.Options{Addr: "localhost:6379", DB: 15})
	if err := rdb.Ping(context.Background()).Err(); err != nil {
		t.Skipf("Redis not available, skipping: %v", err)
	}
	t.Cleanup(func() { rdb.FlushDB(context.Background()); rdb.Close() })
	return NewKarma(rdb), rdb
}

// ──────────────── CalculateKarma ────────────────

func TestCalculateKarma_KnownModel(t *testing.T) {
	k := NewKarma(nil)
	req := &SwapRequest{
		Model:          "gpt-4o",
		PromptTokens:   1000,
		CompleteTokens: 500,
	}
	// gpt-4o: InputPerK=5, OutputPerK=15
	// 1000*5/1000 + 500*15/1000 = 5 + 7 = 12
	got := k.CalculateKarma(req)
	if got != 12 {
		t.Errorf("expected 12, got %d", got)
	}
}

func TestCalculateKarma_FreeTierReturnsZero(t *testing.T) {
	k := NewKarma(nil)
	req := &SwapRequest{
		Model:          "gemini-1.0-pro-free",
		PromptTokens:   5000,
		CompleteTokens: 5000,
	}
	if got := k.CalculateKarma(req); got != 0 {
		t.Errorf("expected 0 for free tier, got %d", got)
	}
}

func TestCalculateKarma_UnknownModelFallsBackToDefault(t *testing.T) {
	k := NewKarma(nil)
	req := &SwapRequest{
		Model:          "unknown-model-xyz",
		PromptTokens:   1000,
		CompleteTokens: 1000,
	}
	// default: InputPerK=1, OutputPerK=2  → 1 + 2 = 3
	got := k.CalculateKarma(req)
	if got != 3 {
		t.Errorf("expected 3 (default rate), got %d", got)
	}
}

func TestCalculateKarma_MinimumOneKarma(t *testing.T) {
	k := NewKarma(nil)
	// Very small token counts that round to 0
	req := &SwapRequest{
		Model:          "gpt-4o",
		PromptTokens:   1,
		CompleteTokens: 1,
	}
	got := k.CalculateKarma(req)
	if got < 1 {
		t.Errorf("karma should be at least 1, got %d", got)
	}
}

// ──────────────── GetModelTier ────────────────

func TestGetModelTier_ReturnsCorrectTier(t *testing.T) {
	k := NewKarma(nil)
	cases := []struct {
		model string
		tier  string
	}{
		{"gpt-4", "S"},
		{"gpt-4o", "A"},
		{"gpt-3.5-turbo", "B"},
		{"gemini-1.0-pro-free", "F"},
		{"nonexistent", "B"}, // fallback to default
	}
	for _, c := range cases {
		rate := k.GetModelTier(c.model)
		if rate.Tier != c.tier {
			t.Errorf("model %s: expected tier %s, got %s", c.model, c.tier, rate.Tier)
		}
	}
}

// ──────────────── SettleSwap ────────────────

func TestSettleSwap_CorrectlyUpdatesRedis(t *testing.T) {
	k, rdb := newTestKarma(t)
	ctx := context.Background()

	leecherID := "leecher-001"
	seederID := "seeder-001"
	swapID := "swap-test-001"

	// 预设余额
	rdb.Set(ctx, fmt.Sprintf("karma:%s", leecherID), 10000, 0)
	rdb.Set(ctx, fmt.Sprintf("karma:%s", seederID), 0, 0)

	req := &SwapRequest{
		LeecherID:      leecherID,
		SeederNodeID:   seederID,
		SwapID:         swapID,
		Model:          "gpt-4o",
		PromptTokens:   1000,
		CompleteTokens: 500,
	}
	// Expected totalKarma = 12, reserveAmount = int(12*0.02)=0 (<50 threshold), seederGet=12

	if err := k.SettleSwap(ctx, req); err != nil {
		t.Fatalf("SettleSwap failed: %v", err)
	}

	leecherBal, _ := rdb.Get(ctx, fmt.Sprintf("karma:%s", leecherID)).Int64()
	seederBal, _ := rdb.Get(ctx, fmt.Sprintf("karma:%s", seederID)).Int64()

	if leecherBal != 10000-12 {
		t.Errorf("leecher balance: expected %d, got %d", 10000-12, leecherBal)
	}
	if seederBal != 12 {
		t.Errorf("seeder balance: expected 12, got %d", seederBal)
	}
}

func TestSettleSwap_FreeTierNoKarmaExchanged(t *testing.T) {
	k, rdb := newTestKarma(t)
	ctx := context.Background()

	leecherID := "leecher-free-001"
	seederID := "seeder-free-001"

	rdb.Set(ctx, fmt.Sprintf("karma:%s", leecherID), 5000, 0)
	rdb.Set(ctx, fmt.Sprintf("karma:%s", seederID), 0, 0)

	req := &SwapRequest{
		LeecherID:      leecherID,
		SeederNodeID:   seederID,
		SwapID:         "swap-free-001",
		Model:          "llama-3-free",
		PromptTokens:   5000,
		CompleteTokens: 5000,
	}

	if err := k.SettleSwap(ctx, req); err != nil {
		t.Fatalf("SettleSwap failed: %v", err)
	}

	leecherBal, _ := rdb.Get(ctx, fmt.Sprintf("karma:%s", leecherID)).Int64()
	if leecherBal != 5000 {
		t.Errorf("free-tier swap should not deduct karma, got %d", leecherBal)
	}
}

func TestSettleSwap_SystemReserveAccumulatesForLargeSwap(t *testing.T) {
	k, rdb := newTestKarma(t)
	ctx := context.Background()

	leecherID := "leecher-big-001"
	seederID := "seeder-big-001"

	rdb.Set(ctx, fmt.Sprintf("karma:%s", leecherID), 100000, 0)

	req := &SwapRequest{
		LeecherID:      leecherID,
		SeederNodeID:   seederID,
		SwapID:         "swap-big-001",
		Model:          "claude-3-opus",
		PromptTokens:   10000,
		CompleteTokens: 5000,
	}
	// claude-3-opus: InputPerK=15, OutputPerK=75
	// total = 10000*15/1000 + 5000*75/1000 = 150 + 375 = 525
	// reserveAmount = int(525 * 0.02) = 10

	if err := k.SettleSwap(ctx, req); err != nil {
		t.Fatalf("SettleSwap failed: %v", err)
	}

	reservoir, _ := rdb.Get(ctx, "karma:global:reservoir").Int64()
	if reservoir <= 0 {
		t.Errorf("expected system reserve > 0 for large swap, got %d", reservoir)
	}
}

// ──────────────── Penalty ────────────────

func TestPenalty_DeductsKarmaAndFillsReservoir(t *testing.T) {
	k, rdb := newTestKarma(t)
	ctx := context.Background()

	cheaterID := "cheater-001"
	rdb.Set(ctx, fmt.Sprintf("karma:%s", cheaterID), 100000, 0)

	if err := k.Penalty(ctx, cheaterID, "test_cheat"); err != nil {
		t.Fatalf("Penalty failed: %v", err)
	}

	bal, _ := rdb.Get(ctx, fmt.Sprintf("karma:%s", cheaterID)).Int64()
	if bal != 100000-50000 {
		t.Errorf("expected karma 50000 after penalty, got %d", bal)
	}

	reservoir, _ := rdb.Get(ctx, "karma:global:reservoir").Int64()
	if reservoir != 50000 {
		t.Errorf("expected reservoir 50000, got %d", reservoir)
	}
}
