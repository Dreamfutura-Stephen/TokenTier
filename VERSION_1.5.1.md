# TokenTier v1.5.1

## 中文

- **修复 Codex 用量拆分和月费重复计算。** 同账号同套餐下的同一模型合并展示，不同账号分开统计。升级后从可读取的本机会话头补录账号指纹。缺少标识时仍按登录观测记录判断。
- **补齐 MiniMax 套餐对比。** 本机只有一个有效 M Plan 时，符合条件的本月历史调用用于估算同量 API 官价和价值倍数。同步会话只算一次。推定结果不改变实际扣费和额度。
- **统一成本比较单位。** 月费保留原币，人民币按可编辑的参考汇率折算为美元。汇率保存在本机，不实时更新。报价不完整时，倍数仅反映有报价的用量。

### 下载

- [macOS 通用安装包](https://github.com/Dreamfutura-Stephen/TokenTier/releases/download/v1.5.1/TokenTier-1.5.1-macOS-Universal.dmg) · 支持 macOS 13 及以上的 Apple 芯片和 Intel 设备。已通过 Developer ID 签名和 Apple 公证。打开镜像，将 TokenTier 拖入「应用程序」。
- [Windows x64 安装包](https://github.com/Dreamfutura-Stephen/TokenTier/releases/download/v1.5.1/TokenTier-1.5.1-Windows-x64-Setup.exe) · 尚未签名，Windows 可能提示发布者未知。请在运行前核对来源与校验值。
- [SHA-256 校验值](https://github.com/Dreamfutura-Stephen/TokenTier/releases/download/v1.5.1/SHA256SUMS.txt) · [完整变更](https://github.com/Dreamfutura-Stephen/TokenTier/compare/v1.5.0...v1.5.1)

## English

- **Fixed split Codex usage and duplicate fees.** Usage for the same model, account and plan appears together. Different accounts stay separate. TokenTier backfills account fingerprints from available local session headers and falls back to observed login periods when IDs are missing.
- **Restored MiniMax comparisons.** With one active M Plan, eligible calls this month contribute to estimated API equivalents and value multiples. Synced sessions count once. Estimates do not change charges or quotas.
- **Compare costs in USD.** Monthly fees retain their original currency. CNY converts to USD using an editable reference rate saved locally. It does not update live. Partial estimates count only priced usage.

### Downloads

- [macOS universal installer](https://github.com/Dreamfutura-Stephen/TokenTier/releases/download/v1.5.1/TokenTier-1.5.1-macOS-Universal.dmg) · macOS 13 or later on Apple silicon and Intel. Signed with Developer ID and notarized by Apple. Open the DMG and drag TokenTier to Applications.
- [Windows x64 installer](https://github.com/Dreamfutura-Stephen/TokenTier/releases/download/v1.5.1/TokenTier-1.5.1-Windows-x64-Setup.exe) · Unsigned. Windows may show an unknown publisher warning. Verify the source and checksum before running setup.
- [SHA-256 checksums](https://github.com/Dreamfutura-Stephen/TokenTier/releases/download/v1.5.1/SHA256SUMS.txt) · [Full changelog](https://github.com/Dreamfutura-Stephen/TokenTier/compare/v1.5.0...v1.5.1)
