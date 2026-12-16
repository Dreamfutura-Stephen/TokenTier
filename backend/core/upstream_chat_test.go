package core

import "testing"

func TestResolveCredentialSecret(t *testing.T) {
	t.Setenv("TOKENNET_ROUTE_KEY", "abc123")
	if got := resolveCredentialSecret("env:TOKENNET_ROUTE_KEY"); got != "abc123" {
		t.Fatalf("expected env credential, got %q", got)
	}
	if got := resolveCredentialSecret("literal-key"); got != "literal-key" {
		t.Fatalf("expected literal credential, got %q", got)
	}
}

func TestBuildChatEndpoint(t *testing.T) {
	if got := buildChatEndpoint("OPENAI", "https://api.openai.com"); got != "https://api.openai.com/v1/chat/completions" {
		t.Fatalf("unexpected openai endpoint: %s", got)
	}
	if got := buildChatEndpoint("OPENAI", "https://api.openai.com/v1"); got != "https://api.openai.com/v1/chat/completions" {
		t.Fatalf("unexpected openai /v1 endpoint: %s", got)
	}
	if got := buildChatEndpoint("ANTHROPIC", "https://api.anthropic.com"); got != "https://api.anthropic.com/v1/messages" {
		t.Fatalf("unexpected anthropic endpoint: %s", got)
	}
	if got := buildChatEndpoint("ANTHROPIC", "https://api.anthropic.com/v1"); got != "https://api.anthropic.com/v1/messages" {
		t.Fatalf("unexpected anthropic /v1 endpoint: %s", got)
	}
}
