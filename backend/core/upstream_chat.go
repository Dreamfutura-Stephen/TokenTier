package core

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"os"
	"path"
	"strings"
	"time"

	"tokenloop/adapter"
)

type UpstreamChatResponse struct {
	StatusCode int
	Body       []byte
	BodyStream io.ReadCloser
	Headers    http.Header
}

func ExecuteUpstreamChat(ctx context.Context, entry RouteChainEntry, requestBody map[string]interface{}) (*UpstreamChatResponse, RouteAttemptResult) {
	secret := resolveCredentialSecret(entry.CredentialRef)
	if secret == "" {
		return nil, RouteAttemptResult{
			FailureType:   RouteFailureAuthInvalid,
			FailureReason: "missing credential for route account",
		}
	}

	endpoint := buildChatEndpoint(entry.VendorType, entry.BaseURL)
	payload, headers, err := buildUpstreamPayload(entry.VendorType, secret, requestBody)
	if err != nil {
		return nil, RouteAttemptResult{
			FailureType:   RouteFailureModelCallFailed,
			FailureReason: err.Error(),
		}
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(payload))
	if err != nil {
		return nil, RouteAttemptResult{
			FailureType:   ClassifyRouteFailure(err, 0, ""),
			FailureReason: err.Error(),
		}
	}
	for key, value := range headers {
		req.Header.Set(key, value)
	}

	client := &http.Client{Timeout: 30 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return nil, RouteAttemptResult{
			FailureType:   ClassifyRouteFailure(err, 0, ""),
			FailureReason: err.Error(),
		}
	}
	if resp.StatusCode >= 200 && resp.StatusCode < 300 {
		if isStreamingResponse(resp) {
			return &UpstreamChatResponse{
				StatusCode: resp.StatusCode,
				BodyStream: resp.Body,
				Headers:    resp.Header.Clone(),
			}, RouteAttemptResult{Success: true}
		}

		respBody, readErr := io.ReadAll(resp.Body)
		resp.Body.Close()
		if readErr != nil {
			return nil, RouteAttemptResult{
				FailureType:   ClassifyRouteFailure(readErr, 0, ""),
				FailureReason: readErr.Error(),
			}
		}
		return &UpstreamChatResponse{
			StatusCode: resp.StatusCode,
			Body:       respBody,
			Headers:    resp.Header.Clone(),
		}, RouteAttemptResult{Success: true}
	}

	respBody, readErr := io.ReadAll(resp.Body)
	resp.Body.Close()
	if readErr != nil {
		return nil, RouteAttemptResult{
			FailureType:   ClassifyRouteFailure(readErr, 0, ""),
			FailureReason: readErr.Error(),
		}
	}

	reason := extractUpstreamError(respBody)
	return nil, RouteAttemptResult{
		FailureType:   ClassifyRouteFailure(nil, resp.StatusCode, reason),
		FailureReason: reason,
	}
}

func resolveCredentialSecret(ref string) string {
	trimmed := strings.TrimSpace(ref)
	if trimmed == "" {
		return ""
	}
	if strings.HasPrefix(trimmed, "env:") {
		return strings.TrimSpace(os.Getenv(strings.TrimPrefix(trimmed, "env:")))
	}
	return trimmed
}

func buildChatEndpoint(vendorType, baseURL string) string {
	trimmedBase := strings.TrimRight(strings.TrimSpace(baseURL), "/")
	if strings.Contains(strings.ToUpper(vendorType), "ANTHROPIC") {
		if trimmedBase == "" {
			return "https://api.anthropic.com/v1/messages"
		}
		if strings.HasSuffix(trimmedBase, "/messages") {
			return trimmedBase
		}
		return appendEndpointPath(trimmedBase, "/v1/messages")
	}
	if trimmedBase == "" {
		return "https://api.openai.com/v1/chat/completions"
	}
	if strings.HasSuffix(trimmedBase, "/chat/completions") {
		return trimmedBase
	}
	return appendEndpointPath(trimmedBase, "/v1/chat/completions")
}

func buildUpstreamPayload(vendorType, secret string, requestBody map[string]interface{}) ([]byte, map[string]string, error) {
	if strings.Contains(strings.ToUpper(vendorType), "ANTHROPIC") {
		modelReq := toAdapterModelRequest(requestBody)
		payload, err := (&adapter.AnthropicAdapter{}).TransformRequest(modelReq)
		if err != nil {
			return nil, nil, err
		}
		return payload, (&adapter.AnthropicAdapter{}).GetAuthHeaders(secret), nil
	}

	payload, err := json.Marshal(requestBody)
	if err != nil {
		return nil, nil, err
	}
	return payload, map[string]string{
		"Authorization": "Bearer " + secret,
		"Content-Type":  "application/json",
	}, nil
}

func toAdapterModelRequest(body map[string]interface{}) *adapter.ModelRequest {
	req := &adapter.ModelRequest{}
	req.Model, _ = body["model"].(string)
	req.Stream, _ = body["stream"].(bool)
	req.Temperature = float32(asFloat64(body["temperature"]))
	req.MaxTokens = int(asFloat64(body["max_tokens"]))

	messages, _ := body["messages"].([]interface{})
	req.Messages = make([]adapter.Message, 0, len(messages))
	for _, item := range messages {
		msgMap, ok := item.(map[string]interface{})
		if !ok {
			continue
		}
		req.Messages = append(req.Messages, adapter.Message{
			Role:    fmt.Sprintf("%v", msgMap["role"]),
			Content: extractMessageContent(msgMap["content"]),
		})
	}
	return req
}

func asFloat64(v interface{}) float64 {
	switch value := v.(type) {
	case float64:
		return value
	case float32:
		return float64(value)
	case int:
		return float64(value)
	case int64:
		return float64(value)
	default:
		return 0
	}
}

func extractMessageContent(v interface{}) string {
	switch value := v.(type) {
	case string:
		return value
	case []interface{}:
		parts := make([]string, 0, len(value))
		for _, item := range value {
			parts = append(parts, fmt.Sprintf("%v", item))
		}
		return strings.Join(parts, "\n")
	default:
		return fmt.Sprintf("%v", value)
	}
}

func extractUpstreamError(body []byte) string {
	var parsed map[string]interface{}
	if err := json.Unmarshal(body, &parsed); err == nil {
		if errField, ok := parsed["error"]; ok {
			switch value := errField.(type) {
			case string:
				return value
			case map[string]interface{}:
				if message, ok := value["message"].(string); ok && strings.TrimSpace(message) != "" {
					return message
				}
				if message, ok := value["type"].(string); ok && strings.TrimSpace(message) != "" {
					return message
				}
			}
		}
	}
	trimmed := strings.TrimSpace(string(body))
	if trimmed == "" {
		return "upstream request failed"
	}
	return trimmed
}

func appendEndpointPath(baseURL, targetPath string) string {
	trimmed := strings.TrimRight(baseURL, "/")
	switch {
	case strings.HasSuffix(trimmed, targetPath):
		return trimmed
	case strings.HasSuffix(trimmed, "/v1") && strings.HasPrefix(targetPath, "/v1/"):
		return trimmed + strings.TrimPrefix(targetPath, "/v1")
	default:
		return trimmed + path.Clean(targetPath)
	}
}

func isStreamingResponse(resp *http.Response) bool {
	if resp == nil {
		return false
	}
	return strings.Contains(strings.ToLower(resp.Header.Get("Content-Type")), "text/event-stream")
}
