# TokenTier v1.6.0

## 中文

现在可以在「数据洞察」追溯用量变化、核对中转站消耗，并用本机已安装的智能体生成报告。

### 更新内容

- **用量对比** · 查看哪些项目、会话和模型带来了变化，从汇总进入日志，再返回原有筛选。成本分析区分实际扣费与估算。
- **AI 报告** · 预览汇总数据后，可调用 Codex CLI 或 Claude Code，在页内查看结果和统计依据。也可手动交接材料。
- **Grok Build** · 从本机守护进程日志增量统计 Token 和缓存读取，排除旧版从会话文本误采的样例及重复记录。部分时间按相邻日志估算，无法据此推算订阅剩余额度。
- **中转站** · 在「套餐与额度」更新 New API 额度后，到「额度分析」分别查看账户余额、账户积分与密钥积分。图表显示查询时间到秒，选定范围内按首末读数计算消耗。

### 下载与安装

- [macOS 通用安装包](https://github.com/Dreamfutura-Stephen/TokenTier/releases/download/v1.6.0/TokenTier-1.6.0-macOS-Universal.dmg) · 支持 macOS 13 及以上的 Apple 芯片和 Intel 设备。已通过 Developer ID 签名和 Apple 公证。打开镜像，将 TokenTier 拖入「应用程序」。
- [Windows x64 安装包](https://github.com/Dreamfutura-Stephen/TokenTier/releases/download/v1.6.0/TokenTier-1.6.0-Windows-x64-Setup.exe) · 尚未签名，Windows 可能提示发布者未知。请在运行前核对来源与校验值。
- [SHA-256 校验值](https://github.com/Dreamfutura-Stephen/TokenTier/releases/download/v1.6.0/SHA256SUMS.txt) · [完整变更](https://github.com/Dreamfutura-Stephen/TokenTier/compare/v1.5.3...v1.6.0)

### 升级须知与已知限制

使用本机 CLI 需要完成对应服务的登录，报告材料可能发往所选服务并消耗额度。Claude Code 的实机报告生成仍待完整验证。中转站需用同一密钥手动更新，至少两次有效读数且累计计数未回退才显示差值。账户与密钥积分不能相加。

## English

Trace usage changes, check relay consumption and generate reports with an installed agent from Insights.

### What's new

- **Usage comparisons** · See which projects, sessions and models drove changes. Drill into logs and return with filters intact. Cost analysis separates actual charges from estimates.
- **AI reports** · Preview the aggregates, run Codex CLI or Claude Code and review the report alongside its supporting metrics. Manual handoff remains available.
- **Grok Build** · Import token and cache counters incrementally from local daemon logs. Exclude examples and duplicate records from older conversation imports. Some timestamps are approximate. These logs do not establish remaining subscription quota.
- **Relay history** · Update New API quota in Plans & Quotas. In Quota Analysis, inspect the wallet, account credits and key credits separately. Timestamps include seconds and usage reflects the first and last readings in the selected period.

### Downloads

- [macOS universal installer](https://github.com/Dreamfutura-Stephen/TokenTier/releases/download/v1.6.0/TokenTier-1.6.0-macOS-Universal.dmg) · macOS 13 or later on Apple silicon and Intel. Signed with Developer ID and notarized by Apple. Open the DMG and drag TokenTier to Applications.
- [Windows x64 installer](https://github.com/Dreamfutura-Stephen/TokenTier/releases/download/v1.6.0/TokenTier-1.6.0-Windows-x64-Setup.exe) · Unsigned. Windows may show an unknown publisher warning. Verify the source and checksum before running setup.
- [SHA-256 checksums](https://github.com/Dreamfutura-Stephen/TokenTier/releases/download/v1.6.0/SHA256SUMS.txt) · [Full changelog](https://github.com/Dreamfutura-Stephen/TokenTier/compare/v1.5.3...v1.6.0)

### Upgrade notes and limitations

Sign in to the selected CLI first. Report data may be sent to its provider and consume quota. End-to-end Claude Code report generation still needs verification. Refresh relay balances manually using the same key. Usage requires two or more valid readings without a counter reset. Account and key credits overlap and should not be added together.
