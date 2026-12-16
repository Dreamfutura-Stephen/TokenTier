package core

import (
	"context"
	"fmt"
	"time"

	"github.com/redis/go-redis/v9"
)

// RankingEngine 维护算力贡献榜单与用户信用排行
type RankingEngine struct {
	redisClient *redis.Client
}

func NewRankingEngine(rdb *redis.Client) *RankingEngine {
	return &RankingEngine{redisClient: rdb}
}

// RecordContribution 记录一次成功的做种贡献
func (r *RankingEngine) RecordContribution(ctx context.Context, nodeID string, karmaEarned int64, model string) {
	// 1. 全球总贡献榜 (Global All-time)
	r.redisClient.ZIncrBy(ctx, "rank:global:seeding", float64(karmaEarned), nodeID)

	// 2. 模型专属贡献榜 (Model Specific - 用于后续优先权计算)
	modelRankKey := fmt.Sprintf("rank:model:%s", model)
	r.redisClient.ZIncrBy(ctx, modelRankKey, float64(karmaEarned), nodeID)

	// 3. 今日贡献记录
	today := time.Now().Format("2006-01-02")
	dailyKey := fmt.Sprintf("rank:daily:%s", today)
	r.redisClient.ZIncrBy(ctx, dailyKey, float64(karmaEarned), nodeID)
}

// GetLeaderboard 获取贡献者排名
func (r *RankingEngine) GetLeaderboard(ctx context.Context, top int) ([]redis.Z, error) {
	return r.redisClient.ZRevRangeWithScores(ctx, "rank:global:seeding", 0, int64(top-1)).Result()
}

// GetUserPriorityBonus 计算用户在特定模型请求下的"历史贡献优先值"
// 规则：用户之前提供过该模型，则在请求该模型时可以获得更短的排队等待时间
func (r *RankingEngine) GetUserPriorityBonus(ctx context.Context, nodeID string, model string) float64 {
	if r.redisClient == nil {
		return 0
	}
	modelRankKey := fmt.Sprintf("rank:model:%s", model)
	score, _ := r.redisClient.ZScore(ctx, modelRankKey, nodeID).Result()

	// 贡献越多，优先权越高 (权重系数 0.05 可调)
	return score * 0.05
}

// GetModelContributionRelevance returns a normalized [0,1] score for a node's historical contribution on a model.
func (r *RankingEngine) GetModelContributionRelevance(ctx context.Context, nodeID string, model string) float64 {
	if r.redisClient == nil {
		return 0
	}
	modelRankKey := fmt.Sprintf("rank:model:%s", model)
	score, err := r.redisClient.ZScore(ctx, modelRankKey, nodeID).Result()
	if err != nil || score <= 0 {
		return 0
	}
	// Normalize into a bounded score without making a single high scorer dominate forever.
	return minFloat(score/5000.0, 1.0)
}

func minFloat(a, b float64) float64 {
	if a < b {
		return a
	}
	return b
}
