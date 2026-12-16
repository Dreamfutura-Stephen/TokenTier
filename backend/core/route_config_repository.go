package core

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
)

var ErrInvalidRouteConfig = errors.New("invalid route config")

type RouteChannelSummary struct {
	ChannelID  string `json:"channel_id"`
	Name       string `json:"name"`
	VendorType string `json:"vendor_type"`
	BaseURL    string `json:"base_url"`
	Status     string `json:"status"`
}

type RouteAccountConfig struct {
	AccountLabel      string `json:"account_label"`
	CredentialRef     string `json:"credential_ref"`
	QuotaLimit        int64  `json:"quota_limit"`
	QuotaUsed         int64  `json:"quota_used"`
	BalanceAvailable  int64  `json:"balance_available"`
	Status            string `json:"status"`
	LastHealthState   string `json:"last_health_state"`
	LastFailureType   string `json:"last_failure_type"`
	LastFailureReason string `json:"last_failure_reason"`
	FailureCount      int    `json:"failure_count"`
	CircuitOpenUntil  string `json:"circuit_open_until"`
}

type RouteModelConfig struct {
	ModelName string               `json:"model_name"`
	IsEnabled bool                 `json:"is_enabled"`
	Accounts  []RouteAccountConfig `json:"accounts"`
}

type RouteChainConfigEntry struct {
	Position        int    `json:"position"`
	ModelName       string `json:"model_name"`
	AccountLabel    string `json:"account_label"`
	IsEnabled       bool   `json:"is_enabled"`
	OnFailureAction string `json:"on_failure_action"`
}

type RouteChannelConfig struct {
	Name       string                  `json:"name"`
	VendorType string                  `json:"vendor_type"`
	BaseURL    string                  `json:"base_url"`
	Status     string                  `json:"status"`
	Models     []RouteModelConfig      `json:"models"`
	RouteChain []RouteChainConfigEntry `json:"route_chain"`
}

type SQLRouteConfigRepository struct {
	db *sql.DB
}

func NewSQLRouteConfigRepository(db *sql.DB) *SQLRouteConfigRepository {
	return &SQLRouteConfigRepository{db: db}
}

func (r *SQLRouteConfigRepository) ListChannels(ctx context.Context, ownerPeerID string) ([]RouteChannelSummary, error) {
	if r == nil || r.db == nil || ownerPeerID == "" {
		return nil, ErrNoRouteChainConfigured
	}

	rows, err := r.db.QueryContext(ctx, `
		SELECT channel_id, name, vendor_type, COALESCE(base_url, ''), status
		FROM provider_channels
		WHERE owner_peer_id = $1
		ORDER BY name ASC
	`, ownerPeerID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var channels []RouteChannelSummary
	for rows.Next() {
		var item RouteChannelSummary
		if err := rows.Scan(&item.ChannelID, &item.Name, &item.VendorType, &item.BaseURL, &item.Status); err != nil {
			return nil, err
		}
		channels = append(channels, item)
	}
	return channels, rows.Err()
}

func (r *SQLRouteConfigRepository) LoadChannelConfig(ctx context.Context, ownerPeerID, channelName string) (*RouteChannelConfig, error) {
	if r == nil || r.db == nil || ownerPeerID == "" || channelName == "" {
		return nil, ErrNoRouteChainConfigured
	}

	var cfg RouteChannelConfig
	err := r.db.QueryRowContext(ctx, `
		SELECT name, vendor_type, COALESCE(base_url, ''), status
		FROM provider_channels
		WHERE owner_peer_id = $1 AND name = $2
	`, ownerPeerID, channelName).Scan(&cfg.Name, &cfg.VendorType, &cfg.BaseURL, &cfg.Status)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, ErrNoRouteChainConfigured
		}
		return nil, err
	}

	rows, err := r.db.QueryContext(ctx, `
		SELECT cm.model_name, cm.is_enabled, ma.account_label, ma.credential_ref,
		       ma.quota_limit, ma.quota_used, ma.balance_available, ma.status,
		       COALESCE(ma.last_health_state, ''), COALESCE(ma.last_failure_type, ''),
		       COALESCE(ma.last_failure_reason, ''), COALESCE(ma.failure_count, 0),
		       COALESCE(ma.circuit_open_until::text, '')
		FROM channel_models cm
		LEFT JOIN model_accounts ma ON ma.channel_model_id = cm.channel_model_id
		INNER JOIN provider_channels pc ON pc.channel_id = cm.channel_id
		WHERE pc.owner_peer_id = $1 AND pc.name = $2
		ORDER BY cm.model_name ASC, ma.account_label ASC
	`, ownerPeerID, channelName)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	modelIndex := map[string]int{}
	for rows.Next() {
		var (
			modelName         string
			isEnabled         bool
			accountLabel      sql.NullString
			credentialRef     sql.NullString
			quotaLimit        sql.NullInt64
			quotaUsed         sql.NullInt64
			balanceAvailable  sql.NullInt64
			status            sql.NullString
			lastHealthState   sql.NullString
			lastFailureType   sql.NullString
			lastFailureReason sql.NullString
			failureCount      sql.NullInt64
			circuitOpenUntil  sql.NullString
		)
		if err := rows.Scan(
			&modelName,
			&isEnabled,
			&accountLabel,
			&credentialRef,
			&quotaLimit,
			&quotaUsed,
			&balanceAvailable,
			&status,
			&lastHealthState,
			&lastFailureType,
			&lastFailureReason,
			&failureCount,
			&circuitOpenUntil,
		); err != nil {
			return nil, err
		}

		idx, ok := modelIndex[modelName]
		if !ok {
			cfg.Models = append(cfg.Models, RouteModelConfig{
				ModelName: modelName,
				IsEnabled: isEnabled,
				Accounts:  []RouteAccountConfig{},
			})
			idx = len(cfg.Models) - 1
			modelIndex[modelName] = idx
		}

		if accountLabel.Valid {
			cfg.Models[idx].Accounts = append(cfg.Models[idx].Accounts, RouteAccountConfig{
				AccountLabel:      accountLabel.String,
				CredentialRef:     credentialRef.String,
				QuotaLimit:        quotaLimit.Int64,
				QuotaUsed:         quotaUsed.Int64,
				BalanceAvailable:  balanceAvailable.Int64,
				Status:            status.String,
				LastHealthState:   lastHealthState.String,
				LastFailureType:   lastFailureType.String,
				LastFailureReason: lastFailureReason.String,
				FailureCount:      int(failureCount.Int64),
				CircuitOpenUntil:  circuitOpenUntil.String,
			})
		}
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	chainRows, err := r.db.QueryContext(ctx, `
		SELECT r.position, cm.model_name, ma.account_label, r.is_enabled, r.on_failure_action
		FROM route_chain_entries r
		INNER JOIN provider_channels pc ON pc.channel_id = r.channel_id
		INNER JOIN channel_models cm ON cm.channel_model_id = r.channel_model_id
		INNER JOIN model_accounts ma ON ma.model_account_id = r.model_account_id
		WHERE pc.owner_peer_id = $1 AND pc.name = $2
		ORDER BY r.position ASC
	`, ownerPeerID, channelName)
	if err != nil {
		return nil, err
	}
	defer chainRows.Close()

	for chainRows.Next() {
		var item RouteChainConfigEntry
		if err := chainRows.Scan(&item.Position, &item.ModelName, &item.AccountLabel, &item.IsEnabled, &item.OnFailureAction); err != nil {
			return nil, err
		}
		cfg.RouteChain = append(cfg.RouteChain, item)
	}

	return &cfg, chainRows.Err()
}

func (r *SQLRouteConfigRepository) UpsertChannelConfig(ctx context.Context, ownerPeerID string, cfg RouteChannelConfig) error {
	if r == nil || r.db == nil || ownerPeerID == "" {
		return ErrNoRouteChainConfigured
	}
	if err := validateRouteChannelConfig(cfg); err != nil {
		return err
	}

	tx, err := r.db.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	defer tx.Rollback()

	var channelID string
	err = tx.QueryRowContext(ctx, `
		INSERT INTO provider_channels (owner_peer_id, name, vendor_type, base_url, status)
		VALUES ($1, $2, $3, NULLIF($4, ''), $5)
		ON CONFLICT (owner_peer_id, name)
		DO UPDATE SET
			vendor_type = EXCLUDED.vendor_type,
			base_url = EXCLUDED.base_url,
			status = EXCLUDED.status,
			updated_at = CURRENT_TIMESTAMP
		RETURNING channel_id
	`, ownerPeerID, cfg.Name, normalizedVendorType(cfg.VendorType), cfg.BaseURL, normalizedChannelStatus(cfg.Status)).Scan(&channelID)
	if err != nil {
		return err
	}

	if _, err := tx.ExecContext(ctx, `DELETE FROM route_chain_entries WHERE channel_id = $1`, channelID); err != nil {
		return err
	}
	if _, err := tx.ExecContext(ctx, `DELETE FROM channel_models WHERE channel_id = $1`, channelID); err != nil {
		return err
	}

	modelIDs := map[string]string{}
	accountIDs := map[string]string{}
	for _, model := range cfg.Models {
		var channelModelID string
		err := tx.QueryRowContext(ctx, `
			INSERT INTO channel_models (channel_id, model_name, is_enabled)
			VALUES ($1, $2, $3)
			RETURNING channel_model_id
		`, channelID, model.ModelName, model.IsEnabled).Scan(&channelModelID)
		if err != nil {
			return err
		}
		modelIDs[model.ModelName] = channelModelID

		for _, account := range model.Accounts {
			var modelAccountID string
			err := tx.QueryRowContext(ctx, `
				INSERT INTO model_accounts (
					channel_model_id, account_label, credential_ref, quota_limit, quota_used,
					balance_available, status, last_health_state, last_failure_type
				) VALUES ($1,$2,$3,$4,$5,$6,$7,NULLIF($8,''),NULLIF($9,''))
				RETURNING model_account_id
			`, channelModelID, account.AccountLabel, account.CredentialRef, account.QuotaLimit, account.QuotaUsed,
				account.BalanceAvailable, normalizedAccountStatus(account.Status), account.LastHealthState, account.LastFailureType).Scan(&modelAccountID)
			if err != nil {
				return err
			}
			accountIDs[routeAccountKey(model.ModelName, account.AccountLabel)] = modelAccountID
		}
	}

	for _, chainEntry := range cfg.RouteChain {
		if _, err := tx.ExecContext(ctx, `
			INSERT INTO route_chain_entries (
				channel_id, position, channel_model_id, model_account_id, is_enabled, on_failure_action
			) VALUES ($1,$2,$3,$4,$5,$6)
		`, channelID, chainEntry.Position, modelIDs[chainEntry.ModelName],
			accountIDs[routeAccountKey(chainEntry.ModelName, chainEntry.AccountLabel)],
			chainEntry.IsEnabled, normalizedFailureAction(chainEntry.OnFailureAction)); err != nil {
			return err
		}
	}

	return tx.Commit()
}

func validateRouteChannelConfig(cfg RouteChannelConfig) error {
	if strings.TrimSpace(cfg.Name) == "" {
		return fmt.Errorf("%w: channel name is required", ErrInvalidRouteConfig)
	}
	if len(cfg.Models) == 0 {
		return fmt.Errorf("%w: at least one model is required", ErrInvalidRouteConfig)
	}
	if len(cfg.RouteChain) == 0 {
		return fmt.Errorf("%w: at least one route chain entry is required", ErrInvalidRouteConfig)
	}

	models := map[string]struct{}{}
	modelEnabled := map[string]bool{}
	accounts := map[string]struct{}{}
	accountStatus := map[string]string{}
	for _, model := range cfg.Models {
		if strings.TrimSpace(model.ModelName) == "" {
			return fmt.Errorf("%w: model_name is required", ErrInvalidRouteConfig)
		}
		if _, exists := models[model.ModelName]; exists {
			return fmt.Errorf("%w: duplicate model %s", ErrInvalidRouteConfig, model.ModelName)
		}
		models[model.ModelName] = struct{}{}
		modelEnabled[model.ModelName] = model.IsEnabled
		for _, account := range model.Accounts {
			if strings.TrimSpace(account.AccountLabel) == "" {
				return fmt.Errorf("%w: account_label is required", ErrInvalidRouteConfig)
			}
			if strings.TrimSpace(account.CredentialRef) == "" {
				return fmt.Errorf("%w: credential_ref is required", ErrInvalidRouteConfig)
			}
			key := routeAccountKey(model.ModelName, account.AccountLabel)
			if _, exists := accounts[key]; exists {
				return fmt.Errorf("%w: duplicate account %s", ErrInvalidRouteConfig, key)
			}
			accounts[key] = struct{}{}
			accountStatus[key] = normalizedAccountStatus(account.Status)
		}
	}

	positions := map[int]struct{}{}
	for _, item := range cfg.RouteChain {
		if item.Position <= 0 {
			return fmt.Errorf("%w: route position must be positive", ErrInvalidRouteConfig)
		}
		if _, exists := positions[item.Position]; exists {
			return fmt.Errorf("%w: duplicate route position %d", ErrInvalidRouteConfig, item.Position)
		}
		positions[item.Position] = struct{}{}

		if _, ok := models[item.ModelName]; !ok {
			return fmt.Errorf("%w: route chain references unknown model %s", ErrInvalidRouteConfig, item.ModelName)
		}
		accountKey := routeAccountKey(item.ModelName, item.AccountLabel)
		if _, ok := accounts[accountKey]; !ok {
			return fmt.Errorf("%w: route chain references unknown account %s/%s", ErrInvalidRouteConfig, item.ModelName, item.AccountLabel)
		}
		if item.IsEnabled && !modelEnabled[item.ModelName] {
			return fmt.Errorf("%w: enabled route entry cannot target disabled model %s", ErrInvalidRouteConfig, item.ModelName)
		}
		if item.IsEnabled && strings.EqualFold(accountStatus[accountKey], "DISABLED") {
			return fmt.Errorf("%w: enabled route entry cannot target disabled account %s/%s", ErrInvalidRouteConfig, item.ModelName, item.AccountLabel)
		}
	}

	return nil
}

func routeAccountKey(modelName, accountLabel string) string {
	return modelName + "::" + accountLabel
}

func normalizedVendorType(v string) string {
	if strings.TrimSpace(v) == "" {
		return "OPENAI"
	}
	return strings.ToUpper(strings.TrimSpace(v))
}

func normalizedChannelStatus(v string) string {
	if strings.EqualFold(v, "DISABLED") {
		return "DISABLED"
	}
	return "ACTIVE"
}

func normalizedAccountStatus(v string) string {
	switch {
	case strings.EqualFold(v, "DISABLED"):
		return "DISABLED"
	case strings.EqualFold(v, "INVALID"):
		return "INVALID"
	default:
		return "ACTIVE"
	}
}

func normalizedFailureAction(v string) string {
	if strings.EqualFold(v, "STOP") {
		return "STOP"
	}
	return "NEXT"
}
