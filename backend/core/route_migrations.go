package core

import (
	"context"
	"database/sql"
)

func EnsureRouteSchema(ctx context.Context, db *sql.DB) error {
	if db == nil {
		return nil
	}

	statements := []string{
		`CREATE TABLE IF NOT EXISTS provider_channels (
			channel_id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
			owner_peer_id UUID REFERENCES peers(peer_id) ON DELETE CASCADE,
			name VARCHAR(100) NOT NULL,
			vendor_type VARCHAR(50) NOT NULL,
			base_url TEXT,
			status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
			created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
			updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
			UNIQUE (owner_peer_id, name)
		)`,
		`CREATE TABLE IF NOT EXISTS channel_models (
			channel_model_id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
			channel_id UUID NOT NULL REFERENCES provider_channels(channel_id) ON DELETE CASCADE,
			model_name VARCHAR(100) NOT NULL REFERENCES model_tiers(model_name),
			is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
			created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
			updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
			UNIQUE (channel_id, model_name)
		)`,
		`CREATE TABLE IF NOT EXISTS model_accounts (
			model_account_id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
			channel_model_id UUID NOT NULL REFERENCES channel_models(channel_model_id) ON DELETE CASCADE,
			account_label VARCHAR(100) NOT NULL,
			credential_ref TEXT NOT NULL,
			quota_limit BIGINT DEFAULT 0,
			quota_used BIGINT DEFAULT 0,
			balance_available BIGINT DEFAULT 0,
			status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE',
			last_health_state VARCHAR(30),
			last_failure_type VARCHAR(50),
			last_failure_reason TEXT,
			failure_count INT NOT NULL DEFAULT 0,
			last_failed_at TIMESTAMP WITH TIME ZONE,
			last_success_at TIMESTAMP WITH TIME ZONE,
			circuit_open_until TIMESTAMP WITH TIME ZONE,
			created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
			updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
			UNIQUE (channel_model_id, account_label)
		)`,
		`ALTER TABLE model_accounts ADD COLUMN IF NOT EXISTS last_failure_reason TEXT`,
		`ALTER TABLE model_accounts ADD COLUMN IF NOT EXISTS failure_count INT NOT NULL DEFAULT 0`,
		`ALTER TABLE model_accounts ADD COLUMN IF NOT EXISTS last_failed_at TIMESTAMP WITH TIME ZONE`,
		`ALTER TABLE model_accounts ADD COLUMN IF NOT EXISTS last_success_at TIMESTAMP WITH TIME ZONE`,
		`ALTER TABLE model_accounts ADD COLUMN IF NOT EXISTS circuit_open_until TIMESTAMP WITH TIME ZONE`,
		`CREATE TABLE IF NOT EXISTS route_chain_entries (
			route_entry_id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
			channel_id UUID NOT NULL REFERENCES provider_channels(channel_id) ON DELETE CASCADE,
			position INT NOT NULL,
			channel_model_id UUID NOT NULL REFERENCES channel_models(channel_model_id) ON DELETE CASCADE,
			model_account_id UUID NOT NULL REFERENCES model_accounts(model_account_id) ON DELETE CASCADE,
			is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
			on_failure_action VARCHAR(30) NOT NULL DEFAULT 'NEXT',
			created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
			updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
			UNIQUE (channel_id, position)
		)`,
		`CREATE TABLE IF NOT EXISTS route_switch_logs (
			switch_log_id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
			request_id VARCHAR(100) NOT NULL,
			channel_id UUID NOT NULL REFERENCES provider_channels(channel_id) ON DELETE CASCADE,
			route_entry_id UUID REFERENCES route_chain_entries(route_entry_id) ON DELETE SET NULL,
			from_route_entry_id UUID REFERENCES route_chain_entries(route_entry_id) ON DELETE SET NULL,
			to_route_entry_id UUID REFERENCES route_chain_entries(route_entry_id) ON DELETE SET NULL,
			attempt_no INT NOT NULL DEFAULT 0,
			result VARCHAR(30) NOT NULL,
			failure_type VARCHAR(50),
			failure_reason TEXT,
			notice_status VARCHAR(20) NOT NULL DEFAULT 'PENDING',
			created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
		)`,
		`CREATE TABLE IF NOT EXISTS notification_preferences (
			owner_peer_id UUID PRIMARY KEY REFERENCES peers(peer_id) ON DELETE CASCADE,
			popup_enabled BOOLEAN NOT NULL DEFAULT TRUE,
			sound_enabled BOOLEAN NOT NULL DEFAULT TRUE,
			created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
			updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
		)`,
		`CREATE INDEX IF NOT EXISTS idx_provider_channels_owner ON provider_channels(owner_peer_id)`,
		`CREATE INDEX IF NOT EXISTS idx_provider_channels_status ON provider_channels(status)`,
		`CREATE INDEX IF NOT EXISTS idx_channel_models_channel ON channel_models(channel_id)`,
		`CREATE INDEX IF NOT EXISTS idx_channel_models_model ON channel_models(model_name)`,
		`CREATE INDEX IF NOT EXISTS idx_model_accounts_channel_model ON model_accounts(channel_model_id)`,
		`CREATE INDEX IF NOT EXISTS idx_model_accounts_status ON model_accounts(status)`,
		`CREATE INDEX IF NOT EXISTS idx_model_accounts_health ON model_accounts(last_health_state, circuit_open_until)`,
		`CREATE INDEX IF NOT EXISTS idx_route_chain_entries_channel ON route_chain_entries(channel_id)`,
		`CREATE INDEX IF NOT EXISTS idx_route_chain_entries_account ON route_chain_entries(model_account_id)`,
		`CREATE INDEX IF NOT EXISTS idx_route_switch_logs_request ON route_switch_logs(request_id)`,
		`CREATE INDEX IF NOT EXISTS idx_route_switch_logs_channel ON route_switch_logs(channel_id)`,
		`CREATE INDEX IF NOT EXISTS idx_notification_preferences_updated ON notification_preferences(updated_at)`,
	}

	for _, stmt := range statements {
		if _, err := db.ExecContext(ctx, stmt); err != nil {
			return err
		}
	}

	return nil
}
