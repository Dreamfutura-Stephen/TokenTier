package core

import (
	"context"
	"fmt"
	"log"

	"github.com/redis/go-redis/v9"
)

// Karma 记账引擎 (P2P 互助版)
type Karma struct {
	redisClient       *redis.Client
	SystemReserveRate float64 // 系统预留比例 (默认 0.02, 对应 1%-3% 需求)
}

func NewKarma(rdb *redis.Client) *Karma {
	return &Karma{
		redisClient:       rdb,
		SystemReserveRate: 0.02, // 默认预留 2%
	}
}

// SwapRequest 表示一次 P2P 算力互助的记账请求
type SwapRequest struct {
	LeecherID      string // 调用方 (消耗 Karma)
	SeederNodeID   string // 做种方 (获得 Karma)
	SwapID         string // 本次交换唯一标识
	Model          string // 使用的模型
	PromptTokens   int    // 上游返回的 prompt_tokens (零信任截取)
	CompleteTokens int    // 上游返回的 completion_tokens
}

// ModelTierRate 定义每个模型的 Karma 折算率
// 对齐 schema.sql 中的 model_tiers 表
type ModelTierRate struct {
	Tier       string
	InputPerK  int64 // 每 1K input tokens 的 Karma
	OutputPerK int64 // 每 1K output tokens 的 Karma
	IsFreeTier bool  // 免费模型标记
}

// DefaultKarmaRates 模型 Karma 汇率表
// 与 schema.sql 中 model_tiers 保持同步
var DefaultKarmaRates = map[string]ModelTierRate{
	// Tier-S 旗舰
	"gpt-4":         {Tier: "S", InputPerK: 30, OutputPerK: 60, IsFreeTier: false},
	"gpt-4-turbo":   {Tier: "S", InputPerK: 10, OutputPerK: 30, IsFreeTier: false},
	"claude-3-opus": {Tier: "S", InputPerK: 15, OutputPerK: 75, IsFreeTier: false},
	// Tier-A 主力
	"gpt-4o":            {Tier: "A", InputPerK: 5, OutputPerK: 15, IsFreeTier: false},
	"claude-3-5-sonnet": {Tier: "A", InputPerK: 3, OutputPerK: 15, IsFreeTier: false},
	"gemini-1.5-pro":    {Tier: "A", InputPerK: 4, OutputPerK: 8, IsFreeTier: false},
	// Tier-B 经济
	"gpt-3.5-turbo":    {Tier: "B", InputPerK: 1, OutputPerK: 2, IsFreeTier: false},
	"gemini-1.5-flash": {Tier: "B", InputPerK: 1, OutputPerK: 1, IsFreeTier: false},
	"claude-3-haiku":   {Tier: "B", InputPerK: 1, OutputPerK: 2, IsFreeTier: false},
	"gpt-4o-mini":      {Tier: "B", InputPerK: 1, OutputPerK: 1, IsFreeTier: false},
	// Tier-F 免费 (仅可互换同级)
	"gemini-1.0-pro-free": {Tier: "F", InputPerK: 0, OutputPerK: 0, IsFreeTier: true},
	"llama-3-free":        {Tier: "F", InputPerK: 0, OutputPerK: 0, IsFreeTier: true},
	// 兜底
	"default": {Tier: "B", InputPerK: 1, OutputPerK: 2, IsFreeTier: false},
}

// Penalty 对作弊节点发起重罚，清空信用或扣除巨额 Karma
func (k *Karma) Penalty(ctx context.Context, nodeID string, reason string) error {
	penaltyAmount := int64(50000) // 基础重罚 5w Karma，足以让普通节点禁敏很久

	key := fmt.Sprintf("karma:%s", nodeID)
	historyKey := fmt.Sprintf("karma:penalty_history:%s", nodeID)
	globalReserveKey := "karma:global:reservoir"

	_, err := k.redisClient.TxPipelined(ctx, func(pipe redis.Pipeliner) error {
		// 扣除作弊者 Karma
		pipe.DecrBy(ctx, key, penaltyAmount)
		// 将罚没的 Karma 注入系统池，奖励给诚信节点
		pipe.IncrBy(ctx, globalReserveKey, penaltyAmount)
		// 记录判决记录
		pipe.LPush(ctx, historyKey, fmt.Sprintf("%v: Penalty %d for %s", context.Background(), penaltyAmount, reason))
		return nil
	})

	if err != nil {
		log.Printf("[KARMA ALERT] Penalty failed for %s: %v", nodeID, err)
		return err
	}

	log.Printf("\n!!! [KARMA JUDGMENT] NODE %s PUNISHED: -%d Karma (Reason: %s) !!!\n", nodeID, penaltyAmount, reason)
	return nil
}

// GetModelTier 获取模型的 Tier 信息
func (k *Karma) GetModelTier(model string) ModelTierRate {
	rate, exists := DefaultKarmaRates[model]
	if !exists {
		return DefaultKarmaRates["default"]
	}
	return rate
}

// CalculateKarma 计算本次调用应结算的 Karma 数量
func (k *Karma) CalculateKarma(req *SwapRequest) int64 {
	rate := k.GetModelTier(req.Model)

	// 免费模型不产生 Karma (仅做标记，实际由 TierExchangeGuard 拦截)
	if rate.IsFreeTier {
		return 0
	}

	inputKarma := int64(req.PromptTokens) * rate.InputPerK / 1000
	outputKarma := int64(req.CompleteTokens) * rate.OutputPerK / 1000

	total := inputKarma + outputKarma
	if total <= 0 {
		total = 1 // 最低 1 Karma，防止零值交换
	}
	return total
}

// SettleSwap 执行一次 P2P 互助的双向 Karma 结算
// Leecher 扣除 Karma，Seeder 增加 Karma，
// 依据设置预留 1%-3% 进入全局备付金池(Global Reserve)，防止积分超兑。
func (k *Karma) SettleSwap(ctx context.Context, req *SwapRequest) error {
	totalKarma := k.CalculateKarma(req)

	if totalKarma == 0 {
		log.Printf("[KARMA] Free-tier swap %s, no Karma exchanged", req.SwapID)
		return nil
	}

	// 计算预留量
	reserveAmount := int64(float64(totalKarma) * k.SystemReserveRate)
	if reserveAmount <= 0 && totalKarma > 50 {
		reserveAmount = 1 // 最小预留 1
	}

	seederGet := totalKarma - reserveAmount

	leecherKey := fmt.Sprintf("karma:%s", req.LeecherID)
	seederKey := fmt.Sprintf("karma:%s", req.SeederNodeID)
	globalReserveKey := "karma:global:reservoir"

	seederSeedTotal := fmt.Sprintf("karma:seeded:%s", req.SeederNodeID)
	leecherLeechTotal := fmt.Sprintf("karma:leeched:%s", req.LeecherID)

	_, err := k.redisClient.TxPipelined(ctx, func(pipe redis.Pipeliner) error {
		// Leecher 扣除全部 Karma
		pipe.DecrBy(ctx, leecherKey, totalKarma)
		// Seeder 获得扣除预留后的 Karma
		pipe.IncrBy(ctx, seederKey, seederGet)
		// 1%-3% 进入全局资金池，抵御极端情况下的积分超兑
		if reserveAmount > 0 {
			pipe.IncrBy(ctx, globalReserveKey, reserveAmount)
		}

		// 统计累计量
		pipe.IncrBy(ctx, seederSeedTotal, seederGet)
		pipe.IncrBy(ctx, leecherLeechTotal, totalKarma)
		return nil
	})

	if err != nil {
		log.Printf("[KARMA ALERT] Swap settlement failed for %s: %v", req.SwapID, err)
		return err
	}

	tierInfo := k.GetModelTier(req.Model)
	fmt.Printf("[KARMA OK] Swap %s [%s/Tier-%s]: Leecher(%s) -%d, Seeder(%s) +%d, SystemReserve +%d\n",
		req.SwapID, req.Model, tierInfo.Tier, req.LeecherID, totalKarma, req.SeederNodeID, seederGet, reserveAmount)

	return nil
}
