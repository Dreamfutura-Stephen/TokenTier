---
title: TokenNet - 开源 P2P AI 算力互助网络
status: Phase 1 - Core Infrastructure
version: 2.0.0
author: AI Multi-Agent Team
---

# 1. 核心愿景

TokenNet 是一个**纯开源、零法币**的 P2P 算力互助网络（AI 时代的 PT 站）。

用户通过本地桌面网关将**本机运行的开源模型算力**共享给网络，换取 Karma 积分，再用 Karma 免费调用全网其他人提供的大模型算力。**明确限制任何商业 API 渠道进入共享池，不涉及任何货币交易。**

# 2. 产品双模态定位

桌面客户端同时扮演两个角色：

*   **私有网关模式 (Gateway)**：类似 ccswitch / One-API，用户配置自己的商业 API Key (OpenAI/Anthropic 等)，本地代理 `127.0.0.1:18080` 直连免沙盒，这部分算力**严禁共享**。
*   **互助做种模式 (Seeding)**：用户将**本地运行的开源模型节点**（如 local Ollama/LM Studio）挂载到共享池，所有流量进入沙盒环境，启用端到端加密与数据保护水印。

# 3. 技术规范

*   **桌面端**：Tauri (Rust) + Vanilla JS/CSS，极致性能与美感优先。
*   **服务端**：Go + Redis + PostgreSQL。
*   **代码风格**：
    *   **CSS**：BEM 命名规范。
    *   **JS**：CamelCase，逻辑与 UI 分离。
*   **性能目标**：
    *   Lighthouse 全满分。
    *   动画帧率稳定 60fps。

# 4. Karma 互助规则

*   **等价交换原则**：用户做种什么等级的模型，优先换取同等级模型。
*   **跨级折算汇率**：高价值模型 → 低价值模型（倍率放大），低价值模型 → 高价值模型（倍率缩小）。
*   **反套利硬规则**：禁止用免费模型额度换取高价值模型，系统自动拒绝。
*   **Sharing Ratio 管控**：Ratio < 0.5 限速，Ratio < 0.2 暂停吸血。

# 5. 账号体系

*   **仅支持**：Google OAuth 2.0 登录 + 邮箱验证码登录。
*   **不支持**：手机号、微信、其他第三方。

# 6. 节点层级 (Model Tiers)

| Tier | 代表模型 | Karma 倍率 |
|------|---------|-----------|
| Tier-S (旗舰) | Claude 3 Opus, GPT-4 | 15x~75x |
| Tier-A (主力) | GPT-4o, Claude 3.5 Sonnet | 5x~15x |
| Tier-B (经济) | GPT-3.5, Gemini Flash | 1x~2x |
| Tier-F (免费) | 免费模型 | 仅可换 Tier-F |
