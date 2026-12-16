package core

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"time"

	"github.com/redis/go-redis/v9"
)

// Registry 负责 P2P 节点的注册、上线、下线与发现
type Registry struct {
	redisClient *redis.Client
}

func NewRegistry(rdb *redis.Client) *Registry {
	return &Registry{redisClient: rdb}
}

// PeerNode 表示一个注册到网络的做种节点
type PeerNode struct {
	NodeID          string   `json:"node_id"`
	PeerID          string   `json:"peer_id"`
	Model           string   `json:"model"`      // 做种的模型名称
	ModelTier       string   `json:"model_tier"` // 模型等级 S/A/B/F
	SourceType      string   `json:"source_type"` // 模型来源类型 (仅允许 OPEN_MODEL)
	SupportedModels []string `json:"supported_models"`
	LatencyMs       int      `json:"latency_ms"`
	Reputation      int      `json:"reputation"`
	Region          string   `json:"region"`
	GeoHints        []string `json:"geo_hints"`
	QPSLimit        int      `json:"qps_limit"`   // 拟人节流上限
	Status          string   `json:"status"`      // ONLINE / OFFLINE / COOLDOWN
	SandboxVer      string   `json:"sandbox_ver"` // 沙盒版本号
	RegisteredAt    int64    `json:"registered_at"`
}

// RegisterNode 做种节点上线注册
// 将节点信息写入 Redis，按模型维度建立索引
func (r *Registry) RegisterNode(ctx context.Context, node *PeerNode) error {
	// 核心安全规则：禁止 API 渠道被用于 P2P 共享池，只允许本机开源模型 (OPEN_MODEL) 接入
	if node.SourceType != "OPEN_MODEL" {
		log.Printf("[REGISTRY REJECTED] Peer %s tried to register an API channel (%s) as seeder", node.PeerID, node.SourceType)
		return fmt.Errorf("registration rejected: only local open-source models (OPEN_MODEL) can be shared in the P2P network")
	}

	node.Status = "ONLINE"
	node.RegisteredAt = time.Now().Unix()
	if len(node.SupportedModels) == 0 && node.Model != "" {
		node.SupportedModels = []string{node.Model}
	}
	if node.Reputation <= 0 {
		node.Reputation = 10000
	}

	data, err := json.Marshal(node)
	if err != nil {
		return fmt.Errorf("failed to marshal node: %v", err)
	}

	// 主键：单节点详情
	nodeKey := fmt.Sprintf("node:%s", node.NodeID)
	if err := r.redisClient.Set(ctx, nodeKey, data, 0).Err(); err != nil {
		return err
	}

	// 模型维度索引：按模型名称的在线节点集合（Sorted Set，Score 为延迟）
	modelSetKey := fmt.Sprintf("nodes:online:%s", node.Model)
	if err := r.redisClient.ZAdd(ctx, modelSetKey, redis.Z{
		Score:  float64(node.LatencyMs),
		Member: node.NodeID,
	}).Err(); err != nil {
		return err
	}

	// Peer 维度索引：一个 Peer 拥有的所有节点
	peerNodesKey := fmt.Sprintf("peer:nodes:%s", node.PeerID)
	r.redisClient.SAdd(ctx, peerNodesKey, node.NodeID)

	log.Printf("[REGISTRY] Node %s registered: model=%s, tier=%s, latency=%dms",
		node.NodeID, node.Model, node.ModelTier, node.LatencyMs)

	return nil
}

// UnregisterNode 节点下线
func (r *Registry) UnregisterNode(ctx context.Context, nodeID string, model string) error {
	nodeKey := fmt.Sprintf("node:%s", nodeID)
	modelSetKey := fmt.Sprintf("nodes:online:%s", model)

	// 从模型在线集合移除
	r.redisClient.ZRem(ctx, modelSetKey, nodeID)
	// 更新状态为 OFFLINE
	nodeData, err := r.redisClient.Get(ctx, nodeKey).Result()
	if err == nil {
		var node PeerNode
		if json.Unmarshal([]byte(nodeData), &node) == nil {
			node.Status = "OFFLINE"
			if updated, err := json.Marshal(node); err == nil {
				r.redisClient.Set(ctx, nodeKey, updated, 0)
			}
		}
	}

	log.Printf("[REGISTRY] Node %s unregistered (model=%s)", nodeID, model)
	return nil
}

// DiscoverNodes 按模型查找在线节点（按延迟排序）
func (r *Registry) DiscoverNodes(ctx context.Context, model string, limit int) ([]PeerNode, error) {
	modelSetKey := fmt.Sprintf("nodes:online:%s", model)

	// 获取延迟最低的 N 个节点
	nodeIDs, err := r.redisClient.ZRangeByScore(ctx, modelSetKey, &redis.ZRangeBy{
		Min:   "-inf",
		Max:   "+inf",
		Count: int64(limit),
	}).Result()
	if err != nil {
		return nil, err
	}

	var nodes []PeerNode
	for _, id := range nodeIDs {
		nodeKey := fmt.Sprintf("node:%s", id)
		data, err := r.redisClient.Get(ctx, nodeKey).Result()
		if err != nil {
			continue
		}
		var node PeerNode
		if json.Unmarshal([]byte(data), &node) == nil && node.Status == "ONLINE" {
			nodes = append(nodes, node)
		}
	}

	return nodes, nil
}

// CountOnlineNodes 统计某模型的在线节点数
func (r *Registry) CountOnlineNodes(ctx context.Context, model string) (int64, error) {
	modelSetKey := fmt.Sprintf("nodes:online:%s", model)
	return r.redisClient.ZCard(ctx, modelSetKey).Result()
}
