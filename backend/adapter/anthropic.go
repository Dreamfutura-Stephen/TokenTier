package adapter

import (
	"encoding/json"
)

// AnthropicAdapter converts standard OpenAI-like requests to Anthropic Claude 3 requests
type AnthropicAdapter struct{}

// AnthropicRequest represents the payload for Claude 3 Messages API
type AnthropicRequest struct {
	Model       string    `json:"model"`
	Messages    []Message `json:"messages"`
	System      string    `json:"system,omitempty"`
	MaxTokens   int       `json:"max_tokens"`
	Stream      bool      `json:"stream"`
	Temperature float32   `json:"temperature"`
}

func (a *AnthropicAdapter) TransformRequest(req *ModelRequest) ([]byte, error) {
	anthropicReq := &AnthropicRequest{
		// Map tokenloop generic model names to Anthropic specific if needed
		Model:       req.Model,
		MaxTokens:   req.MaxTokens,
		Stream:      req.Stream,
		Temperature: req.Temperature,
		Messages:    make([]Message, 0, len(req.Messages)),
	}

	if anthropicReq.MaxTokens == 0 {
		anthropicReq.MaxTokens = 4096 // Claude requires max_tokens
	}

	// Anthropic differentiates System prompts
	for _, msg := range req.Messages {
		if msg.Role == "system" {
			anthropicReq.System = msg.Content
		} else {
			// Anthropic requires role strictly to be "user" or "assistant"
			mappedRole := msg.Role
			if mappedRole != "user" && mappedRole != "assistant" {
				mappedRole = "user"
			}
			anthropicReq.Messages = append(anthropicReq.Messages, Message{
				Role:    mappedRole,
				Content: msg.Content,
			})
		}
	}

	return json.Marshal(anthropicReq)
}

func (a *AnthropicAdapter) GetProviderURL() string {
	return "https://api.anthropic.com/v1/messages"
}

func (a *AnthropicAdapter) GetAuthHeaders(apiKey string) map[string]string {
	return map[string]string{
		"x-api-key":         apiKey,
		"anthropic-version": "2023-06-01",
		"content-type":      "application/json",
	}
}

// Ensure interface compliance
var _ ModelAdapter = (*AnthropicAdapter)(nil)
