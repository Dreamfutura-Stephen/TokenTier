package core

import (
	"context"
	"fmt"
	"net/http"
	"time"

	"github.com/redis/go-redis/v9"
)

// B2CGateway 负责处理免沙盒的企业级大节点 (Tier-1, Tier-2)
// 比如聚合型厂商或者是拥有标准 API Endpoint 的大型算力中心
type B2CGateway struct {
	redisClient *redis.Client
}

// B2CProviderConfig 企业级供应方配置
type B2CProviderConfig struct {
	NodeID      string    `json:"node_id"`
	BaseURL     string    `json:"base_url"`    // 企业提供的高速专用网关
	WebhookURL  string    `json:"webhook_url"` // 用以异步对账或者通知的后门
	Tier        string    `json:"tier"`        // "B2C_PRO" or "B2C_CENTER"
	AuthSecret  string    `json:"auth_secret"` // 我们调用他们时的鉴权凭证
	ActiveSince time.Time `json:"active_since"`
}

func NewB2CGateway(rdb *redis.Client) *B2CGateway {
	return &B2CGateway{
		redisClient: rdb,
	}
}

// RouteToEnterprise 直接使用 HTTPS Request 转发至 B 端企业接驳处
// 此模式规避了 Phase 3 的本地沙盒，直接进行 Server 到 Server 的安全互通
func (g *B2CGateway) RouteToEnterprise(ctx context.Context, config *B2CProviderConfig, payload []byte) (*http.Response, error) {
	// 在生产环境中，我们需要包装原始 payload 为对应大厂的特定格式 (这就需要调用 adapter 层)，
	// 但如果是原生的 OpenAI 协议结构，我们可以直接转发。

	// mock 转发行为
	fmt.Printf("[B2C Gateway] Forwarding request strictly Server-to-Server to node %s at %s\n", config.NodeID, config.BaseURL)

	/*
		req, _ := http.NewRequestWithContext(ctx, "POST", config.BaseURL, bytes.NewBuffer(payload))
		req.Header.Set("Authorization", "Bearer " + config.AuthSecret)
		req.Header.Set("Content-Type", "application/json")

		client := &http.Client{
			Timeout: 30 * time.Second, // B2C中心节点必须保障 SLA 返回
		}

		return client.Do(req)
	*/

	// Mock successful return
	return nil, nil
}

// SyncBillingWebhook 与合作厂商定时或依据触发条件进行异步对账
// TokenLoop 平台采用不直接碰资金流模式，因此这里主要是数据同步，
// 以便后续在 Stripe 或 Alipay 端发起分账
func (g *B2CGateway) SyncBillingWebhook(ctx context.Context, config *B2CProviderConfig, orderID string, totalTokens int64) error {
	fmt.Printf("[B2C Gateway] Synching billing to Webhook %s for Order %s. Tokens: %d\n", config.WebhookURL, orderID, totalTokens)
	// TODO: POST config.WebhookURL with payload
	return nil
}
