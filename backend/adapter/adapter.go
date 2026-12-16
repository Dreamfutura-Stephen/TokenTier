package adapter

// ModelRequest represents the unified internal representation of an LLM request
// This is heavily inspired by OpenAI's structure, but generalized.
type ModelRequest struct {
	Model       string    `json:"model"`
	Messages    []Message `json:"messages"`
	Stream      bool      `json:"stream"`
	Temperature float32   `json:"temperature"`
	MaxTokens   int       `json:"max_tokens"`
}

type Message struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

// ModelAdapter interface defines the standard method any downstream adapter must implement
type ModelAdapter interface {
	// TransformRequest transforms the unified ModelRequest to provider-specific bytes
	TransformRequest(req *ModelRequest) ([]byte, error)
	// GetProviderURL returns the HTTP endpoint for the upstream provider
	GetProviderURL() string
	// GetAuthHeaders returns the headers needed to authenticate with the provider
	GetAuthHeaders(apiKey string) map[string]string
}
