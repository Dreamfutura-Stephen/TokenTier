# TokenNet 全景开发计划 (Development Roadmap)

基于 P2P 互助网络定位，为保证「隐私安全、Karma 公平、极致交互」三大核心特性逐步落地，
开发周期划分为以下 **五个核心阶段**。

---

## Phase 1: 核心基建与网关双模态 (当前阶段)
**目标**：完成桌面端双模态 UI、P2P Schema 对齐、核心中间件骨架。

*   **1.1 桌面端双模态重构**
    *   **私有网关模式 (Gateway)**：类 ccswitch 的 API 渠道配置、令牌管理、路由规则。
    *   **互助做种模式 (Seeding)**：Karma 面板、做种开关、模型额度挂载、沙盒状态指示。
    *   自用模式零沙盒直连，做种模式启用 AES-GCM 加密 + 数据保护水印。
*   **1.2 数据库重构 (P2P Karma Schema)**
    *   `peers` 表替换旧 `users` 表（邮箱/Google OAuth、Karma 余额、Sharing Ratio）。
    *   新增 `swaps`（互助交换记录）、`karma_ledger`（Karma 流水审计）、`model_tiers`（模型等级折算）。
*   **1.3 账号体系**
    *   仅支持 Google OAuth 2.0 + 邮箱验证码登录。

---

## Phase 2: P2P 互助核心流程 (Core P2P Loop)
**目标**：跑通完整的 做种→撮合→调用→结算 闭环。

*   **2.1 节点注册与心跳**
    *   Peer 节点上线注册（支持模型列表 + Tier 声明）。
    *   30s 间隔探活，60s 无响应自动标记 OFFLINE。
*   **2.2 SSE 流式代理与 Usage 零信任截取**
    *   完整 SSE 流式透传：Leecher → 中央路由 → Seeder → 上游大模型 → 逐 chunk 回传。
    *   强制注入 `stream_options: {"include_usage": true}`，截取最终 `usage` 字段。
*   **2.3 Karma 结算引擎落地**
    *   基于模型 Tier 汇率矩阵的双向 Karma 即时结算。
    *   **反套利规则**：Tier-F 做种仅可换取 Tier-F，高→低按比例放大，低→高按比例缩小。
*   **2.4 Sharing Ratio 限速**
    *   Ratio < 0.5 → 降速 50%，Ratio < 0.2 → 暂停吸血权限。
    *   新用户赠送 10,000 初始 Karma（新手保护期 7 天）。

---

## Phase 3: 安全防线与沙盒环境 (Security & Sandbox)
**目标**：做种模式下的数据全链路保护。

*   **3.1 做种沙盒激活**
    *   做种开关打开时，桌面端启用 AES-GCM 端到端加密阵列。
    *   所有进出流量经沙盒环境处理，内存用完即焚。
*   **3.2 探针防作弊（重设计）**
    *   改为独立的定期探活请求（不污染买家原始请求）。
    *   Temperature=0 确定性输出比对 + 模型指纹验证。
*   **3.3 做种者保护**
    *   Header 洗胃：网关抹除所有请求方指纹。
    *   拟人节流器：桌面端 QPS 上限可配，防做种者账号被封。
    *   前置内容审核：中央路由过滤违禁内容。

---

## Phase 4: 治理与可观测 (Governance & Observability)
**目标**：灾备、监控、社区治理。

*   **4.1 灾备与熔断**
    *   做种节点掉线 500ms 内热切至备选节点。
    *   429 自适应退避：嗅探上游 `ratelimit` 头，自动降权休眠。
*   **4.2 可观测性**
    *   结构化日志（zerolog/zap）。
    *   Prometheus `/metrics` + Grafana 大盘。
    *   `/healthz` 端点。
*   **4.3 争议仲裁**
    *   基于探针证据的自动裁决。
    *   信誉分惩罚引擎。

---

## Phase 5: 打磨与发布 (Polish & Launch)
**目标**：生产就绪。

*   **5.1 测试与 CI/CD**
    *   单元测试覆盖核心模块。
    *   GitHub Actions 自动构建 + 数字签名打包。
*   **5.2 官网对齐**
    *   官网数据大盘改为展示 Karma 网络指标。
*   **5.3 创世网络冷启动**
    *   白名单邀请内测，验证全链路闭环。
