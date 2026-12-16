package core

import (
	"context"
	"database/sql"
	"time"
)

type RouteNotificationPreferences struct {
	PopupEnabled bool `json:"popup_enabled"`
	SoundEnabled bool `json:"sound_enabled"`
}

type RouteSwitchEvent struct {
	SwitchLogID      string    `json:"switch_log_id"`
	RequestID        string    `json:"request_id"`
	ChannelName      string    `json:"channel_name"`
	RouteEntryID     string    `json:"route_entry_id"`
	ModelName        string    `json:"model_name"`
	AccountLabel     string    `json:"account_label"`
	Result           string    `json:"result"`
	FailureType      string    `json:"failure_type"`
	FailureReason    string    `json:"failure_reason"`
	FromRouteEntryID string    `json:"from_route_entry_id"`
	ToRouteEntryID   string    `json:"to_route_entry_id"`
	NoticeStatus     string    `json:"notice_status"`
	CreatedAt        time.Time `json:"created_at"`
}

type SQLRouteNotificationRepository struct {
	db *sql.DB
}

type RouteSwitchEventFilter struct {
	Since     time.Time
	Limit     int
	RequestID string
	Channel   string
}

func NewSQLRouteNotificationRepository(db *sql.DB) *SQLRouteNotificationRepository {
	return &SQLRouteNotificationRepository{db: db}
}

func (r *SQLRouteNotificationRepository) LoadPreferences(ctx context.Context, ownerPeerID string) (RouteNotificationPreferences, error) {
	if r == nil || r.db == nil || ownerPeerID == "" {
		return RouteNotificationPreferences{PopupEnabled: true, SoundEnabled: true}, nil
	}

	var prefs RouteNotificationPreferences
	err := r.db.QueryRowContext(ctx, `
		SELECT popup_enabled, sound_enabled
		FROM notification_preferences
		WHERE owner_peer_id = $1
	`, ownerPeerID).Scan(&prefs.PopupEnabled, &prefs.SoundEnabled)
	if err == nil {
		return prefs, nil
	}
	if err == sql.ErrNoRows {
		return RouteNotificationPreferences{PopupEnabled: true, SoundEnabled: true}, nil
	}
	return RouteNotificationPreferences{}, err
}

func (r *SQLRouteNotificationRepository) UpsertPreferences(ctx context.Context, ownerPeerID string, prefs RouteNotificationPreferences) error {
	if r == nil || r.db == nil || ownerPeerID == "" {
		return ErrNoRouteChainConfigured
	}

	_, err := r.db.ExecContext(ctx, `
		INSERT INTO notification_preferences (owner_peer_id, popup_enabled, sound_enabled)
		VALUES ($1, $2, $3)
		ON CONFLICT (owner_peer_id)
		DO UPDATE SET
			popup_enabled = EXCLUDED.popup_enabled,
			sound_enabled = EXCLUDED.sound_enabled,
			updated_at = CURRENT_TIMESTAMP
	`, ownerPeerID, prefs.PopupEnabled, prefs.SoundEnabled)
	return err
}

func (r *SQLRouteNotificationRepository) ListSwitchEvents(ctx context.Context, ownerPeerID string, filter RouteSwitchEventFilter) ([]RouteSwitchEvent, error) {
	if r == nil || r.db == nil || ownerPeerID == "" {
		return []RouteSwitchEvent{}, nil
	}
	if filter.Limit <= 0 || filter.Limit > 200 {
		filter.Limit = 50
	}

	rows, err := r.db.QueryContext(ctx, `
		SELECT
			rsl.switch_log_id::text,
			rsl.request_id,
			pc.name,
			COALESCE(rsl.route_entry_id::text, ''),
			COALESCE(cm.model_name, ''),
			COALESCE(ma.account_label, ''),
			rsl.result,
			COALESCE(rsl.failure_type, ''),
			COALESCE(rsl.failure_reason, ''),
			COALESCE(rsl.from_route_entry_id::text, ''),
			COALESCE(rsl.to_route_entry_id::text, ''),
			rsl.notice_status,
			rsl.created_at
		FROM route_switch_logs rsl
		INNER JOIN provider_channels pc ON pc.channel_id = rsl.channel_id
		LEFT JOIN route_chain_entries rce ON rce.route_entry_id = rsl.route_entry_id
		LEFT JOIN channel_models cm ON cm.channel_model_id = rce.channel_model_id
		LEFT JOIN model_accounts ma ON ma.model_account_id = rce.model_account_id
		WHERE pc.owner_peer_id = $1
		  AND ($2::timestamptz IS NULL OR rsl.created_at > $2)
		  AND ($3 = '' OR rsl.request_id = $3)
		  AND ($4 = '' OR pc.name = $4)
		  AND rsl.result IN ('SWITCHED', 'STOPPED')
		ORDER BY rsl.created_at DESC
		LIMIT $5
	`, ownerPeerID, nullTime(filter.Since), filter.RequestID, filter.Channel, filter.Limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	events := make([]RouteSwitchEvent, 0, filter.Limit)
	for rows.Next() {
		var event RouteSwitchEvent
		if err := rows.Scan(
			&event.SwitchLogID,
			&event.RequestID,
			&event.ChannelName,
			&event.RouteEntryID,
			&event.ModelName,
			&event.AccountLabel,
			&event.Result,
			&event.FailureType,
			&event.FailureReason,
			&event.FromRouteEntryID,
			&event.ToRouteEntryID,
			&event.NoticeStatus,
			&event.CreatedAt,
		); err != nil {
			return nil, err
		}
		events = append(events, event)
	}
	return events, rows.Err()
}

func nullTime(value time.Time) interface{} {
	if value.IsZero() {
		return nil
	}
	return value.UTC()
}
