package core

import "testing"

func TestValidateRouteChannelConfigRejectsDuplicatePositions(t *testing.T) {
	cfg := RouteChannelConfig{
		Name: "openai",
		Models: []RouteModelConfig{
			{
				ModelName: "gpt-4o",
				IsEnabled: true,
				Accounts: []RouteAccountConfig{
					{AccountLabel: "primary", CredentialRef: "env:OPENAI_KEY"},
				},
			},
		},
		RouteChain: []RouteChainConfigEntry{
			{Position: 1, ModelName: "gpt-4o", AccountLabel: "primary", IsEnabled: true},
			{Position: 1, ModelName: "gpt-4o", AccountLabel: "primary", IsEnabled: true},
		},
	}

	if err := validateRouteChannelConfig(cfg); err == nil {
		t.Fatalf("expected duplicate position validation error")
	}
}

func TestValidateRouteChannelConfigRejectsUnknownAccount(t *testing.T) {
	cfg := RouteChannelConfig{
		Name: "openai",
		Models: []RouteModelConfig{
			{
				ModelName: "gpt-4o",
				IsEnabled: true,
				Accounts: []RouteAccountConfig{
					{AccountLabel: "primary", CredentialRef: "env:OPENAI_KEY"},
				},
			},
		},
		RouteChain: []RouteChainConfigEntry{
			{Position: 1, ModelName: "gpt-4o", AccountLabel: "secondary", IsEnabled: true},
		},
	}

	if err := validateRouteChannelConfig(cfg); err == nil {
		t.Fatalf("expected unknown account validation error")
	}
}

func TestValidateRouteChannelConfigRejectsEnabledEntryForDisabledAccount(t *testing.T) {
	cfg := RouteChannelConfig{
		Name: "openai",
		Models: []RouteModelConfig{
			{
				ModelName: "gpt-4o",
				IsEnabled: true,
				Accounts: []RouteAccountConfig{
					{AccountLabel: "primary", CredentialRef: "env:OPENAI_KEY", Status: "DISABLED"},
				},
			},
		},
		RouteChain: []RouteChainConfigEntry{
			{Position: 1, ModelName: "gpt-4o", AccountLabel: "primary", IsEnabled: true},
		},
	}

	if err := validateRouteChannelConfig(cfg); err == nil {
		t.Fatalf("expected disabled account validation error")
	}
}

func TestValidateRouteChannelConfigAllowsDisabledEntryForDisabledAccount(t *testing.T) {
	cfg := RouteChannelConfig{
		Name: "openai",
		Models: []RouteModelConfig{
			{
				ModelName: "gpt-4o",
				IsEnabled: true,
				Accounts: []RouteAccountConfig{
					{AccountLabel: "primary", CredentialRef: "env:OPENAI_KEY", Status: "DISABLED"},
				},
			},
		},
		RouteChain: []RouteChainConfigEntry{
			{Position: 1, ModelName: "gpt-4o", AccountLabel: "primary", IsEnabled: false},
		},
	}

	if err := validateRouteChannelConfig(cfg); err != nil {
		t.Fatalf("expected disabled route entry to be allowed, got %v", err)
	}
}
