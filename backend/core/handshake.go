package core

import (
	"context"
	"fmt"
	"time"

	"github.com/redis/go-redis/v9"
)

// HandshakeEngine 确保算力中转过程中具备严格的一对一握手协议
// 防止一对多广播造成的资源浪费与并发冲突
type HandshakeEngine struct {
	redisClient *redis.Client
}

func NewHandshakeEngine(rdb *redis.Client) *HandshakeEngine {
	return &HandshakeEngine{redisClient: rdb}
}

// PrepareRelay 发起一对一握手，锁定目标节点并等待就绪信号
func (h *HandshakeEngine) PrepareRelay(ctx context.Context, leecherID, seederID string) (string, error) {
	sessionID := fmt.Sprintf("hs_%d_%s", time.Now().UnixNano(), seederID)

	// 1. 节点独占锁定 (One-to-One Lock)
	lockKey := fmt.Sprintf("node:lock:%s", seederID)
	// 锁定 30 秒进行握手，如果握手失败自动释放
	locked, err := h.redisClient.SetNX(ctx, lockKey, sessionID, 30*time.Second).Result()
	if err != nil {
		return "", err
	}
	if !locked {
		return "", fmt.Errorf("seeder node %s is busy with another handshake", seederID)
	}

	// 2. 发起握手指令 (Handshake SYN)
	// 实际环境中此处可使用 Redis Pub/Sub 或专用指令队列通知 Seeder 端开启接入
	channel := fmt.Sprintf("node:handshake:%s", seederID)
	payload := fmt.Sprintf(`{"session_id": "%s", "leecher_id": "%s", "type": "SYN"}`, sessionID, leecherID)

	err = h.redisClient.Publish(ctx, channel, payload).Err()
	if err != nil {
		h.redisClient.Del(ctx, lockKey)
		return "", fmt.Errorf("failed to notify seeder for handshake: %v", err)
	}

	// 3. 等待握手确认 (Handshake ACK)
	// 此处模拟阻塞等待 Seeder 返回就绪状态，超时时间 2 秒
	ackKey := fmt.Sprintf("handshake:ack:%s", sessionID)
	start := time.Now()
	for {
		if time.Since(start) > 2*time.Second {
			h.redisClient.Del(ctx, lockKey)
			return "", fmt.Errorf("handshake timeout: seeder %s did not acknowledge in time", seederID)
		}

		res, _ := h.redisClient.Get(ctx, ackKey).Result()
		if res == "ACK" {
			break
		}
		time.Sleep(100 * time.Millisecond)
	}

	// 握手成功，延长锁定时间（由实际转发逻辑接管声明周期）
	h.redisClient.Expire(ctx, lockKey, 5*time.Minute)

	fmt.Printf("[HANDSHAKE OK] One-to-One Relay established: %s <-> %s (Session: %s)\n", leecherID, seederID, sessionID)
	return sessionID, nil
}

// CompleteRelay 释放节点锁定
func (h *HandshakeEngine) CompleteRelay(ctx context.Context, seederID string) {
	lockKey := fmt.Sprintf("node:lock:%s", seederID)
	h.redisClient.Del(ctx, lockKey)
}
