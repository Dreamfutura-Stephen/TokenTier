# TokenTier v1.5.0

## 中文

这次更新帮助你核对一次调用使用了哪份套餐、消耗了哪些额度，以及最近七天用了多少积分。

### 更新内容

- **追踪套餐归属。** 在用量图表和日志中查看模型对应的计费来源与限额周期。MiniMax Code 会结合套餐、模型和账号记录判断适用周额度还是同时适用五小时额度。推断结果会单独标记，证据不足的调用保留为待归属。[查看套餐规则](https://github.com/Dreamfutura-Stephen/TokenTier/blob/v1.5.0/docs/subscription-rules.md#简体中文)
- **查看近七天的积分消耗。** 桌面端、macOS 浮岛和 Windows 托盘在有消耗记录时展示积分用量。只有同一渠道出现多个账号时才显示脱敏前缀或编号。已确认的套餐档位直接显示在标题里。
- **从「接入概览」核对调用。** 查看本机识别到的智能体及其用量来源。浮岛和托盘的额度卡只显示正在调用的智能体，历史统计保留在用量页。
- **集中管理套餐与 API 余额。** 在「套餐与额度」选择官方 API 或第三方中转站，查询支持的余额，或手动记录额度、单价和倍率。新增 Kimi 国内站和国际站的余额查询。
- **选择通知方式。** 首次启动可分别选择应用内通知、浮岛或托盘通知和系统通知。浮岛和托盘通知默认开启。系统权限被拒绝时，其他渠道仍可用。TokenTier 不再发送 Codex 任务完成、失败或中断提醒。

### 下载与安装

- [macOS 通用安装包](https://github.com/Dreamfutura-Stephen/TokenTier/releases/download/v1.5.0/TokenTier-1.5.0-macOS-Universal.dmg) · 支持 macOS 13 及以上的 Apple 芯片和 Intel 设备。已通过 Developer ID 签名和 Apple 公证。打开镜像，将 TokenTier 拖入「应用程序」。
- [Windows x64 安装包](https://github.com/Dreamfutura-Stephen/TokenTier/releases/download/v1.5.0/TokenTier-1.5.0-Windows-x64-Setup.exe) · 尚未签名，Windows 可能提示发布者未知。请在运行前核对来源与校验值。
- [SHA-256 校验值](https://github.com/Dreamfutura-Stephen/TokenTier/releases/download/v1.5.0/SHA256SUMS.txt) · [完整变更](https://github.com/Dreamfutura-Stephen/TokenTier/compare/v1.4.0...v1.5.0)

### 升级须知与已知限制

原有弹窗开关的选择会沿用到应用内和系统通知，可在「设置 → 通知」分别调整。积分依据可用读数展示。由余额下降估算的消耗可能包含过期积分，实际扣费以供应商账单为准。

## English

See which plan covered a request, which limits applied and how many credits you used over the past seven days.

### What's new

- **Trace requests to plans.** Usage charts and logs show the billing source and applicable limits. For MiniMax Code, the plan, model and account records help distinguish weekly usage from usage that also counts against a five-hour limit. Inferred matches are labeled and calls without enough evidence stay unassigned. [Read the plan rules](https://github.com/Dreamfutura-Stephen/TokenTier/blob/v1.5.0/docs/subscription-rules.md#english)
- **Review seven days of credits.** The desktop app, macOS island and Windows tray show credit usage when spending is recorded. Masked names or numbers appear only for providers with multiple accounts. Confirmed tiers appear in plan titles.
- **Check agent activity in Connections.** Inspect detected local agents and their usage sources. Quota cards in the island and tray show only agents making calls. Past activity remains available under Usage.
- **Manage subscriptions and API balances in Plans & limits.** Choose a direct API or relay, check supported balances, or enter quotas, rates and multipliers manually. You can now check balances for Kimi in China and on its international platform.
- **Choose how to receive alerts.** First-run setup separates in-app, island or tray, and system notifications. Island and tray alerts default to on. Declining system permission leaves the other channels available. TokenTier no longer sends alerts when Codex tasks finish, fail or stop.

### Download and install

- [macOS universal installer](https://github.com/Dreamfutura-Stephen/TokenTier/releases/download/v1.5.0/TokenTier-1.5.0-macOS-Universal.dmg) · macOS 13 or later on Apple silicon and Intel. Signed with Developer ID and notarized by Apple. Open the DMG and drag TokenTier to Applications.
- [Windows x64 installer](https://github.com/Dreamfutura-Stephen/TokenTier/releases/download/v1.5.0/TokenTier-1.5.0-Windows-x64-Setup.exe) · Unsigned. Windows may show an unknown publisher warning. Verify the source and checksum before running setup.
- [SHA-256 checksums](https://github.com/Dreamfutura-Stephen/TokenTier/releases/download/v1.5.0/SHA256SUMS.txt) · [Full changelog](https://github.com/Dreamfutura-Stephen/TokenTier/compare/v1.4.0...v1.5.0)

### Upgrade notes and known limitations

Your previous pop-up preference carries over to both in-app and system notifications. Adjust them separately in Settings → Notifications. Credit reports depend on available readings. Estimates based on balance drops can include expired credits. Check the provider’s bill for exact charges.
