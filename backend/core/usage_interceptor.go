package core

import (
	"bufio"
	"encoding/json"
	"fmt"
	"io"
	"log"
	"net/http"
	"strings"
	"time"
)

// UsageInterceptor 负责从上游 SSE 流中截取 usage 字段
// 这是 Karma 零信任记账的核心——绝不信任客户端上报
type UsageInterceptor struct{}

func NewUsageInterceptor() *UsageInterceptor {
	return &UsageInterceptor{}
}

// StreamUsage 代表从上游 API 截取到的真实用量
type StreamUsage struct {
	PromptTokens     int `json:"prompt_tokens"`
	CompletionTokens int `json:"completion_tokens"`
	TotalTokens      int `json:"total_tokens"`
}

// AgentConfig 代表一个智能体终端的配置
type AgentConfig struct {
	ID         int               `json:"id"`
	Name       string            `json:"name"`
	RoutePath  string            `json:"routePath"` // 如 "/v1/grokbuild"
	ModelMap   map[string]string `json:"modelMap"`  // 如 {"gpt-4": "claude-3.5-sonnet"}
	Provider   string            `json:"provider"`  // 锁定的渠道池或 TokenNet-P2P
	IsEnabled  bool              `json:"isEnabled"`
	SetupGuide string            `json:"setupGuide"` // 关联的快速接入模板 key
}

// RemapModel 根据 Agent 的配置重映射模型名称
// 如果请求的模型在 mapping 中有定义，则返回映射后的名称
func (u *UsageInterceptor) RemapModel(originalModel string, agent *AgentConfig) string {
	if agent == nil || agent.ModelMap == nil {
		return originalModel
	}
	if remapped, exists := agent.ModelMap[originalModel]; exists && remapped != "" {
		log.Printf("[MODEL REMAP] Agent %s: %s -> %s", agent.Name, originalModel, remapped)
		return remapped
	}
	return originalModel
}

// InjectStreamOptions 向请求体注入 stream_options 以确保上游返回 usage
// 针对 OpenAI 兼容接口：强制加入 stream_options: {"include_usage": true}
func (u *UsageInterceptor) InjectStreamOptions(body map[string]interface{}) map[string]interface{} {
	// 确保 stream 为 true
	body["stream"] = true

	// 注入 stream_options
	body["stream_options"] = map[string]interface{}{
		"include_usage": true,
	}

	return body
}

// ProxySSEStream 核心函数：
// 1. 逐 chunk 透传上游 SSE 流给 Leecher
// 2. 在最后一个 chunk 截取 usage 字段
// 3. 返回截取到的 StreamUsage
//
// upstreamResp: 上游大模型的 HTTP 响应
// clientWriter: 下游 Leecher 的 ResponseWriter
// isThrottled: 是否被限速（Sharing Ratio < 0.5 时启用 50% 降速）
func (u *UsageInterceptor) ProxySSEStream(upstreamResp *http.Response, clientWriter http.ResponseWriter, isThrottled bool) (*StreamUsage, error) {
	// 设置 SSE Headers
	clientWriter.Header().Set("Content-Type", "text/event-stream")
	clientWriter.Header().Set("Cache-Control", "no-cache")
	clientWriter.Header().Set("Connection", "keep-alive")
	clientWriter.Header().Set("X-Accel-Buffering", "no")

	flusher, ok := clientWriter.(http.Flusher)
	if !ok {
		return nil, fmt.Errorf("streaming not supported by ResponseWriter")
	}

	scanner := bufio.NewScanner(upstreamResp.Body)
	var finalUsage *StreamUsage

	for scanner.Scan() {
		line := scanner.Text()

		// SSE 格式：每行以 "data: " 开头
		if strings.HasPrefix(line, "data: ") {
			dataStr := strings.TrimPrefix(line, "data: ")

			// [DONE] 标记流结束
			if dataStr == "[DONE]" {
				fmt.Fprintf(clientWriter, "data: [DONE]\n\n")
				flusher.Flush()
				break
			}

			// 尝试解析每个 chunk，截取 usage
			var chunk map[string]interface{}
			if err := json.Unmarshal([]byte(dataStr), &chunk); err == nil {
				// 检查是否包含 usage 字段（通常在最后一个 chunk）
				if usageRaw, exists := chunk["usage"]; exists && usageRaw != nil {
					if usageMap, ok := usageRaw.(map[string]interface{}); ok {
						finalUsage = &StreamUsage{
							PromptTokens:     int(usageMap["prompt_tokens"].(float64)),
							CompletionTokens: int(usageMap["completion_tokens"].(float64)),
							TotalTokens:      int(usageMap["total_tokens"].(float64)),
						}
						log.Printf("[USAGE INTERCEPTED] prompt=%d, completion=%d, total=%d",
							finalUsage.PromptTokens, finalUsage.CompletionTokens, finalUsage.TotalTokens)
					}
				}
			}

			// 透传 chunk 给 Leecher（原样转发，不修改内容）
			fmt.Fprintf(clientWriter, "data: %s\n\n", dataStr)
			flusher.Flush()

			// Sharing Ratio 限速：当 ratio < 0.5 时，每个 chunk 之间添加 50ms 延迟
			// 实现约 50% 的降速效果
			if isThrottled {
				time.Sleep(50 * time.Millisecond)
			}
		} else if line == "" {
			// 空行也要转发（SSE 协议规定）
			fmt.Fprintf(clientWriter, "\n")
			flusher.Flush()
		}
	}

	if err := scanner.Err(); err != nil && err != io.EOF {
		return finalUsage, fmt.Errorf("stream read error: %v", err)
	}

	if finalUsage == nil {
		log.Println("[USAGE WARNING] No usage field found in stream — fallback to token estimation")
		// TODO: 实现基于 chunk 数量的 token 估算兜底
	}

	return finalUsage, nil
}
