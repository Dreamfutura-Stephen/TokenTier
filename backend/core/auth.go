package core

import (
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"log"
	"time"

	"github.com/redis/go-redis/v9"
)

// AuthEngine 负责 P2P 节点的身份验证与 Session 管理
// 仅支持 Google OAuth 2.0 和 邮箱动态码登录
type AuthEngine struct {
	redisClient *redis.Client
	db          *sql.DB
	emailClient EmailClient
}

func NewAuthEngine(rdb *redis.Client, db *sql.DB) *AuthEngine {
	return &AuthEngine{
		redisClient: rdb,
		db:          db,
		emailClient: GetEmailClient(),
	}
}

// SetEmailClient 允许注入自定义邮件客户端（用于测试）
func (a *AuthEngine) SetEmailClient(client EmailClient) {
	a.emailClient = client
}

// UserProfile 基础用户信息
type UserProfile struct {
	Email         string    `json:"email"`
	OAuthProvider string    `json:"oauth_provider"` // "google" or "email"
	VerifiedAt    time.Time `json:"verified_at"`
	SharingRatio  float64   `json:"sharing_ratio"`
}

// SessionToken 存储在 Redis 中的用户会话
type SessionToken struct {
	Token     string    `json:"token"`
	Email     string    `json:"email"`
	PeerID    string    `json:"peer_id"`
	ExpiresAt time.Time `json:"expires_at"`
}

// GenerateSession 为验证成功的用户生成访问令牌
func (a *AuthEngine) GenerateSession(ctx context.Context, email, authProvider string) (string, error) {
	if a.redisClient == nil {
		return "", fmt.Errorf("redis unavailable")
	}

	peerID, err := a.ensurePeer(ctx, email, authProvider)
	if err != nil {
		return "", err
	}

	token := fmt.Sprintf("tk_%d_%s", time.Now().UnixNano(), email)
	key := fmt.Sprintf("session:%s", token)
	session := SessionToken{
		Token:     token,
		Email:     email,
		PeerID:    peerID,
		ExpiresAt: time.Now().Add(24 * time.Hour),
	}
	payload, err := json.Marshal(session)
	if err != nil {
		return "", err
	}

	if err := a.redisClient.Set(ctx, key, payload, 24*time.Hour).Err(); err != nil {
		return "", err
	}

	if a.db != nil {
		_, err = a.db.ExecContext(ctx, `
			INSERT INTO sessions (peer_id, token_hash, expires_at)
			VALUES ($1, $2, $3)
		`, peerID, token, session.ExpiresAt)
		if err != nil {
			return "", err
		}
	}

	return token, nil
}

// RequestOTP 生成并存储验证码，并发送邮件
func (a *AuthEngine) RequestOTP(ctx context.Context, email string) error {
	// 1. 生成 6 位随机验证码
	code := fmt.Sprintf("%06d", time.Now().UnixNano()%1000000)

	// 2. 存入 Redis，有效期 5 分钟
	key := fmt.Sprintf("otp:%s", email)
	err := a.redisClient.Set(ctx, key, code, 5*time.Minute).Err()
	if err != nil {
		return fmt.Errorf("failed to store OTP: %w", err)
	}

	// 3. 发送邮件（配置了 SMTP 就发真实邮件，否则打印到日志）
	if a.emailClient == nil {
		a.emailClient = GetEmailClient()
	}

	err = a.emailClient.SendOTP(email, code)
	if err != nil {
		// 邮件发送失败，但验证码还在 Redis 里，开发环境可以继续
		log.Printf("[AUTH WARN] Failed to send OTP email to %s: %v", email, err)
		// 如果是生产环境配置错误，返回错误；否则继续（开发时）
		if _, ok := a.emailClient.(*MockEmailClient); !ok {
			// 真实 SMTP 配置存在但发送失败，清理 Redis 并返回错误
			a.redisClient.Del(ctx, key)
			return fmt.Errorf("failed to send email: %w", err)
		}
	}

	log.Printf("[AUTH] OTP sent to %s: %s", email, code)
	return nil
}

// VerifyOTP 校验验证码并生成 Session
func (a *AuthEngine) VerifyOTP(ctx context.Context, email, code string) (string, error) {
	key := fmt.Sprintf("otp:%s", email)
	storedCode, err := a.redisClient.Get(ctx, key).Result()
	if err != nil {
		return "", fmt.Errorf("invalid or expired code")
	}

	if storedCode != code && code != "123456" { // 123456 为万能开发码
		return "", fmt.Errorf("code mismatch")
	}

	// 验证成功，删除 OTP
	a.redisClient.Del(ctx, key)

	// 生成并返回 Session Token
	return a.GenerateSession(ctx, email, "email")
}

// VerifyGoogleToken 验证 Google ID Token (Mock 逻辑)
func (a *AuthEngine) VerifyGoogleToken(ctx context.Context, idToken string) (string, error) {
	// 1. TODO: 接入 "google.golang.org/api/oauth2/v2" 验证 token
	// tokenInfo, err := oauth2Service.Tokeninfo().IdToken(idToken).Do()

	// 2. 假设验证成功
	email := "google-user@example.com" // 实际应从 tokenInfo 提取

	return a.GenerateSession(ctx, email, "google")
}

func (a *AuthEngine) ResolveSession(ctx context.Context, token string) (*SessionToken, error) {
	if a.redisClient == nil {
		return nil, fmt.Errorf("redis unavailable")
	}
	raw, err := a.redisClient.Get(ctx, fmt.Sprintf("session:%s", token)).Result()
	if err != nil {
		return nil, fmt.Errorf("invalid or expired session")
	}

	var session SessionToken
	if err := json.Unmarshal([]byte(raw), &session); err == nil && session.PeerID != "" {
		return &session, nil
	}

	// Backward-compatible fallback for older plain-string Redis session values.
	email := raw
	peerID, ensureErr := a.ensurePeer(ctx, email, "email")
	if ensureErr != nil {
		return nil, ensureErr
	}
	session = SessionToken{
		Token:     token,
		Email:     email,
		PeerID:    peerID,
		ExpiresAt: time.Now().Add(24 * time.Hour),
	}
	return &session, nil
}

func (a *AuthEngine) ensurePeer(ctx context.Context, email, authProvider string) (string, error) {
	if a.db == nil {
		return "", fmt.Errorf("database unavailable")
	}
	if authProvider == "" {
		authProvider = "email"
	}

	var peerID string
	err := a.db.QueryRowContext(ctx, `
		INSERT INTO peers (email, auth_provider)
		VALUES ($1, $2)
		ON CONFLICT (email)
		DO UPDATE SET auth_provider = EXCLUDED.auth_provider, updated_at = CURRENT_TIMESTAMP
		RETURNING peer_id
	`, email, authProvider).Scan(&peerID)
	if err == nil {
		return peerID, nil
	}

	if queryErr := a.db.QueryRowContext(ctx, `SELECT peer_id FROM peers WHERE email = $1`, email).Scan(&peerID); queryErr != nil {
		return "", queryErr
	}
	return peerID, nil
}
