package core

import (
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

// ──────────────── InjectStreamOptions ────────────────

func TestInjectStreamOptions_SetsStreamTrue(t *testing.T) {
	u := NewUsageInterceptor()
	body := map[string]interface{}{"model": "gpt-4o"}
	result := u.InjectStreamOptions(body)
	if result["stream"] != true {
		t.Error("stream should be set to true")
	}
}

func TestInjectStreamOptions_SetsIncludeUsage(t *testing.T) {
	u := NewUsageInterceptor()
	body := map[string]interface{}{}
	result := u.InjectStreamOptions(body)
	opts, ok := result["stream_options"].(map[string]interface{})
	if !ok {
		t.Fatal("stream_options should be a map")
	}
	if opts["include_usage"] != true {
		t.Error("include_usage should be true")
	}
}

// ──────────────── RemapModel ────────────────

func TestRemapModel_NilAgentReturnsOriginal(t *testing.T) {
	u := NewUsageInterceptor()
	got := u.RemapModel("gpt-4", nil)
	if got != "gpt-4" {
		t.Errorf("expected gpt-4, got %s", got)
	}
}

func TestRemapModel_MapsCorrectly(t *testing.T) {
	u := NewUsageInterceptor()
	agent := &AgentConfig{
		Name:     "test-agent",
		ModelMap: map[string]string{"gpt-4": "claude-3-5-sonnet"},
	}
	got := u.RemapModel("gpt-4", agent)
	if got != "claude-3-5-sonnet" {
		t.Errorf("expected claude-3-5-sonnet, got %s", got)
	}
}

func TestRemapModel_UnknownModelReturnsOriginal(t *testing.T) {
	u := NewUsageInterceptor()
	agent := &AgentConfig{
		Name:     "test-agent",
		ModelMap: map[string]string{"gpt-4": "claude-3-5-sonnet"},
	}
	got := u.RemapModel("gpt-3.5-turbo", agent)
	if got != "gpt-3.5-turbo" {
		t.Errorf("expected gpt-3.5-turbo, got %s", got)
	}
}

func TestRemapModel_EmptyMappingReturnsOriginal(t *testing.T) {
	u := NewUsageInterceptor()
	agent := &AgentConfig{
		Name:     "test-agent",
		ModelMap: map[string]string{"gpt-4": ""},
	}
	got := u.RemapModel("gpt-4", agent)
	if got != "gpt-4" {
		t.Errorf("empty mapping value should return original, got %s", got)
	}
}

// ──────────────── ProxySSEStream ────────────────

// makeSSEResponse constructs a fake upstream http.Response with given SSE lines.
func makeSSEResponse(lines []string) *http.Response {
	body := strings.Join(lines, "\n") + "\n"
	return &http.Response{
		Body:       io.NopCloser(strings.NewReader(body)),
		StatusCode: 200,
	}
}

func TestProxySSEStream_ExtractsUsage(t *testing.T) {
	u := NewUsageInterceptor()

	chunk := `{"id":"c1","choices":[{"delta":{"content":"hi"}}],"usage":{"prompt_tokens":10,"completion_tokens":5,"total_tokens":15}}`
	upstream := makeSSEResponse([]string{
		fmt.Sprintf("data: %s", chunk),
		"data: [DONE]",
	})

	w := httptest.NewRecorder()
	usage, err := u.ProxySSEStream(upstream, w, false)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if usage == nil {
		t.Fatal("expected usage to be extracted")
	}
	if usage.PromptTokens != 10 {
		t.Errorf("expected PromptTokens=10, got %d", usage.PromptTokens)
	}
	if usage.CompletionTokens != 5 {
		t.Errorf("expected CompletionTokens=5, got %d", usage.CompletionTokens)
	}
	if usage.TotalTokens != 15 {
		t.Errorf("expected TotalTokens=15, got %d", usage.TotalTokens)
	}
}

func TestProxySSEStream_NoUsageReturnsNilGracefully(t *testing.T) {
	u := NewUsageInterceptor()

	chunk := `{"id":"c1","choices":[{"delta":{"content":"hello"}}]}`
	upstream := makeSSEResponse([]string{
		fmt.Sprintf("data: %s", chunk),
		"data: [DONE]",
	})

	w := httptest.NewRecorder()
	usage, err := u.ProxySSEStream(upstream, w, false)
	if err != nil {
		t.Fatalf("unexpected error: %v", err)
	}
	if usage != nil {
		t.Error("expected nil usage when no usage field in stream")
	}
}

func TestProxySSEStream_ForwardsChunksToClient(t *testing.T) {
	u := NewUsageInterceptor()

	chunk := `{"id":"c1","choices":[{"delta":{"content":"world"}}]}`
	upstream := makeSSEResponse([]string{
		fmt.Sprintf("data: %s", chunk),
		"data: [DONE]",
	})

	w := httptest.NewRecorder()
	u.ProxySSEStream(upstream, w, false)

	body := w.Body.String()
	if !strings.Contains(body, `"content":"world"`) {
		t.Errorf("client response should contain forwarded chunk content, got: %s", body)
	}
	if !strings.Contains(body, "data: [DONE]") {
		t.Error("client response should contain [DONE] marker")
	}
}

func TestProxySSEStream_NonFlusherReturnsError(t *testing.T) {
	u := NewUsageInterceptor()
	upstream := makeSSEResponse([]string{"data: {}"})

	// Use a plain ResponseWriter that does NOT implement http.Flusher
	var w http.ResponseWriter = &nonFlusherWriter{header: make(http.Header)}
	_, err := u.ProxySSEStream(upstream, w, false)
	if err == nil {
		t.Error("expected error for non-flusher ResponseWriter")
	}
}

// nonFlusherWriter is a minimal ResponseWriter that does NOT implement Flusher.
type nonFlusherWriter struct {
	header http.Header
	code   int
	buf    strings.Builder
}

func (w *nonFlusherWriter) Header() http.Header         { return w.header }
func (w *nonFlusherWriter) Write(b []byte) (int, error) { return w.buf.Write(b) }
func (w *nonFlusherWriter) WriteHeader(code int)        { w.code = code }
