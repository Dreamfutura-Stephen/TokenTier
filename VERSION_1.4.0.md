# TokenTier v1.4.0

## 中文

同一平台有多个订阅账号时，现在可以分别查看每个账号的剩余额度、积分消耗和正在使用它的智能体。

### 更新内容

- **按账号看额度。** 同一渠道有多个可识别账号时，浮岛和托盘默认展开分组。账号名只显示脱敏前缀，无法识别时使用编号。单账号保留原来的卡片布局。
- **核对积分消耗。** 看板、供应商列表和额度分析展示渠道提供的已用积分。New API 的密钥与账户用量分列，不相加。手动额度标明估算值。展开浮岛或托盘也能查看支持的积分读数。
- **查看当前调用。** 套餐下仅列出正在调用的智能体。用量支持按模型、套餐、智能体或任务切换。Mac 浮岛收起后，过长的套餐信息在单行内间隔滚动。
- **设置到期提醒。** 默认从套餐到期前三天开始，每天本地时间 09:00 提醒一次。可在「设置 → 通知」调整提前天数、时间和通知方式。新增浮岛和托盘通知，首次设置时可授权系统弹窗。
- **简化首次设置。** 新安装默认使用英文，升级保留已选语言。数据源授权页会预选检测到的渠道，并支持全选。改进启动检查与「设置 → 关于」中的手动更新检查。

### 下载与安装

- [macOS 通用版](https://github.com/Dreamfutura-Stephen/TokenTier/releases/download/v1.4.0/TokenTier-1.4.0-macOS-Universal.dmg) · 适用于 macOS 13 及以上的 Apple 芯片和 Intel Mac。已使用 Developer ID 签名并通过 Apple 公证。打开镜像，将 TokenTier 拖入「应用程序」。
- [Windows x64 安装包](https://github.com/Dreamfutura-Stephen/TokenTier/releases/download/v1.4.0/TokenTier-1.4.0-Windows-x64-Setup.exe) · 尚未签名，系统可能提示发布者未知。请核对下载来源和校验值后运行安装程序。
- [SHA-256 校验值](https://github.com/Dreamfutura-Stephen/TokenTier/releases/download/v1.4.0/SHA256SUMS.txt) · [完整改动](https://github.com/Dreamfutura-Stephen/TokenTier/compare/v1.3.2...v1.4.0)

### 升级须知与已知限制

旧版检查不到更新时可手动下载安装。已有中转渠道可在「供应商列表」重新查询额度。仅提供余额或剩余百分比的渠道可能没有已用积分。到期提醒需要明确的到期时间和运行中的 TokenTier，系统弹窗还需通知权限。

## English

Track remaining limits, credits spent and active agents separately for each subscription, even when several accounts share one provider.

### What's new

- **Separate accounts.** The island and tray group multiple recognized accounts by provider. Groups start expanded. Labels show a masked prefix or an account number. A single account keeps its original card.
- **Check credit usage.** The dashboard, provider list and quota insights show reported credits spent. New API key and account totals appear separately and are never added together. Manual estimates are labeled. Supported readings also appear in the expanded island and tray.
- **See active agents.** Each plan lists only agents currently using it. Switch usage views by model, plan, agent or task. Long plan summaries scroll periodically on a single line in the compact Mac island.
- **Get expiry reminders.** Daily reminders start three days before expiry at 09:00 local time by default. Adjust the lead time, hour and delivery methods in Settings → Notifications. Island and tray alerts are enabled by default, and you can allow system notifications during setup.
- **Set up faster.** New installs start in English. Upgrades keep your language. The data source picker preselects detected channels and offers Select all. Update checks at startup and in Settings → About are more reliable.

### Download and install

- [macOS Universal](https://github.com/Dreamfutura-Stephen/TokenTier/releases/download/v1.4.0/TokenTier-1.4.0-macOS-Universal.dmg) · macOS 13 or later on Apple silicon and Intel. Signed with Developer ID and notarized by Apple. Open the DMG and drag TokenTier to Applications.
- [Windows x64 installer](https://github.com/Dreamfutura-Stephen/TokenTier/releases/download/v1.4.0/TokenTier-1.4.0-Windows-x64-Setup.exe) · Unsigned. Windows may show an unknown publisher warning. Check the download source and checksum before running setup.
- [SHA-256 checksums](https://github.com/Dreamfutura-Stephen/TokenTier/releases/download/v1.4.0/SHA256SUMS.txt) · [Full changelog](https://github.com/Dreamfutura-Stephen/TokenTier/compare/v1.3.2...v1.4.0)

### Upgrade notes and known limitations

If your current version cannot find the update, download and install it manually. Refresh existing relay balances in Providers. A provider that returns only a balance or percentage may have no credit usage to display. Expiry reminders require a known expiry date and a running TokenTier app. System alerts also require notification permission.
