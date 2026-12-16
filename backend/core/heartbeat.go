package core

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"time"

	"github.com/redis/go-redis/v9"
)

// Heartbeat 负责做种节点的探活与超时下线
type Heartbeat struct {
	redisClient *redis.Client
	registry    *Registry
}

func NewHeartbeat(rdb *redis.Client, reg *Registry) *Heartbeat {
	return &Heartbeat{
		redisClient: rdb,
		registry:    reg,
	}
}

const (
	HeartbeatInterval  = 30 * time.Second // 心跳间隔
	HeartbeatTimeout   = 60 * time.Second // 超时阈值：60s 无响应标记 OFFLINE
	HeartbeatKeyPrefix = "heartbeat:"
)

// Ping 接收做种节点的心跳包
// 更新最后心跳时间，同时可携带节点动态指标（延迟、当前负载等）
func (h *Heartbeat) Ping(ctx context.Context, nodeID string, latencyMs int) error {
	heartbeatKey := HeartbeatKeyPrefix + nodeID

	hbData := map[string]interface{}{
		"node_id":    nodeID,
		"latency_ms": latencyMs,
		"last_ping":  time.Now().Unix(),
	}

	data, _ := json.Marshal(hbData)

	// 设置心跳 Key，TTL = 超时阈值
	// 如果节点不再 Ping，Key 自然过期 → 触发下线逻辑
	if err := h.redisClient.Set(ctx, heartbeatKey, data, HeartbeatTimeout).Err(); err != nil {
		return fmt.Errorf("heartbeat ping failed: %v", err)
	}

	return nil
}

// StartReaper 启动后台清扫协程，定期检查超时节点并下线
func (h *Heartbeat) StartReaper(ctx context.Context) {
	ticker := time.NewTicker(HeartbeatInterval)
	defer ticker.Stop()

	log.Println("[HEARTBEAT] Reaper started, scanning every 30s")

	for {
		select {
		case <-ctx.Done():
			log.Println("[HEARTBEAT] Reaper stopped")
			return
		case <-ticker.C:
			h.reapDeadNodes(ctx)
		}
	}
}

// reapDeadNodes 扫描所有注册节点，检查心跳是否过期
func (h *Heartbeat) reapDeadNodes(ctx context.Context) {
	// 扫描所有 node: 开头的 Key
	iter := h.redisClient.Scan(ctx, 0, "node:*", 1000).Iterator()

	for iter.Next(ctx) {
		nodeKey := iter.Val()
		nodeID := nodeKey[5:] // 去掉 "node:" 前缀

		heartbeatKey := HeartbeatKeyPrefix + nodeID
		exists, err := h.redisClient.Exists(ctx, heartbeatKey).Result()
		if err != nil {
			continue
		}

		// 心跳 Key 不存在 = 已过期 = 节点超时
		if exists == 0 {
			// 获取节点信息以确定模型
			data, err := h.redisClient.Get(ctx, nodeKey).Result()
			if err != nil {
				continue
			}
			var node PeerNode
			if json.Unmarshal([]byte(data), &node) == nil && node.Status == "ONLINE" {
				log.Printf("[HEARTBEAT] Node %s timed out (model=%s), marking OFFLINE", nodeID, node.Model)
				h.registry.UnregisterNode(ctx, nodeID, node.Model)
			}
		}
	}
}
