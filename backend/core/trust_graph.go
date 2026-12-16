package core

import (
	"context"
	"fmt"
	"time"

	"github.com/redis/go-redis/v9"
)

// InviteEngine 负责管理邀请制度与连带责任追踪
type InviteEngine struct {
	redisClient *redis.Client
}

func NewInviteEngine(rdb *redis.Client) *InviteEngine {
	return &InviteEngine{redisClient: rdb}
}

// CreateInviteCode 生成邀请码
func (i *InviteEngine) CreateInviteCode(ctx context.Context, inviterID string) (string, error) {
	// 检查已邀请人数
	count, _ := i.redisClient.SCard(ctx, fmt.Sprintf("invites:list:%s", inviterID)).Result()
	if count >= 3 {
		return "", fmt.Errorf("invite limit reached (max 3)")
	}

	code := fmt.Sprintf("INV-%s-%d", inviterID[:4], time.Now().Unix()%1000)
	i.redisClient.Set(ctx, fmt.Sprintf("invite:code:%s", code), inviterID, 24*time.Hour)
	return code, nil
}

// AcceptInvite 接受邀请
func (i *InviteEngine) AcceptInvite(ctx context.Context, inviteeID, code string) error {
	inviterID, err := i.redisClient.Get(ctx, fmt.Sprintf("invite:code:%s", code)).Result()
	if err != nil {
		return fmt.Errorf("invalid or expired invite code")
	}

	// 记录师徒关系 (Chain of trust)
	i.redisClient.SAdd(ctx, fmt.Sprintf("invites:list:%s", inviterID), inviteeID)
	i.redisClient.Set(ctx, fmt.Sprintf("user:inviter:%s", inviteeID), inviterID, 0)

	return nil
}

// MarkChainViolation 连带惩罚：当徒弟违规，师傅也会被打上标记
func (i *InviteEngine) MarkChainViolation(ctx context.Context, violatorID string) {
	inviterID, _ := i.redisClient.Get(ctx, fmt.Sprintf("user:inviter:%s", violatorID)).Result()
	if inviterID != "" {
		// 师傅标记：连带违规次数 +1
		i.redisClient.Incr(ctx, fmt.Sprintf("user:chain_violations:%s", inviterID))
		// 降低师傅信誉分 (Karma Engine 后续处理)
	}
}

// BlacklistEngine 负责违规封禁
type BlacklistEngine struct {
	redisClient *redis.Client
}

func NewBlacklistEngine(rdb *redis.Client) *BlacklistEngine {
	return &BlacklistEngine{redisClient: rdb}
}

// AddToBlacklist 加入黑榜
func (b *BlacklistEngine) AddToBlacklist(ctx context.Context, nodeID, reason string) {
	b.redisClient.ZAdd(ctx, "rank:blacklist", redis.Z{
		Score:  float64(time.Now().Unix()),
		Member: fmt.Sprintf("%s|%s", nodeID, reason),
	})
	// 禁用该节点的做种功能
	b.redisClient.Set(ctx, fmt.Sprintf("node:seeding_blocked:%s", nodeID), "BLOCKED", 0)
}

// IsBlocked 检查是否被禁用
func (b *BlacklistEngine) IsBlocked(ctx context.Context, nodeID string) bool {
	res, _ := b.redisClient.Exists(ctx, fmt.Sprintf("node:seeding_blocked:%s", nodeID)).Result()
	return res > 0
}

func (b *BlacklistEngine) GetBlacklist(ctx context.Context, top int) ([]redis.Z, error) {
	return b.redisClient.ZRevRangeWithScores(ctx, "rank:blacklist", 0, int64(top-1)).Result()
}
