# TokenTier v1.3.1

2026 年 12 月 20 日

本次更新把渠道授权集中到设置中，新增 New API 和 One API 额度查询，并保留智能体退出前读取到的订阅额度。

## 在设置中管理授权

- 点击右上角齿轮，进入「设置 → 数据源管理」。左侧主菜单不再单列授权页，原有授权快捷入口会直接打开对应设置。
- 首次启动仍可选择授权或跳过。已保存的授权选择会继续生效。

## 查询中转站余额

- 在「供应商列表 → API 额度与费率」点击「查询中转站额度」，输入站点地址和 API 密钥。可自动识别 New API 和 One API，也可手动选择。密钥仅用于本次查询，不会保存。
- 区分令牌额度与账户余额。One API 的余额按站点账单接口估算，实际金额以站点为准。查询只更新额度，不导入调用记录，避免与 Magpie、CC Switch 重复扣减。

## 智能体退出后仍可查看额度

- Codex、MiniMax Code 和 mmx 成功读取的订阅额度会保留到当前周期结束。智能体退出、网络暂时不可用或重启 TokenTier 后，主窗口、macOS 浮岛和 Windows 托盘会注明「上次读取」和原始时间。
- 到达重置时间后等待新读数，关闭额度授权会清除订阅快照。
- 「数据洞察 → 额度分析」用虚线连接采样中断或周期变化前后的读数。虚线只用于展示，预测仍基于实际采样。

从 v1.3.0 之前的版本升级，若曾使用内置网关，请先[迁移智能体连接](https://github.com/Dreamfutura-Stephen/TokenTier/blob/v1.3.1/docs/features.md#从旧版网关迁移)。

[功能说明](https://github.com/Dreamfutura-Stephen/TokenTier/blob/v1.3.1/docs/features.md) · [与 v1.3.0 比较](https://github.com/Dreamfutura-Stephen/TokenTier/compare/v1.3.0...v1.3.1)
