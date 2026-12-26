# TokenTier v1.6.1

## 中文

本次更新修复了使用 Claude Code 生成 AI 报告时可能出现的认证失败、长时间等待和历史用量漏采问题。

- **按需使用自定义服务**。在「数据洞察 → AI 报告」选择 Claude Code。需要使用已有服务配置时，勾选「使用 Claude 用户配置」，预览汇总数据后再生成。默认仍使用隔离模式。
- **更快发现失效地址**。发送报告前，先向自定义服务发起不带密钥和报告内容的模型接口检查。遇到网页或重定向时停止生成，并限制 CLI 重试次数。
- **保留原有历史统计**。可用 `TOKENTIER_REPORT_CLAUDE_CONFIG_DIR` 为报告指定包含 `settings.json` 的本机绝对目录。采集目录保持不变。指定目录无效时不会切换到其他配置。

请仅使用可信服务。生成报告可能向服务商发送预览中的汇总数据并消耗额度。macOS 已通过 Claude Code CLI 和兼容中转服务验证报告生成、统计依据跳转与历史恢复，未验证 Claude 原生模型。

### 下载与安装

- [macOS 通用安装包](https://github.com/Dreamfutura-Stephen/TokenTier/releases/download/v1.6.1/TokenTier-1.6.1-macOS-Universal.dmg) · 支持 macOS 13 及以上的 Apple 芯片和 Intel 设备。已通过 Developer ID 签名和 Apple 公证。打开镜像，将 TokenTier 拖入「应用程序」。
- [Windows x64 安装包](https://github.com/Dreamfutura-Stephen/TokenTier/releases/download/v1.6.1/TokenTier-1.6.1-Windows-x64-Setup.exe) · 尚未签名，Windows 可能提示发布者未知。请在运行前核对来源与校验值。
- [SHA-256 校验值](https://github.com/Dreamfutura-Stephen/TokenTier/releases/download/v1.6.1/SHA256SUMS.txt) · [完整变更](https://github.com/Dreamfutura-Stephen/TokenTier/compare/v1.6.0...v1.6.1)

## English

This update addresses authentication failures, long waits and missing usage history when generating AI reports with Claude Code.

- **Opt in to custom services.** In Insights → AI Reports, select Claude Code and enable user settings if you need your configured provider. Preview the aggregates before running the report. Isolation remains the default.
- **Detect stale endpoints earlier.** TokenTier checks the custom models endpoint without a key or report data. HTML pages and redirects stop generation. CLI retries are limited.
- **Keep usage history intact.** Set `TOKENTIER_REPORT_CLAUDE_CONFIG_DIR` to an absolute local directory containing `settings.json` for reports only. Collection keeps its original directory. An invalid override stops generation without falling back to another profile.

Use trusted providers only. Generation can send the previewed aggregates to the provider and consume quota. On macOS we verified generation, evidence links and history restoration through Claude Code CLI with a compatible relay. Native Claude models were not tested.

### Downloads

- [macOS universal installer](https://github.com/Dreamfutura-Stephen/TokenTier/releases/download/v1.6.1/TokenTier-1.6.1-macOS-Universal.dmg) · macOS 13 or later on Apple silicon and Intel. Signed with Developer ID and notarized by Apple. Open the DMG and drag TokenTier to Applications.
- [Windows x64 installer](https://github.com/Dreamfutura-Stephen/TokenTier/releases/download/v1.6.1/TokenTier-1.6.1-Windows-x64-Setup.exe) · Unsigned. Windows may show an unknown publisher warning. Verify the source and checksum before running setup.
- [SHA-256 checksums](https://github.com/Dreamfutura-Stephen/TokenTier/releases/download/v1.6.1/SHA256SUMS.txt) · [Full changelog](https://github.com/Dreamfutura-Stephen/TokenTier/compare/v1.6.0...v1.6.1)
