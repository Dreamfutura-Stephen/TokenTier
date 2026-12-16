# TokenNet 模拟数据替换计划

> 目标：将当前代码中的 Mock/模拟/TODO 部分全部替换为生产级实现

---

## 一、模拟数据清单（按优先级排序）

| 序号 | 模块 | 文件位置 | 当前状态 | 优先级 | 预估工时 |
|------|------|----------|----------|--------|----------|
| 1 | **SMTP 邮件服务** | `backend/core/auth.go:103` | 只打印到控制台 | 🔴 P0 | 4h |
| 2 | **Google OAuth 验证** | `backend/core/auth.go:128` | 返回假邮箱 | 🔴 P0 | 6h |
| 3 | **Tribunal 暗水印仲裁** | `backend/core/tribunal.go:116-133` | Arbiter 判定模拟 | 🔴 P1 | 8h |
| 4 | **Usage 估算兜底** | `backend/core/usage_interceptor.go:135` | 未实现 chunk 估算 | 🟡 P2 | 3h |
| 5 | **B2C 企业网关** | `backend/core/b2c_gateway.go:36-64` | 转发逻辑被注释 | 🟡 P2 | 6h |
| 6 | **Prometheus 指标** | `backend/main.go:1041` | TODO 注释 | 🟢 P3 | 4h |
| 7 | **HTTP 健康检查** | `desktop/src-tauri/src/components/supervisor.rs:323` | TODO 注释 | 🟢 P3 | 2h |

---

## 二、详细开发计划

### 🔴 第一阶段：账号认证（P0 - 2周）

#### Week 1: SMTP 邮件服务

**任务 1.1: 接入 SMTP 服务商**
- [ ] 调研：SendGrid / AWS SES / Resend / Mailgun 对比
- [ ] 选择：建议 Resend（国内可访问、免费额度高）
- [ ] 实现 `backend/core/email.go` 模块：
  ```go
  type EmailClient interface {
      SendOTP(to, code string) error
      SendWelcome(to string) error
  }
  ```
- [ ] 环境变量配置：`SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`
- [ ] 替换 `auth.go:103` 的 `TODO: 实际调用 SMTP`

**验收标准：**
- 真实邮箱能收到 OTP 验证码
- 验证码 5 分钟有效期正常
- 错误重试机制（失败 3 次后提示用户）

#### Week 1-2: Google OAuth 2.0

**任务 1.2: 接入 Google Identity API**
- [ ] 注册 Google Cloud OAuth 2.0 应用
- [ ] 获取 `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`
- [ ] 实现 `backend/core/google_oauth.go`：
  ```go
  func VerifyGoogleIDToken(idToken string) (*GoogleUserInfo, error)
  // 调用 https://oauth2.googleapis.com/tokeninfo?id_token=xxx
  // 验证 aud 匹配 client_id
  // 提取 email, name, picture
  ```
- [ ] 替换 `auth.go:128-135` 的模拟逻辑

**验收标准：**
- 真实 Google 登录能获取正确邮箱
- 验证失败返回 401 Unauthorized
- 新用户自动创建 peer 记录

---

### 🔴 第二阶段：安全防线（P1 - 2周）

#### Week 3: Tribunal 暗水印仲裁（实盘对接）

**任务 2.1: LLM-as-a-Judge 实盘接入**
- [ ] 购买/配置可信裁判节点 API Key（OpenAI/Claude）
- [ ] 实现 `backend/core/arbiter.go`：
  ```go
  type ArbiterClient struct {
      apiKey  string
      baseURL string
  }

  func (a *ArbiterClient) Judge(ctx context.Context, condition, content string) (passed bool, err error)
  // 调用 GPT-4o / Claude-3.5-Sonnet
  // Prompt: 你是一个公正的裁判，分析文本是否满足条件，返回 {"passed": true/false}
  // Temperature = 0，保证确定性
  ```
- [ ] 替换 `tribunal.go:116-133` 的模拟返回 `return true, nil`
- [ ] 实现暗水印注入概率控制（生产环境 5% → 10%）

**任务 2.2: 自动化惩罚流程**
- [ ] Arbiter 判定作弊 → 自动触发 `PunishNode()`
- [ ] 记录证据到 `karma:penalty_history`（已部分实现）
- [ ] 黑名单同步到全网（Redis pub/sub）

**验收标准：**
- 探针能正确识别作弊节点（测试环境故意返回错误答案）
- 惩罚流程自动化，无需人工介入
- 误判率 < 1%（通过 Temperature=0 + 明确 Prompt 控制）

#### Week 4: 熔断器与灾备

**任务 2.3: 节点熔断机制**
- [ ] 实现 `backend/core/circuit_breaker.go`：
  ```go
  type CircuitBreaker struct {
      failures   map[string]int      // 节点连续失败计数
      lastFail   map[string]time.Time // 上次失败时间
      threshold  int                 // 熔断阈值（如 3 次）
      timeout    time.Duration       // 熔断窗口（如 30s）
  }

  func (cb *CircuitBreaker) Call(nodeID string, fn func() error) error
  func (cb *CircuitBreaker) IsOpen(nodeID string) bool
  ```
- [ ] 在 `handleChatCompletions` 中集成：节点调用前检查熔断状态
- [ ] 500ms 内快速失败切换（ goroutine + context.WithTimeout ）

**验收标准：**
- 节点连续失败 3 次后自动熔断
- 熔断期间请求自动路由到健康节点
- 30s 后自动恢复半开状态（允许 1 次试探请求）

---

### 🟡 第三阶段：生产可观测（P2 - 1周）

#### Week 5: 监控与日志

**任务 3.1: Prometheus 指标端点**
- [ ] 引入 `github.com/prometheus/client_golang`
- [ ] 替换 `main.go:1041-1053` 的简易 JSON 格式
- [ ] 定义关键指标：
  ```
  tokennet_active_nodes_gauge
  tokennet_karma_reservoir_gauge
  tokennet_requests_total_counter{status="200|429|500"}
  tokennet_request_duration_histogram
  tokennet_p2p_swaps_total_counter
  tokennet_tribunal_punishments_total_counter
  ```

**任务 3.2: 结构化日志**
- [ ] 引入 `github.com/rs/zerolog`
- [ ] 统一日志格式：`{"level":"info","time":"2024-05...","msg":"...","peer_id":"...","karma_delta":100}`
- [ ] 日志分级：Debug/Info/Error，生产环境默认 Info

**任务 3.3: Usage 估算兜底**
- [ ] 实现 `backend/core/token_estimator.go`：
  ```go
  func EstimateTokensFromChunks(chunks []string, modelTier string) Usage
  // 基于 tiktoken 或字符数估算
  // Input: 所有 chunk 拼接后的文本
  // Output: 估算的 prompt_tokens / completion_tokens
  ```
- [ ] 替换 `usage_interceptor.go:135` 的 `TODO`

**验收标准：**
- `/metrics` 返回 Prometheus 标准格式
- Grafana 能直接抓取和展示
- Usage 估算误差 < 10%

---

### 🟢 第四阶段：可选增强（P3 - 1周）

#### Week 6: B2C 企业网关 + 杂项

**任务 4.1: B2C Gateway 实盘**
- [ ] 解注释 `b2c_gateway.go:44-53` 的转发逻辑
- [ ] 实现企业级 SLA 超时（30s）
- [ ] Webhook 对账异步回调

**任务 4.2: Supervisor HTTP 健康检查**
- [ ] 实现 `desktop/src-tauri/src/components/supervisor.rs:323` 的 HTTP 探测
- [ ] 对 llama.cpp 等组件做 `/health` 端点探测

**任务 4.3: AES-GCM 沙盒（Phase 3 核心）**
- [ ] 激活 `backend/core/crypto.go` 的 `Encrypt/Decrypt`
- [ ] 做种开关打开时，流量自动走加密通道
- [ ] 内存密钥用完即焚（zeroize）

---

## 三、环境变量清单

```bash
# SMTP 配置
SMTP_HOST=smtp.resend.com
SMTP_PORT=587
SMTP_USER=resend
SMTP_PASS=re_xxxxxxxx

# Google OAuth
GOOGLE_CLIENT_ID=xxx.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=xxx

# Tribunal Arbiter
ARBITER_PROVIDER=openai  # or anthropic
ARBITER_API_KEY=sk-xxx
ARBITER_MODEL=gpt-4o      # or claude-3-5-sonnet-20241022

# Prometheus（可选）
METRICS_PORT=9090

# Circuit Breaker
CB_FAILURE_THRESHOLD=3
CB_TIMEOUT_SECONDS=30
```

---

## 四、里程碑验收

| 里程碑 | 交付物 | 验收标准 |
|--------|--------|----------|
| **M1** (Week 2) | 认证系统完善 | 能真实注册/登录（邮箱+Google），能收到 OTP |
| **M2** (Week 4) | 安全防线实盘 | Tribunal 自动判作弊，熔断器自动切换节点 |
| **M3** (Week 5) | 可观测性上线 | Grafana 大盘能看，日志结构化 |
| **M4** (Week 6) | 生产就绪 | 沙盒加密激活，B2C 网关可用 |

---

## 五、风险与备选方案

| 风险 | 影响 | 备选方案 |
|------|------|----------|
| Resend 国内访问不稳定 | OTP 邮件延迟 | 备用 AWS SES 或自建 SMTP |
| Google OAuth 国内受限 | 用户无法登录 | 优先推邮箱登录，Google 作为备选 |
| Arbiter API 成本高 | Tribunal 运行费用 | 先用 GPT-3.5 降低成本，或自建裁判模型 |
| AES-GCM 性能开销 | 做种延迟增加 | 改为 TLS 1.3 端到端，降低复杂度 |

---

**计划制定时间**: 2025-05-18
**预计总工时**: 6 周（24 个工作日）
