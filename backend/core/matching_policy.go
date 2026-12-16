package core

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"math"

	"github.com/redis/go-redis/v9"
)

const ActiveMatchingPolicyRedisKey = "matching:policy:active"

var ErrNoActiveMatchingPolicy = errors.New("no active matching policy configured")

// MatchingPolicy expresses the typed configuration allowed in v1.
type MatchingPolicy struct {
	Version     string             `json:"version"`
	Enabled     bool               `json:"enabled"`
	Weights     MatchingWeights    `json:"weights"`
	Thresholds  MatchingThresholds `json:"thresholds"`
	GeoStrategy string             `json:"geo_strategy"`
}

type MatchingWeights struct {
	ModelFit          float64 `json:"model_fit"`
	Reputation        float64 `json:"reputation"`
	Latency           float64 `json:"latency"`
	Geo               float64 `json:"geo"`
	ModelContribution float64 `json:"model_contribution"`
	RatioPenalty      float64 `json:"ratio_penalty"`
}

type MatchingThresholds struct {
	MinReputation       int  `json:"min_reputation"`
	MaxLatencyMs        int  `json:"max_latency_ms"`
	RequireModelSupport bool `json:"require_model_support"`
}

func DefaultMatchingPolicy() MatchingPolicy {
	return MatchingPolicy{
		Version: "v1-default",
		Enabled: true,
		Weights: MatchingWeights{
			ModelFit:          0.40,
			Reputation:        0.30,
			Latency:           0.15,
			Geo:               0.05,
			ModelContribution: 0.10,
			RatioPenalty:      0.35,
		},
		Thresholds: MatchingThresholds{
			MinReputation:       1000,
			MaxLatencyMs:        3000,
			RequireModelSupport: true,
		},
		GeoStrategy: "region-first",
	}
}

func ParseMatchingPolicy(weightsJSON, thresholdsJSON, geoStrategy, version string) (MatchingPolicy, error) {
	policy := DefaultMatchingPolicy()
	if version != "" {
		policy.Version = version
	}
	if geoStrategy != "" {
		policy.GeoStrategy = geoStrategy
	}
	if err := json.Unmarshal([]byte(weightsJSON), &policy.Weights); err != nil {
		return MatchingPolicy{}, fmt.Errorf("invalid weights_json: %w", err)
	}
	if err := json.Unmarshal([]byte(thresholdsJSON), &policy.Thresholds); err != nil {
		return MatchingPolicy{}, fmt.Errorf("invalid thresholds_json: %w", err)
	}
	if err := policy.Validate(); err != nil {
		return MatchingPolicy{}, err
	}
	return policy, nil
}

func (p MatchingPolicy) Validate() error {
	if p.Version == "" {
		return errors.New("matching policy version is required")
	}
	if p.Thresholds.MaxLatencyMs <= 0 {
		return errors.New("max_latency_ms must be positive")
	}
	if p.Thresholds.MinReputation < 0 {
		return errors.New("min_reputation must be non-negative")
	}
	values := []float64{
		p.Weights.ModelFit,
		p.Weights.Reputation,
		p.Weights.Latency,
		p.Weights.Geo,
		p.Weights.ModelContribution,
		p.Weights.RatioPenalty,
	}
	for _, v := range values {
		if math.IsNaN(v) || math.IsInf(v, 0) || v < 0 {
			return errors.New("policy weights must be finite and non-negative")
		}
	}
	return nil
}

func (e *MatchingEngine) LoadActivePolicy(ctx context.Context) (MatchingPolicy, error) {
	var (
		redisPolicy MatchingPolicy
		redisErr    error
	)
	if e.redisClient != nil {
		raw, err := e.redisClient.Get(ctx, ActiveMatchingPolicyRedisKey).Result()
		if err == nil {
			redisErr = json.Unmarshal([]byte(raw), &redisPolicy)
			if redisErr == nil {
				redisErr = redisPolicy.Validate()
				if !redisPolicy.Enabled {
					redisErr = ErrNoActiveMatchingPolicy
				}
			}
		} else if errors.Is(err, redis.Nil) {
			redisErr = ErrNoActiveMatchingPolicy
		} else {
			redisErr = err
		}
	} else {
		redisErr = ErrNoActiveMatchingPolicy
	}

	dbPolicy, dbErr := e.loadActivePolicyFromDB(ctx)
	switch {
	case dbErr == nil:
		if e.redisClient != nil && (redisErr != nil || redisPolicy.Version != dbPolicy.Version) {
			_ = e.StoreActivePolicy(ctx, dbPolicy)
		}
		return dbPolicy, nil
	case redisErr == nil:
		return redisPolicy, nil
	case !errors.Is(dbErr, ErrNoActiveMatchingPolicy):
		return MatchingPolicy{}, dbErr
	case !errors.Is(redisErr, ErrNoActiveMatchingPolicy):
		return MatchingPolicy{}, redisErr
	default:
		return MatchingPolicy{}, ErrNoActiveMatchingPolicy
	}
}

func (e *MatchingEngine) loadActivePolicyFromDB(ctx context.Context) (MatchingPolicy, error) {
	if e.db == nil {
		return MatchingPolicy{}, ErrNoActiveMatchingPolicy
	}

	var (
		version        string
		enabled        bool
		weightsJSON    string
		thresholdsJSON string
		geoStrategy    string
	)
	err := e.db.QueryRowContext(
		ctx,
		`SELECT version, enabled, weights_json::text, thresholds_json::text, geo_strategy
		 FROM matching_policy_configs
		 WHERE enabled = TRUE
		 ORDER BY updated_at DESC
		 LIMIT 1`,
	).Scan(&version, &enabled, &weightsJSON, &thresholdsJSON, &geoStrategy)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return MatchingPolicy{}, ErrNoActiveMatchingPolicy
		}
		return MatchingPolicy{}, err
	}

	policy, err := ParseMatchingPolicy(weightsJSON, thresholdsJSON, geoStrategy, version)
	if err != nil {
		return MatchingPolicy{}, err
	}
	policy.Enabled = enabled
	return policy, nil
}

func (e *MatchingEngine) StoreActivePolicy(ctx context.Context, policy MatchingPolicy) error {
	if err := policy.Validate(); err != nil {
		return err
	}
	if e.redisClient == nil {
		return errors.New("redis client is required to store active policy")
	}
	raw, err := json.Marshal(policy)
	if err != nil {
		return err
	}
	return e.redisClient.Set(ctx, ActiveMatchingPolicyRedisKey, raw, 0).Err()
}
