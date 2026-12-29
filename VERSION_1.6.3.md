# TokenTier v1.6.3

## 中文

本次更新修复 MiniMax Code 积分消耗显示。余额波动、充值和积分到期不会被算作消费。可在浮岛、「套餐与额度」和「数据洞察 → 额度分析」查看。

- **积分余额**显示 MiniMax 返回的当前余额，与 5 小时和每周套餐额度分开。
- **有效批次已用**显示尚未过期的各批积分实际消耗之和，包括真实的 0。批次到期后这个值可能下降。明细超时或与余额不一致时，只显示能核实的数据。
- **近 7 天消耗**只累计同一账号、同一组有效批次在连续查询之间确认的扣费。没有记录时显示「暂无已确认扣费」。首次读取、离线、换批或间隔超过 5 分钟的消耗无法回补。这个数值与有效批次已用不能相加。

沿用本机 MiniMax Code 登录状态和已有额度查询授权。明细查询最多等待 15 秒。此功能依赖 MiniMax 客户端接口，暂不提供逐笔交易时间。

### 下载与安装

- [macOS 通用安装包](https://github.com/Dreamfutura-Stephen/TokenTier/releases/download/v1.6.3/TokenTier-1.6.3-macOS-Universal.dmg) · 适用于 macOS 13 及以上版本的 Apple 芯片和 Intel 设备。已通过 Developer ID 签名和 Apple 公证。如旧版无法自动替换应用，请退出 TokenTier，打开镜像并将 TokenTier 拖到「应用程序」。
- [Windows x64 安装包](https://github.com/Dreamfutura-Stephen/TokenTier/releases/download/v1.6.3/TokenTier-1.6.3-Windows-x64-Setup.exe) · 尚未签名，系统可能提示发布者未知。请先核对下载来源与校验值，再运行安装程序。
- [SHA-256 校验值](https://github.com/Dreamfutura-Stephen/TokenTier/releases/download/v1.6.3/SHA256SUMS.txt) · [完整变更](https://github.com/Dreamfutura-Stephen/TokenTier/compare/v1.6.2...v1.6.3)

## English

This release fixes MiniMax Code credit reporting in the island, Plans & limits and Data Insights. Balance fluctuations, top-ups and expired credits no longer appear as spending.

- **Credit balance** shows the wallet separately from the five-hour and weekly plan limits.
- **Used from unexpired grants** sums consumption reported by MiniMax, including a confirmed zero. The total may fall when a grant expires. Missing or inconsistent details are omitted.
- **7-day spending** counts only confirmed increases between consecutive readings for the same account and grant set. An empty history shows “No confirmed charges”. Initial readings, offline periods, grant changes and gaps over five minutes cannot be backfilled. The two spending figures overlap and should not be added together.

TokenTier uses the existing MiniMax Code sign-in and quota permission. Grant details can take up to 15 seconds. This feature depends on the MiniMax client interface, which does not provide individual transaction times.

### Download and install

- [macOS Universal](https://github.com/Dreamfutura-Stephen/TokenTier/releases/download/v1.6.3/TokenTier-1.6.3-macOS-Universal.dmg) · Developer ID signed and notarized by Apple for macOS 13 or later on Apple silicon and Intel. If an older version cannot update automatically, quit TokenTier, open the disk image and drag TokenTier to Applications.
- [Windows x64](https://github.com/Dreamfutura-Stephen/TokenTier/releases/download/v1.6.3/TokenTier-1.6.3-Windows-x64-Setup.exe) · Unsigned. Windows may show an unknown publisher warning. Verify the source and checksum before running setup.
- [SHA-256 checksums](https://github.com/Dreamfutura-Stephen/TokenTier/releases/download/v1.6.3/SHA256SUMS.txt) · [Full changelog](https://github.com/Dreamfutura-Stephen/TokenTier/compare/v1.6.2...v1.6.3)
