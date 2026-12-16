package core

import (
	"context"
	"fmt"
	"log"

	"github.com/redis/go-redis/v9"
)

// RatioGuard 实现 Sharing Ratio 限速管控
// Ratio = 累计做种 Karma ÷ 累计消耗 Karma
// Ratio < 0.5 → 限速 50%
// Ratio < 0.2 → 暂停吸血权限
type RatioGuard struct {
	redisClient *redis.Client
}

func NewRatioGuard(rdb *redis.Client) *RatioGuard {
	return &RatioGuard{redisClient: rdb}
}

// RatioCheckResult 限速检查结果
type RatioCheckResult struct {
	PeerID      string  `json:"peer_id"`
	Ratio       float64 `json:"ratio"`
	IsAllowed   bool    `json:"is_allowed"`   // 是否允许吸血
	IsThrottled bool    `json:"is_throttled"` // 是否被限速
	Reason      string  `json:"reason"`
}

// CheckRatio 检查用户的分享率，决定是否限速或暂停
func (g *RatioGuard) CheckRatio(ctx context.Context, peerID string) (*RatioCheckResult, error) {
	if g.redisClient == nil {
		return &RatioCheckResult{
			PeerID:    peerID,
			Ratio:     1.0,
			IsAllowed: true,
			Reason:    "ratio_guard_unavailable_default_allow",
		}, nil
	}
	seededKey := fmt.Sprintf("karma:seeded:%s", peerID)
	leechedKey := fmt.Sprintf("karma:leeched:%s", peerID)

	seeded, _ := g.redisClient.Get(ctx, seededKey).Int64()
	leeched, _ := g.redisClient.Get(ctx, leechedKey).Int64()

	result := &RatioCheckResult{
		PeerID:    peerID,
		IsAllowed: true,
	}

	// 新用户保护期：吸血少于 5000 Karma 时不限制
	if leeched < 5000 {
		result.Ratio = 1.0
		result.Reason = "newbie_protection"
		return result, nil
	}

	// 计算 Ratio
	if leeched == 0 {
		result.Ratio = 999.0
	} else {
		result.Ratio = float64(seeded) / float64(leeched)
	}

	// 判定
	if result.Ratio < 0.2 {
		result.IsAllowed = false
		result.IsThrottled = true
		result.Reason = "ratio_below_0.2_suspended"
		log.Printf("[RATIO] Peer %s SUSPENDED: ratio=%.2f (seeded=%d, leeched=%d)",
			peerID, result.Ratio, seeded, leeched)
	} else if result.Ratio < 0.5 {
		result.IsAllowed = true
		result.IsThrottled = true
		result.Reason = "ratio_below_0.5_throttled"
		log.Printf("[RATIO] Peer %s THROTTLED: ratio=%.2f", peerID, result.Ratio)
	} else {
		result.Reason = "ratio_healthy"
	}

	return result, nil
}

// RatioPenaltyScore translates ratio status into a scorer penalty value.
func RatioPenaltyScore(result *RatioCheckResult) float64 {
	if result == nil {
		return 0
	}
	if !result.IsAllowed {
		return 1.0
	}
	if result.IsThrottled {
		return 0.6
	}
	return 0
}

// TierExchangeGuard 模型 Tier 反套利规则引擎
type TierExchangeGuard struct{}

func NewTierExchangeGuard() *TierExchangeGuard {
	return &TierExchangeGuard{}
}

// ModelTierInfo 模型等级信息
type ModelTierInfo struct {
	ModelName  string
	Tier       string // S, A, B, F
	IsFreeTier bool
}

// TierRank 等级数值映射（用于比较）
var TierRank = map[string]int{
	"F": 0,
	"B": 1,
	"A": 2,
	"S": 3,
}

// CanExchange 检查做种模型能否换取目标模型
// 核心规则：
// 1. 免费模型 (Tier-F) 做种 → 仅可换取 Tier-F
// 2. 同级互换：1:1
// 3. 高→低：按 Karma 汇率放大
// 4. 低→高：按 Karma 汇率缩小（需要更多 Karma）
func (g *TierExchangeGuard) CanExchange(seederModel, requestedModel *ModelTierInfo) (allowed bool, reason string) {
	// 规则 1：免费模型硬拦截
	if seederModel.IsFreeTier && !requestedModel.IsFreeTier {
		return false, fmt.Sprintf("BLOCKED: 免费模型 %s (Tier-F) 不可换取 %s (Tier-%s)",
			seederModel.ModelName, requestedModel.ModelName, requestedModel.Tier)
	}

	// 规则 2：同级或低级换高级 — 允许但按汇率折算（由 Karma 引擎处理）
	seederRank := TierRank[seederModel.Tier]
	requestedRank := TierRank[requestedModel.Tier]

	if seederRank < requestedRank {
		return true, fmt.Sprintf("ALLOWED_WITH_PREMIUM: %s (Tier-%s) → %s (Tier-%s), 需消耗更多 Karma",
			seederModel.ModelName, seederModel.Tier, requestedModel.ModelName, requestedModel.Tier)
	}

	return true, fmt.Sprintf("ALLOWED: %s (Tier-%s) → %s (Tier-%s)",
		seederModel.ModelName, seederModel.Tier, requestedModel.ModelName, requestedModel.Tier)
}
