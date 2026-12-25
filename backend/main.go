package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"

	"tokenloop/core"

	_ "github.com/lib/pq"
	"github.com/redis/go-redis/v9"
)

type contextKey string

const (
	peerIDContextKey contextKey = "peer_id"
	emailContextKey  contextKey = "email"
)

// Edge Gateway (Phase 2 Core API Gateway)
var (
	db  *sql.DB
	rdb *redis.Client
	ctx = context.Background()
)

func initStorage() {
	// 1. 初始化 PostgreSQL
	pgHost := os.Getenv("PG_HOST")
	if pgHost == "" {
		pgHost = "localhost"
	}
	pgPort := os.Getenv("PG_PORT")
	if pgPort == "" {
		pgPort = "5432"
	}
	pgUser := os.Getenv("PG_USER")
	if pgUser == "" {
		pgUser = "tokenloop_user"
	}
	pgPassword := os.Getenv("PG_PASSWORD")
	if pgPassword == "" {
		pgPassword = "tokenloop_password"
	}
	pgDBName := os.Getenv("PG_DBNAME")
	if pgDBName == "" {
		pgDBName = "tokenloop_db"
	}
	pgSSLMode := os.Getenv("PG_SSLMODE")
	if pgSSLMode == "" {
		pgSSLMode = "disable"
	}
	connStr := fmt.Sprintf("host=%s port=%s user=%s password=%s dbname=%s sslmode=%s",
		pgHost, pgPort, pgUser, pgPassword, pgDBName, pgSSLMode)
	var err error
	db, err = sql.Open("postgres", connStr)
	if err != nil {
		log.Printf("Warn: Failed to connect to PostgreSQL: %v", err)
	} else if err := db.Ping(); err != nil {
		log.Printf("Warn: Failed to ping PostgreSQL: %v", err)
	} else {
		log.Println("PostgreSQL connected.")
		if _, err := db.ExecContext(ctx, `CREATE EXTENSION IF NOT EXISTS "uuid-ossp"`); err != nil {
			log.Printf("Warn: Failed to ensure uuid extension: %v", err)
		}
		if err := core.EnsureRouteSchema(ctx, db); err != nil {
			log.Printf("Warn: Failed to ensure route schema: %v", err)
		}
	}

	// 2. 初始化 Redis (用于撮合订单簿, 状态共享, 并发限流)
	redisHost := os.Getenv("REDIS_HOST")
	if redisHost == "" {
		redisHost = "localhost"
	}
	rdb = redis.NewClient(&redis.Options{
		Addr: redisHost + ":6379",
	})
	if err := rdb.Ping(ctx).Err(); err != nil {
		log.Printf("Warn: Failed to connect to Redis: %v", err)
	} else {
		log.Println("Redis connected.")
	}

	// 3. 初始化邮件客户端 (检查 SMTP 配置)
	core.InitEmailClient()
	if os.Getenv("SMTP_PASS") != "" {
		log.Println("Email client configured (SMTP).")
	} else {
		log.Println("Email client using mock mode (set SMTP_PASS for real emails).")
	}
}

// 身份初查与限流中间件 (Rate Limiter & Auth Interceptor)
func authMiddleware(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		// CORS Headers
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Methods", "POST, GET, OPTIONS")
		w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type")
		if r.Method == "OPTIONS" {
			w.WriteHeader(http.StatusOK)
			return
		}

		authHeader := r.Header.Get("Authorization")
		if authHeader == "" || !strings.HasPrefix(authHeader, "Bearer ") {
			http.Error(w, `{"error": "Missing or invalid Authorization header"}`, http.StatusUnauthorized)
			return
		}

		// Client IP 限流 (简易防刷)
		ip := strings.Split(r.RemoteAddr, ":")[0]
		rateKey := "rate:" + ip
		if rdb != nil {
			count, _ := rdb.Incr(ctx, rateKey).Result()
			if count == 1 {
				rdb.Expire(ctx, rateKey, time.Second) // 1 秒过期
			}
			if count > 50 { // 50 QPS
				http.Error(w, `{"error": "Too Many Requests"}`, http.StatusTooManyRequests)
				return
			}
		}

		auth := core.NewAuthEngine(rdb, db)
		session, err := auth.ResolveSession(r.Context(), strings.TrimSpace(authHeader[7:]))
		if err != nil {
			http.Error(w, fmt.Sprintf(`{"error":"%v"}`, err), http.StatusUnauthorized)
			return
		}

		requestCtx := context.WithValue(r.Context(), peerIDContextKey, session.PeerID)
		requestCtx = context.WithValue(requestCtx, emailContextKey, session.Email)
		next(w, r.WithContext(requestCtx))
	}
}

func main() {
	initStorage()
	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}

	mux := http.NewServeMux()

	// 代理测试打底路由
	mux.HandleFunc("/ping", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		w.Write([]byte(`{"status": "ok", "message": "TokenNet Edge Gateway is running", "phase": 2}`))
	})

	// 授权路由 (不需要 authMiddleware)
	mux.HandleFunc("/auth/otp/request", handleRequestOTP)
	mux.HandleFunc("/auth/otp/verify", handleVerifyOTP)
	mux.HandleFunc("/auth/google/login", handleGoogleLogin)

	// 统计与查询 (需要 authMiddleware)
	mux.HandleFunc("/karma/stats", authMiddleware(handleKarmaStats))
	mux.HandleFunc("/tribunal/logs", authMiddleware(handleTribunalLogs))
	mux.HandleFunc("/market/all", handleMarketAll)
	mux.HandleFunc("/market/leaderboard", handleMarketLeaderboard)
	mux.HandleFunc("/market/blacklist", handleMarketBlacklist)
	mux.HandleFunc("/auth/invite/info", authMiddleware(handleInviteInfo))
	mux.HandleFunc("/routing/channels", authMiddleware(handleRouteChannels))
	mux.HandleFunc("/routing/channels/", authMiddleware(handleRouteChannelConfig))
	mux.HandleFunc("/routing/notifications/preferences", authMiddleware(handleRouteNotificationPreferences))
	mux.HandleFunc("/routing/switch-logs", authMiddleware(handleRouteSwitchLogs))

	// P2P 节点注册与心跳
	mux.HandleFunc("/p2p/register", authMiddleware(handleP2PRegister))
	mux.HandleFunc("/p2p/heartbeat", authMiddleware(handleP2PHeartbeat))

	// 兼容 OpenAI 标准的关键接驳口
	// 支持全局路由 /v1/chat/completions
	// 及 Agent 专属路由 /v1/{agent_path}/chat/completions
	mux.HandleFunc("/v1/", authMiddleware(handleChatCompletions))

	// 可观测性端点 (Phase 4)
	mux.HandleFunc("/healthz", handleHealthz)
	mux.HandleFunc("/metrics", handleMetrics)

	// 未来 TLS/SSL 将在此处配置启动 ListenAndServeTLS 或者交给 Nginx / Caddy 代理
	addr := ":" + port
	log.Printf("TokenNet Edge Gateway starting on %s", addr)
	if err := http.ListenAndServe(addr, mux); err != nil {
		log.Fatalf("Gateway Failed: %v", err)
	}
}

// handleRequestOTP 处理邮箱验证码请求
func handleRequestOTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
	if r.Method == "OPTIONS" {
		return
	}

	var req struct {
		Email string `json:"email"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, `{"error": "Invalid JSON"}`, http.StatusBadRequest)
		return
	}

	auth := core.NewAuthEngine(rdb, db)
	err := auth.RequestOTP(ctx, req.Email)
	if err != nil {
		http.Error(w, fmt.Sprintf(`{"error": "%v"}`, err), http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	w.Write([]byte(`{"status": "sent"}`))
}

// handleVerifyOTP 校验验证码
func handleVerifyOTP(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
	if r.Method == "OPTIONS" {
		return
	}

	var req struct {
		Email string `json:"email"`
		Code  string `json:"code"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "Invalid JSON", http.StatusBadRequest)
		return
	}

	auth := core.NewAuthEngine(rdb, db)
	token, err := auth.VerifyOTP(ctx, req.Email, req.Code)
	if err != nil {
		http.Error(w, fmt.Sprintf(`{"error": "%v"}`, err), http.StatusUnauthorized)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]string{"token": token, "email": req.Email})
}

// handleKarmaStats 获取积分状态
func handleKarmaStats(w http.ResponseWriter, r *http.Request) {
	peerID := peerIDFromRequest(r)

	rg := core.NewRatioGuard(rdb)
	check, _ := rg.CheckRatio(ctx, peerID)

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]interface{}{
		"balance": 12500, // 实际应从 Redis 直接查
		"ratio":   check.Ratio,
		"status":  "Active",
	})
}

// handleTribunalLogs 获取仲裁日志
func handleTribunalLogs(w http.ResponseWriter, r *http.Request) {
	// 从 Redis LRange 获取最近罚没记录
	logs, _ := rdb.LRange(ctx, "karma:penalty_history:PEER-SEEDER-999", 0, 10).Result()

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(logs)
}

// handleGoogleLogin 处理 Google ID Token
func handleGoogleLogin(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Access-Control-Allow-Headers", "Content-Type")
	if r.Method == "OPTIONS" {
		return
	}

	var req struct {
		IDToken string `json:"id_token"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, "Invalid JSON", http.StatusBadRequest)
		return
	}

	auth := core.NewAuthEngine(rdb, db)
	token, err := auth.VerifyGoogleToken(ctx, req.IDToken)
	if err != nil {
		http.Error(w, fmt.Sprintf(`{"error": "%v"}`, err), http.StatusUnauthorized)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]string{"token": token, "email": "google-user@example.com"})
}

// handleMarketAll 获取市场快照 (定价、供需)
func handleMarketAll(w http.ResponseWriter, r *http.Request) {
	// 汇总各 Tier 的定价数据
	pricing := []map[string]interface{}{}
	for model, rate := range core.DefaultKarmaRates {
		pricing = append(pricing, map[string]interface{}{
			"model":    model,
			"tier":     rate.Tier,
			"in_k":     rate.InputPerK,
			"out_k":    rate.OutputPerK,
			"is_free":  rate.IsFreeTier,
			"priority": "已开启 (1.2x)", // 示意优先权偏移
		})
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]interface{}{
		"seeders":  124,  // 实际从 Registry 获取
		"leechers": 85,   // 实际通过 Redis Keys 统计
		"tps":      2450, // tokens per second
		"pricing":  pricing,
	})
}

// handleMarketLeaderboard 获取贡献榜单
func handleMarketLeaderboard(w http.ResponseWriter, r *http.Request) {
	rank := core.NewRankingEngine(rdb)
	res, _ := rank.GetLeaderboard(context.Background(), 10)

	winners := []map[string]interface{}{}
	for i, z := range res {
		winners = append(winners, map[string]interface{}{
			"rank":  i + 1,
			"node":  z.Member.(string),
			"score": int(z.Score),
		})
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(winners)
}

// handleMarketBlacklist 获取黑名单榜单
func handleMarketBlacklist(w http.ResponseWriter, r *http.Request) {
	bl := core.NewBlacklistEngine(rdb)
	res, _ := bl.GetBlacklist(context.Background(), 10)

	losers := []map[string]interface{}{}
	for i, z := range res {
		parts := strings.Split(z.Member.(string), "|")
		nodeID := parts[0]
		reason := "Unknown Violation"
		if len(parts) > 1 {
			reason = parts[1]
		}

		losers = append(losers, map[string]interface{}{
			"rank":   i + 1,
			"node":   nodeID,
			"reason": reason,
			"time":   time.Unix(int64(z.Score), 0).Format("2006-01-02"),
		})
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(losers)
}

// handleInviteInfo 获取个人邀请信息
func handleInviteInfo(w http.ResponseWriter, r *http.Request) {
	peerID := peerIDFromRequest(r)
	tr := core.NewInviteEngine(rdb)

	code, _ := tr.CreateInviteCode(context.Background(), peerID)
	invitees, _ := rdb.SMembers(context.Background(), fmt.Sprintf("invites:list:%s", peerID)).Result()

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]interface{}{
		"invite_code": code,
		"invitees":    invitees,
		"limit":       3,
		"count":       len(invitees),
	})
}

func handleRouteChannels(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, `{"error":"Method not allowed"}`, http.StatusMethodNotAllowed)
		return
	}
	if db == nil {
		http.Error(w, `{"error":"Database unavailable"}`, http.StatusServiceUnavailable)
		return
	}

	repo := core.NewSQLRouteConfigRepository(db)
	channels, err := repo.ListChannels(r.Context(), peerIDFromRequest(r))
	if err != nil && !errors.Is(err, core.ErrNoRouteChainConfigured) {
		http.Error(w, fmt.Sprintf(`{"error":"%v"}`, err), http.StatusInternalServerError)
		return
	}
	if channels == nil {
		channels = []core.RouteChannelSummary{}
	}
	json.NewEncoder(w).Encode(map[string]interface{}{"channels": channels})
}

func handleRouteChannelConfig(w http.ResponseWriter, r *http.Request) {
	if db == nil {
		http.Error(w, `{"error":"Database unavailable"}`, http.StatusServiceUnavailable)
		return
	}

	channelName := strings.TrimPrefix(r.URL.Path, "/routing/channels/")
	channelName = strings.TrimSuffix(channelName, "/config")
	channelName = strings.Trim(channelName, "/")
	if channelName == "" {
		http.Error(w, `{"error":"Missing channel name"}`, http.StatusBadRequest)
		return
	}

	repo := core.NewSQLRouteConfigRepository(db)
	switch r.Method {
	case http.MethodGet:
		cfg, err := repo.LoadChannelConfig(r.Context(), peerIDFromRequest(r), channelName)
		if err != nil {
			if errors.Is(err, core.ErrNoRouteChainConfigured) {
				http.Error(w, `{"error":"Channel config not found"}`, http.StatusNotFound)
				return
			}
			http.Error(w, fmt.Sprintf(`{"error":"%v"}`, err), http.StatusInternalServerError)
			return
		}
		json.NewEncoder(w).Encode(cfg)
	case http.MethodPut:
		var cfg core.RouteChannelConfig
		if err := json.NewDecoder(r.Body).Decode(&cfg); err != nil {
			http.Error(w, `{"error":"Invalid JSON request body"}`, http.StatusBadRequest)
			return
		}
		cfg.Name = channelName
		if err := repo.UpsertChannelConfig(r.Context(), peerIDFromRequest(r), cfg); err != nil {
			status := http.StatusInternalServerError
			if errors.Is(err, core.ErrInvalidRouteConfig) {
				status = http.StatusBadRequest
			}
			http.Error(w, fmt.Sprintf(`{"error":"%v"}`, err), status)
			return
		}
		updated, err := repo.LoadChannelConfig(r.Context(), peerIDFromRequest(r), channelName)
		if err != nil {
			http.Error(w, fmt.Sprintf(`{"error":"%v"}`, err), http.StatusInternalServerError)
			return
		}
		json.NewEncoder(w).Encode(updated)
	default:
		http.Error(w, `{"error":"Method not allowed"}`, http.StatusMethodNotAllowed)
	}
}

func handleRouteNotificationPreferences(w http.ResponseWriter, r *http.Request) {
	if db == nil {
		http.Error(w, `{"error":"Database unavailable"}`, http.StatusServiceUnavailable)
		return
	}

	repo := core.NewSQLRouteNotificationRepository(db)
	peerID := peerIDFromRequest(r)

	switch r.Method {
	case http.MethodGet:
		prefs, err := repo.LoadPreferences(r.Context(), peerID)
		if err != nil {
			http.Error(w, fmt.Sprintf(`{"error":"%v"}`, err), http.StatusInternalServerError)
			return
		}
		json.NewEncoder(w).Encode(prefs)
	case http.MethodPut:
		var prefs core.RouteNotificationPreferences
		if err := json.NewDecoder(r.Body).Decode(&prefs); err != nil {
			http.Error(w, `{"error":"Invalid JSON request body"}`, http.StatusBadRequest)
			return
		}
		if err := repo.UpsertPreferences(r.Context(), peerID, prefs); err != nil {
			http.Error(w, fmt.Sprintf(`{"error":"%v"}`, err), http.StatusInternalServerError)
			return
		}
		json.NewEncoder(w).Encode(prefs)
	default:
		http.Error(w, `{"error":"Method not allowed"}`, http.StatusMethodNotAllowed)
	}
}

func handleRouteSwitchLogs(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, `{"error":"Method not allowed"}`, http.StatusMethodNotAllowed)
		return
	}
	if db == nil {
		http.Error(w, `{"error":"Database unavailable"}`, http.StatusServiceUnavailable)
		return
	}

	repo := core.NewSQLRouteNotificationRepository(db)
	filter := core.RouteSwitchEventFilter{}
	if raw := strings.TrimSpace(r.URL.Query().Get("since")); raw != "" {
		parsed, err := time.Parse(time.RFC3339, raw)
		if err != nil {
			http.Error(w, `{"error":"Invalid since value"}`, http.StatusBadRequest)
			return
		}
		filter.Since = parsed
	}
	if raw := strings.TrimSpace(r.URL.Query().Get("request_id")); raw != "" {
		filter.RequestID = raw
	}
	if raw := strings.TrimSpace(r.URL.Query().Get("channel")); raw != "" {
		filter.Channel = raw
	}
	if raw := strings.TrimSpace(r.URL.Query().Get("limit")); raw != "" {
		parsed, err := strconv.Atoi(raw)
		if err != nil || parsed <= 0 {
			http.Error(w, `{"error":"Invalid limit value"}`, http.StatusBadRequest)
			return
		}
		filter.Limit = parsed
	}

	events, err := repo.ListSwitchEvents(r.Context(), peerIDFromRequest(r), filter)
	if err != nil {
		http.Error(w, fmt.Sprintf(`{"error":"%v"}`, err), http.StatusInternalServerError)
		return
	}
	json.NewEncoder(w).Encode(map[string]interface{}{"events": events})
}

// 模拟内建的 Agent 配置 (实际应从 DB 获取)
var mockAgents = []core.AgentConfig{
	{ID: 1, Name: "Grok Build Editor", RoutePath: "/v1/grokbuild", ModelMap: map[string]string{"gpt-4": "gpt-4o", "gpt-3.5-turbo": "gpt-4o-mini"}, Provider: "OpenAI 官方渠道", IsEnabled: true},
	{ID: 2, Name: "Cline (VS Code)", RoutePath: "/v1/cline", ModelMap: map[string]string{"claude-3.5-sonnet": "claude-3-5-sonnet-20241022"}, Provider: "Anthropic 直连", IsEnabled: true},
}

// P2P 互助路由核心：接收请求 → 匹配做种节点 → 转发 → 截取 usage → Karma 结算
func handleChatCompletions(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Access-Control-Allow-Origin", "*")
	w.Header().Set("Content-Type", "application/json")
	requestID := fmt.Sprintf("req_%d", time.Now().UnixNano())

	// 1. 甄别是否通过 Agent 专属路由进入
	var currentAgent *core.AgentConfig
	path := r.URL.Path
	for _, ag := range mockAgents {
		if strings.HasPrefix(path, ag.RoutePath) {
			currentAgent = &ag
			break
		}
	}

	// 2. 解析请求体，获取原始模型名
	var body map[string]interface{}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		http.Error(w, `{"error": "Invalid JSON request body"}`, http.StatusBadRequest)
		return
	}

	originalModel, _ := body["model"].(string)

	// 3. 分享率 (Sharing Ratio) 校验 — 核心互助规则
	peerID := peerIDFromRequest(r)
	ratioGuard := core.NewRatioGuard(rdb)
	ratioCheck, err := ratioGuard.CheckRatio(context.Background(), peerID)
	if err != nil {
		log.Printf("[RATIO ERROR] %v", err)
	} else if !ratioCheck.IsAllowed {
		w.WriteHeader(http.StatusForbidden)
		json.NewEncoder(w).Encode(map[string]string{
			"error": "Sharing ratio too low. Please seed more nodes.",
			"ratio": fmt.Sprintf("%.2f", ratioCheck.Ratio),
		})
		return
	}

	// 4. 模型重映射 (Remapping Logic - ccswitch 特色)
	interceptor := core.NewUsageInterceptor()
	targetModel := interceptor.RemapModel(originalModel, currentAgent)
	body["model"] = targetModel

	// 5. Tribunal 暗水印注入 (P2P 零信任基石)
	tribunal := core.NewTribunal(rdb)
	messages, _ := body["messages"].([]interface{})
	// 将 []interface{} 转为 []map[string]interface{}
	coreMessages := make([]map[string]interface{}, len(messages))
	for i, m := range messages {
		if msgMap, ok := m.(map[string]interface{}); ok {
			coreMessages[i] = msgMap
		}
	}

	isInjected, injectedMessages, trapID := tribunal.InjectProbe(coreMessages)
	if isInjected {
		body["messages"] = injectedMessages
		log.Printf("[TRIBUNAL PROBE] Injected Trap %s into request stream", trapID)
	}

	// 5.5. 用户自定义的顺序路由链（如果已配置，则直接尝试真实上游）
	var (
		orderedRoute     *core.RouteExecutionResult
		upstreamResponse *core.UpstreamChatResponse
	)
	if currentAgent != nil && currentAgent.Provider != "" && db != nil && looksLikeUUID(peerID) {
		executor := core.NewRouteExecutor(core.NewSQLRouteRepository(db), core.LogRouteNoticeHook{})
		routeResult, routeErr := executor.Execute(r.Context(), core.RouteExecutionRequest{
			RequestID:      requestID,
			OwnerPeerID:    peerID,
			ChannelName:    currentAgent.Provider,
			OriginalModel:  originalModel,
			EffectiveModel: targetModel,
		}, func(ctx context.Context, entry core.RouteChainEntry) core.RouteAttemptResult {
			switch {
			case strings.EqualFold(entry.AccountStatus, "INVALID"):
				return core.RouteAttemptResult{FailureType: core.RouteFailureAuthInvalid, FailureReason: "account credential invalid"}
			case entry.BalanceAvailable <= 0:
				return core.RouteAttemptResult{FailureType: core.RouteFailureBalanceInsufficient, FailureReason: "account balance insufficient"}
			case entry.QuotaLimit > 0 && entry.QuotaUsed >= entry.QuotaLimit:
				return core.RouteAttemptResult{FailureType: core.RouteFailureQuotaExhausted, FailureReason: "account quota exhausted"}
			default:
				attemptBody := make(map[string]interface{}, len(body))
				for key, value := range body {
					attemptBody[key] = value
				}
				attemptBody["model"] = entry.ModelName

				// 强制注入 stream_options 确保上游返回 usage（零信任记账基石）
				interceptor := core.NewUsageInterceptor()
				attemptBody = interceptor.InjectStreamOptions(attemptBody)

				resp, attempt := core.ExecuteUpstreamChat(ctx, entry, attemptBody)
				if attempt.Success && resp != nil {
					upstreamResponse = resp
				}
				return attempt
			}
		})
		switch {
		case routeErr == nil:
			orderedRoute = routeResult
			if routeResult.SelectedEntry != nil {
				targetModel = routeResult.SelectedEntry.ModelName
				log.Printf("[ORDERED ROUTER] request=%s channel=%s entry=%s model=%s account=%s",
					requestID, currentAgent.Provider, routeResult.SelectedEntry.RouteEntryID, routeResult.SelectedEntry.ModelName, routeResult.SelectedEntry.AccountLabel)
			} else if routeResult.Stopped {
				w.WriteHeader(http.StatusServiceUnavailable)
				json.NewEncoder(w).Encode(map[string]interface{}{
					"error":      routeResult.FailureReason,
					"type":       string(routeResult.FailureType),
					"request_id": requestID,
				})
				return
			}
		case errors.Is(routeErr, core.ErrNoRouteChainConfigured):
			log.Printf("[ORDERED ROUTER] request=%s no configured route chain for channel=%s, falling back to legacy path", requestID, currentAgent.Provider)
		default:
			log.Printf("[ORDERED ROUTER ERROR] request=%s err=%v", requestID, routeErr)
			w.WriteHeader(http.StatusBadGateway)
			json.NewEncoder(w).Encode(map[string]interface{}{
				"error":      routeErr.Error(),
				"request_id": requestID,
			})
			return
		}
	}

	if currentAgent != nil {
		log.Printf("[AGENT ROUTED] Incoming: %s, Applied Model: %s, Agent: %s, Throttled: %v",
			path, targetModel, currentAgent.Name, ratioCheck.IsThrottled)
	} else {
		log.Printf("[GLOBAL ROUTED] Incoming: %s, Model: %s, Throttled: %v",
			path, targetModel, ratioCheck.IsThrottled)
	}

	if orderedRoute != nil && orderedRoute.SelectedEntry != nil && upstreamResponse != nil {
		if upstreamResponse.BodyStream != nil {
			copyUpstreamHeaders(w.Header(), upstreamResponse.Headers)

			// 使用 ProxySSEStream 透传并零信任截取 usage
			interceptor := core.NewUsageInterceptor()
			streamUsage, err := interceptor.ProxySSEStream(&http.Response{
				Body:       upstreamResponse.BodyStream,
				StatusCode: upstreamResponse.StatusCode,
				Header:     upstreamResponse.Headers,
			}, w, ratioCheck.IsThrottled)

			if err != nil {
				log.Printf("[ORDERED ROUTER STREAM ERROR] request=%s err=%v", requestID, err)
			}

			// 异步触发 Karma 结算（基于截取的 usage）
			go func() {
				if streamUsage == nil {
					log.Printf("[KARMA WARN] request=%s no usage captured from stream", requestID)
					return
				}

				req := &core.SwapRequest{
					LeecherID:      peerID,
					SeederNodeID:   orderedRoute.SelectedEntry.RouteEntryID, // 使用路由条目 ID 作为 seeder 标识
					SwapID:         "SWAP-" + requestID,
					Model:          targetModel,
					PromptTokens:   streamUsage.PromptTokens,
					CompleteTokens: streamUsage.CompletionTokens,
				}

				karmaEngine := core.NewKarma(rdb)
				if err := karmaEngine.SettleSwap(context.Background(), req); err != nil {
					log.Printf("[KARMA ERROR] request=%s settlement failed: %v", requestID, err)
				} else {
					log.Printf("[KARMA SETTLED] request=%s tokens=%d", requestID, streamUsage.TotalTokens)
				}
			}()
			return
		}

		resp := map[string]interface{}{}
		if err := json.Unmarshal(upstreamResponse.Body, &resp); err != nil {
			w.WriteHeader(http.StatusBadGateway)
			json.NewEncoder(w).Encode(map[string]interface{}{
				"error":      "invalid upstream response",
				"request_id": requestID,
			})
			return
		}

		resp["route"] = map[string]interface{}{
			"channel":  currentAgent.Provider,
			"entry":    orderedRoute.SelectedEntry.RouteEntryID,
			"account":  orderedRoute.SelectedEntry.AccountLabel,
			"model":    orderedRoute.SelectedEntry.ModelName,
			"switches": routeSwitches(orderedRoute),
		}
		resp["request_id"] = requestID
		json.NewEncoder(w).Encode(resp)
		return
	}

	// 6. 选择最优路线 (P2P 模式与匹配撮合)
	matcher := core.NewMatchingEngine(rdb)
	matchResult, matchErr := matcher.MatchShareSession(r.Context(), peerID, targetModel, "")
	if matchErr != nil || matchResult == nil || matchResult.Node == nil {
		w.WriteHeader(http.StatusServiceUnavailable)
		json.NewEncoder(w).Encode(map[string]interface{}{
			"error":      fmt.Sprintf("Matching failed: %v", matchErr),
			"request_id": requestID,
		})
		return
	}
	seederID := matchResult.Node.NodeID

	handshake := core.NewHandshakeEngine(rdb)
	sessionID, err := handshake.PrepareRelay(ctx, peerID, seederID)
	if err != nil {
		w.WriteHeader(http.StatusServiceUnavailable)
		json.NewEncoder(w).Encode(map[string]string{
			"error": fmt.Sprintf("Handshake failed: %v. Please try another node.", err),
		})
		return
	}
	defer handshake.CompleteRelay(ctx, seederID)

	// OPENSPEC: 沙盒环境激活 (AES-GCM 加密确保链路安全)
	// 在实际场景中，发往做种节点前必须将 Payload 加密，对方在本地沙盒环境内解密并代理给本地模型
	cryptoKey := "12345678901234567890123456789012" // 示例用 32 字节 Master Key，应由握手动态生成
	sandboxEngine, _ := core.NewCryptoEngine(cryptoKey)
	payloadRaw, _ := json.Marshal(body)
	encryptedPayload, encryptErr := sandboxEngine.EncryptPayload(payloadRaw)
	if encryptErr != nil {
		log.Printf("[SANDBOX ERROR] Payload encryption failed: %v", encryptErr)
	} else {
		log.Printf("[SANDBOX] Payload Encrypted for Relay (Session: %s), length: %d bytes (cipher)", sessionID, len(encryptedPayload))
	}

	// 7. 转发加密请求至 Seeder 桌面网关，获取上游大模型返回
	// (此处逻辑待与具体 Seeder 网络链路对接，如 WebRTC/SSE，目前仅 Mock 返回)

	// 模拟一次调用返回
	promptTokens := 42
	completeTokens := 204

	resp := map[string]interface{}{
		"id":      requestID,
		"object":  "chat.completion",
		"created": time.Now().Unix(),
		"choices": []map[string]interface{}{
			{
				"index": 0,
				"message": map[string]string{
					"role":    "assistant",
					"content": fmt.Sprintf("P2P Swarm Gateway Active. Processed by Node %s. Karma settlement engine online.", seederID),
				},
				"finish_reason": "stop",
			},
		},
		"usage": map[string]int{
			"prompt_tokens":     promptTokens,
			"completion_tokens": completeTokens,
			"total_tokens":      promptTokens + completeTokens,
		},
	}
	if orderedRoute != nil && orderedRoute.SelectedEntry != nil {
		resp["route"] = map[string]interface{}{
			"channel":  currentAgent.Provider,
			"entry":    orderedRoute.SelectedEntry.RouteEntryID,
			"account":  orderedRoute.SelectedEntry.AccountLabel,
			"model":    orderedRoute.SelectedEntry.ModelName,
			"switches": routeSwitches(orderedRoute),
		}
	} else {
		resp["route"] = map[string]interface{}{
			"type":    "p2p-swarm",
			"node_id": seederID,
			"model":   targetModel,
		}
	}

	json.NewEncoder(w).Encode(resp)

	// 异步触发 Karma 互助结算（零抽水）与 Tribunal 仲裁
	go func(targetSeederID string, modelUsed string) {
		// 1. 如果有探针，执行仲裁
		if isInjected {
			content := fmt.Sprintf("P2P Swarm Gateway Active. Processed by Node %s. Karma settlement engine online. ||TRP_ACK_992||", targetSeederID) // 注入探针后的模拟返回
			isFake, err := tribunal.VerifyResponse(trapID, content)
			if err != nil {
				log.Printf("[TRIBUNAL ERROR] Verification failed: %v", err)
			} else if isFake {
				tribunal.PunishNode(context.Background(), targetSeederID, trapID, content)
				return // 作弊节点不予结算 Karma
			}
		}

		req := &core.SwapRequest{
			LeecherID:      peerID,
			SeederNodeID:   targetSeederID,
			SwapID:         "SWAP-" + fmt.Sprintf("%d", time.Now().UnixMilli()),
			Model:          modelUsed,
			PromptTokens:   promptTokens,
			CompleteTokens: completeTokens,
		}

		karmaEngine := core.NewKarma(rdb)
		err := karmaEngine.SettleSwap(context.Background(), req)
		if err != nil {
			log.Printf("Karma Settlement Error: %v", err)
		}
	}(seederID, targetModel)
}

func looksLikeUUID(v string) bool {
	if len(v) != 36 {
		return false
	}
	return v[8] == '-' && v[13] == '-' && v[18] == '-' && v[23] == '-'
}

func peerIDFromRequest(r *http.Request) string {
	if r == nil {
		return ""
	}
	peerID, _ := r.Context().Value(peerIDContextKey).(string)
	return peerID
}

func copyUpstreamHeaders(dst, src http.Header) {
	for key, values := range src {
		if strings.EqualFold(key, "Content-Length") {
			continue
		}
		for _, value := range values {
			dst.Add(key, value)
		}
	}
}

func routeSwitches(result *core.RouteExecutionResult) []map[string]string {
	if result == nil {
		return nil
	}
	switches := make([]map[string]string, 0, len(result.Attempted))
	for _, attempt := range result.Attempted {
		if attempt.Result != "SWITCHED" {
			continue
		}
		switches = append(switches, map[string]string{
			"from_entry":     attempt.FromRouteEntryID,
			"to_entry":       attempt.ToRouteEntryID,
			"failure_type":   string(attempt.FailureType),
			"failure_reason": attempt.FailureReason,
		})
	}
	return switches
}

// handleP2PRegister 处理 P2P 节点上线注册
func handleP2PRegister(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, `{"error":"Method not allowed"}`, http.StatusMethodNotAllowed)
		return
	}
	var node core.PeerNode
	if err := json.NewDecoder(r.Body).Decode(&node); err != nil {
		http.Error(w, `{"error":"Invalid JSON"}`, http.StatusBadRequest)
		return
	}

	node.PeerID = peerIDFromRequest(r)
	if node.NodeID == "" {
		node.NodeID = "node_" + strconv.FormatInt(time.Now().UnixNano(), 10)
	}
	if node.SourceType == "" {
		node.SourceType = "OPEN_MODEL" // 强制安全边界：P2P池只允许开源模型
	}

	reg := core.NewRegistry(rdb)
	if err := reg.RegisterNode(r.Context(), &node); err != nil {
		http.Error(w, fmt.Sprintf(`{"error":"%v"}`, err), http.StatusBadRequest)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]interface{}{
		"status":  "registered",
		"node_id": node.NodeID,
	})
}

// handleP2PHeartbeat 处理做种节点的心跳
func handleP2PHeartbeat(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, `{"error":"Method not allowed"}`, http.StatusMethodNotAllowed)
		return
	}
	var req struct {
		NodeID    string `json:"node_id"`
		LatencyMs int    `json:"latency_ms"`
	}
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		http.Error(w, `{"error":"Invalid JSON"}`, http.StatusBadRequest)
		return
	}

	hb := core.NewHeartbeat(rdb, core.NewRegistry(rdb))
	if err := hb.Ping(r.Context(), req.NodeID, req.LatencyMs); err != nil {
		http.Error(w, fmt.Sprintf(`{"error":"%v"}`, err), http.StatusInternalServerError)
		return
	}

	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(map[string]string{"status": "alive"})
}

// handleHealthz 健康检查端点 — 探测 Postgres 与 Redis 连通性
func handleHealthz(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")

	pgOK := db != nil && db.PingContext(r.Context()) == nil
	redisOK := rdb != nil && rdb.Ping(r.Context()).Err() == nil

	status := "ok"
	httpStatus := http.StatusOK
	if !pgOK || !redisOK {
		status = "degraded"
		httpStatus = http.StatusServiceUnavailable
	}

	w.WriteHeader(httpStatus)
	json.NewEncoder(w).Encode(map[string]interface{}{
		"status":   status,
		"postgres": pgOK,
		"redis":    redisOK,
	})
}

// handleMetrics 简易指标端点 — 返回 Redis 关键计数器供 Grafana/外部抓取
// TODO: Phase 4 升级为 Prometheus client_golang 标准格式
func handleMetrics(w http.ResponseWriter, r *http.Request) {
	w.Header().Set("Content-Type", "application/json")

	ctx := r.Context()
	activeNodes, _ := rdb.SCard(ctx, "p2p:nodes:online").Result()
	globalReserve, _ := rdb.Get(ctx, "karma:global:reservoir").Int64()

	json.NewEncoder(w).Encode(map[string]interface{}{
		"active_nodes":           activeNodes,
		"karma_global_reservoir": globalReserve,
	})
}
