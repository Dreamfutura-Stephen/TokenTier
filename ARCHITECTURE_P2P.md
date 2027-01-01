# TokenNet: 开源 P2P AI 算力互助网络

> 全球首个去中心化 AI 算力互助协议。做种你的闲置 API Key，白嫖全球大模型。零法币，纯开源。

## 项目定位

TokenNet 是一个 **纯开源、零法币** 的 P2P 算力互助网络（类似 AI 时代的 PT 站）。

用户通过本地桌面网关将自己闲置的 API 额度共享给网络，换取 Karma 积分，再用 Karma 免费调用网络中其他人提供的大模型算力。

**不涉及任何货币交易、不售卖任何服务、不持有任何用户资金。**

---

## 核心机制

### 做种与吸血 (Seed & Leech)
- **做种 (Seed)**：用户通过开源桌面网关挂载闲置 API Key，供全网调度。
- **赚取 Karma**：做种用户按实际贡献的 Token 算力获得 Karma 积分。
- **吸血 (Leech)**：用积累的 Karma 免费调用网络中其他人的大模型。

### Karma 信用记账

#### 零信任统计
- 绝不信任客户端上报，所有流量经过中央路由节点。
- 截取大模型返回的官方 `usage` 字段作为唯一记账依据。
- Streaming 请求强制注入 `stream_options: {"include_usage": true}`。

#### 跨模型价值折算（Karma 汇率矩阵）
以官方售价为锚定基准，1 Karma ≈ $0.000001（仅用作算数基准）：

| 模型 | Input Karma/token | Output Karma/token |
|------|:-----------------:|:------------------:|
| gpt-3.5-turbo | 0.5 | 1.5 |
| gpt-4o | 5 | 15 |
| claude-3-5-sonnet | 3 | 15 |
| claude-3-opus | 15 | 75 |

#### 分享率管控
- **Ratio = 累计做种 Karma ÷ 累计消耗 Karma**
- Ratio < 0.5 → 自动限速
- Ratio < 0.2 → 暂停吸血权限
- 新用户赠送初始 Karma（新手保护期）

---

## 安全防线

### 账号防封
- **拟人级节流器**：桌面端可配置 QPS 上限，伪装正常人类使用频率。
- **Header 洗胃**：网关抹除所有请求方指纹，仅保留请求体纯净转发。
- **前置内容审核**：中央引擎过滤违禁内容，保护做种者账号安全。

### 防作弊
- **暗水印探针 (Tribunal)**：随机向节点发送只有系统知道答案的测试题，验证节点真实性。
- **零信任记账**：只根据服务端截获的上游 `usage` 结算，客户端无法伪造。

### 防钓鱼
- **数字签名发布**：GitHub Actions 自动签名打包（Apple Developer + Windows 证书）。
- **唯一分发渠道**：仅通过 GitHub Releases 发布官方安装包。

---

## 开源策略

- **桌面端**：100% 开源（MIT 协议），代码透明，任何人可审计。
- **服务端**：由官方运营中央 Tracker 节点，防止网络分裂。后续视社区发展考虑开源。

---

## 技术栈

| 组件 | 技术 | 职责 |
|------|------|------|
| 桌面网关 | Tauri (Rust) + Vanilla JS | 本地代理、做种、路由 |
| 中央路由 | Go + Redis | 匹配寻优、Karma 结算 |
| 持久化 | PostgreSQL | Karma 账本、用户档案 |
| 防作弊 | Go (Tribunal) | 暗水印探针验证 |
| 官网 | 纯 HTML/CSS/JS | 项目介绍与数据大盘 |

---

## 云服务成本

| 规模 | 配置 | 月费 |
|------|------|------|
| 1K-3K 节点 | 单机 VPS 4H8G | $30-60 |
| 1W+ 节点 | 托管 DB + Redis + 双活 | $250-400 |
| 10W+ | Cloudflare Workers 边缘 | ~$500 |

---

## 关键文件

| 文件 | 职责 |
|------|------|
| `desktop/src-tauri/src/main.rs` | Rust 桌面网关（做种/路由） |
| `desktop/src/index.html` + `app.js` | 桌面控制台 UI |
| `server/main.go` | 中央路由网关 |
| `server/core/karma.go` | Karma 积分结算引擎 |
| `server/core/tribunal.go` | 暗水印防作弊系统 |
| [tokentier.app](https://tokentier.app) | 独立维护的下载站 |
