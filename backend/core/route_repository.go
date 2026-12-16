package core

import (
	"context"
	"database/sql"
	"time"
)

type SQLRouteRepository struct {
	db *sql.DB
}

func NewSQLRouteRepository(db *sql.DB) *SQLRouteRepository {
	return &SQLRouteRepository{db: db}
}

func (r *SQLRouteRepository) LoadRouteChain(ctx context.Context, ownerPeerID, channelName string) ([]RouteChainEntry, error) {
	if r == nil || r.db == nil || ownerPeerID == "" || channelName == "" {
		return nil, ErrNoRouteChainConfigured
	}

	rows, err := r.db.QueryContext(ctx, `
		SELECT
			r.route_entry_id,
			pc.channel_id,
			pc.name,
			pc.vendor_type,
			r.position,
			cm.channel_model_id,
			cm.model_name,
			cm.is_enabled,
			ma.model_account_id,
			ma.account_label,
			ma.credential_ref,
			pc.base_url,
			r.is_enabled,
			r.on_failure_action,
			ma.status,
			ma.quota_limit,
			ma.quota_used,
			ma.balance_available,
			COALESCE(ma.last_health_state, ''),
			COALESCE(ma.last_failure_type, ''),
			COALESCE(ma.last_failure_reason, ''),
			COALESCE(ma.failure_count, 0),
			ma.circuit_open_until
		FROM route_chain_entries r
		INNER JOIN provider_channels pc ON pc.channel_id = r.channel_id
		INNER JOIN channel_models cm ON cm.channel_model_id = r.channel_model_id
		INNER JOIN model_accounts ma ON ma.model_account_id = r.model_account_id
		WHERE pc.owner_peer_id = $1
		  AND pc.name = $2
		  AND pc.status = 'ACTIVE'
		ORDER BY r.position ASC
	`, ownerPeerID, channelName)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var entries []RouteChainEntry
	for rows.Next() {
		var (
			entry            RouteChainEntry
			circuitOpenUntil sql.NullTime
		)
		if err := rows.Scan(
			&entry.RouteEntryID,
			&entry.ChannelID,
			&entry.ChannelName,
			&entry.VendorType,
			&entry.Position,
			&entry.ChannelModelID,
			&entry.ModelName,
			&entry.ModelEnabled,
			&entry.ModelAccountID,
			&entry.AccountLabel,
			&entry.CredentialRef,
			&entry.BaseURL,
			&entry.IsEnabled,
			&entry.OnFailureAction,
			&entry.AccountStatus,
			&entry.QuotaLimit,
			&entry.QuotaUsed,
			&entry.BalanceAvailable,
			&entry.LastHealthState,
			&entry.LastFailureType,
			&entry.LastFailureReason,
			&entry.FailureCount,
			&circuitOpenUntil,
		); err != nil {
			return nil, err
		}
		if circuitOpenUntil.Valid {
			entry.CircuitOpenUntil = circuitOpenUntil.Time
		}
		entries = append(entries, entry)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	if len(entries) == 0 {
		return nil, ErrNoRouteChainConfigured
	}
	return entries, nil
}

func (r *SQLRouteRepository) RecordRouteAttemptHealth(ctx context.Context, routeEntryID, modelAccountID string, success bool, failureType RouteFailureType, failureReason string, circuitOpenUntil *time.Time) error {
	if r == nil || r.db == nil || modelAccountID == "" {
		return nil
	}

	if success {
		_, err := r.db.ExecContext(ctx, `
			UPDATE model_accounts
			SET last_health_state = 'HEALTHY',
			    last_failure_type = NULL,
			    last_failure_reason = NULL,
			    failure_count = 0,
			    last_success_at = CURRENT_TIMESTAMP,
			    circuit_open_until = NULL,
			    updated_at = CURRENT_TIMESTAMP
			WHERE model_account_id = $1
		`, modelAccountID)
		return err
	}

	if circuitOpenUntil != nil {
		_, err := r.db.ExecContext(ctx, `
			UPDATE model_accounts
			SET last_health_state = 'CIRCUIT_OPEN',
			    last_failure_type = NULLIF($2, ''),
			    last_failure_reason = NULLIF($3, ''),
			    failure_count = COALESCE(failure_count, 0) + 1,
			    last_failed_at = CURRENT_TIMESTAMP,
			    circuit_open_until = $4,
			    updated_at = CURRENT_TIMESTAMP
			WHERE model_account_id = $1
		`, modelAccountID, string(failureType), failureReason, *circuitOpenUntil)
		return err
	}

	_, err := r.db.ExecContext(ctx, `
		UPDATE model_accounts
		SET last_health_state = 'DEGRADED',
		    last_failure_type = NULLIF($2, ''),
		    last_failure_reason = NULLIF($3, ''),
		    failure_count = COALESCE(failure_count, 0) + 1,
		    last_failed_at = CURRENT_TIMESTAMP,
		    updated_at = CURRENT_TIMESTAMP
		WHERE model_account_id = $1
	`, modelAccountID, string(failureType), failureReason)
	_ = routeEntryID
	return err
}

func (r *SQLRouteRepository) RecordSwitchLog(ctx context.Context, logLine RouteSwitchLog) error {
	if r == nil || r.db == nil {
		return nil
	}
	_, err := r.db.ExecContext(ctx, `
		INSERT INTO route_switch_logs (
			request_id,
			channel_id,
			route_entry_id,
			from_route_entry_id,
			to_route_entry_id,
			attempt_no,
			result,
			failure_type,
			failure_reason,
			notice_status,
			created_at
		) VALUES (
			$1,
			$2,
			NULLIF($3,'')::uuid,
			NULLIF($4,'')::uuid,
			NULLIF($5,'')::uuid,
			$6,
			$7,
			NULLIF($8,''),
			NULLIF($9,''),
			$10,
			$11
		)
	`,
		logLine.RequestID,
		logLine.ChannelID,
		logLine.RouteEntryID,
		logLine.FromRouteEntryID,
		logLine.ToRouteEntryID,
		logLine.AttemptNo,
		logLine.Result,
		string(logLine.FailureType),
		logLine.FailureReason,
		logLine.NoticeStatus,
		logLine.CreatedAt,
	)
	return err
}
