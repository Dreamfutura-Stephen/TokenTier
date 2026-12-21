# TokenTier v1.5.2

## 中文

- **永久保留用量与额度历史。** 设置中的“数据存储与备份”取代了旧版的 7 天日志清理开关。清除临时缓存需要确认，只清理已下载的 API 价目表和内存扫描结果，保留原始日志、账单和备份。
- **支持本地自动备份、导出与恢复。** 自动备份默认开启，应用运行时每天备份一次，保留最近 7 份日备份和 4 份更早的周备份。恢复会替换当前数据，操作前自动留存副本。备份文件未加密，请妥善保管。
- **连接概览只显示当前有效接入。** 历史调用不再产生“待确认”节点。渠道无法识别时，每条连接单独用虚线表示。
- **历史用量按智能体查看。** 展开智能体即可按套餐和渠道核对请求数及 Token 用量。未归属记录仍保留。
- **修复 macOS 主窗口关闭后无法重新打开的问题。** 点击红色关闭按钮会退出应用。通过菜单栏隐藏后，可以从程序坞重新打开。

### 下载

- [macOS 通用安装包](https://github.com/Dreamfutura-Stephen/TokenTier/releases/download/v1.5.2/TokenTier-1.5.2-macOS-Universal.dmg) · 支持 macOS 13 及以上的 Apple 芯片和 Intel 设备。已通过 Developer ID 签名和 Apple 公证。打开镜像，将 TokenTier 拖入「应用程序」。
- [Windows x64 安装包](https://github.com/Dreamfutura-Stephen/TokenTier/releases/download/v1.5.2/TokenTier-1.5.2-Windows-x64-Setup.exe) · 尚未签名，Windows 可能提示发布者未知。请在运行前核对来源与校验值。
- [SHA-256 校验值](https://github.com/Dreamfutura-Stephen/TokenTier/releases/download/v1.5.2/SHA256SUMS.txt) · [完整变更](https://github.com/Dreamfutura-Stephen/TokenTier/compare/v1.5.1...v1.5.2)

## English

- **Keep usage and quota history without a time limit.** Storage and backup settings replace the old seven-day cleanup switch. Clearing temporary caches requires confirmation and removes only downloaded API price lists and in-memory scan results. Logs, billing records and backups stay intact.
- **Back up, export and restore data locally.** Automatic backups are enabled by default and run daily while the app is open. TokenTier keeps seven daily copies and four older weekly copies. Restoring a backup replaces current data after saving a local copy. Store unencrypted backup files securely.
- **The connection map shows current connections only.** Historical calls no longer create pending nodes. Each unidentified channel gets its own dashed line.
- **Inspect usage by agent.** Expand an agent to see requests and tokens grouped by plan and channel, including unassigned usage.
- **Fixed a macOS window reopening issue.** The red close button quits the app. After hiding TokenTier from the menu bar, reopen it from the Dock.

### Downloads

- [macOS universal installer](https://github.com/Dreamfutura-Stephen/TokenTier/releases/download/v1.5.2/TokenTier-1.5.2-macOS-Universal.dmg) · macOS 13 or later on Apple silicon and Intel. Signed with Developer ID and notarized by Apple. Open the DMG and drag TokenTier to Applications.
- [Windows x64 installer](https://github.com/Dreamfutura-Stephen/TokenTier/releases/download/v1.5.2/TokenTier-1.5.2-Windows-x64-Setup.exe) · Unsigned. Windows may show an unknown publisher warning. Verify the source and checksum before running setup.
- [SHA-256 checksums](https://github.com/Dreamfutura-Stephen/TokenTier/releases/download/v1.5.2/SHA256SUMS.txt) · [Full changelog](https://github.com/Dreamfutura-Stephen/TokenTier/compare/v1.5.1...v1.5.2)
