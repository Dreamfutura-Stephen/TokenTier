# TokenTier v1.3.2

2026 年 12 月 20 日

现在可以分清同一模型用了哪份订阅、哪个 API 账号或哪笔订单，也可以从套餐直接查看各智能体的用量。

## 按计费来源查看用量

- 看板、数据洞察和日志的柱状图按模型和计费来源分色。同一 GPT 模型通过订阅、官方 API 和中转站调用时分别显示，悬停可查看明细。
- 在「日志」和「数据洞察」中组合筛选智能体、套餐或订单、模型。Magpie 和 CC Switch 保留为采集来源，匹配成功的调用只计一次。无法确认归属的用量单独标记。
- 在「供应商列表 → 官网 API 购买记录」为订单关联计费账号和生效日期。仅将该账号在有效期内的调用计入订单，避免同一笔用量重复分摊。

## 在浮岛和托盘查看套餐用量

- macOS 浮岛收起时可同时查看多份订阅和 API 余额，同一套餐的 5 小时与每周额度放在一起。
- macOS 浮岛和 Windows 托盘在对应套餐下展示智能体的活跃时长、调用次数和 Token 用量。各周期的额度占比按本机可归属用量估算，跨设备使用时可能与实际扣额有差异。
- 在「用量」中切换模型、套餐和智能体，保留已选的时间范围。

## 查询更多中转站的额度

在 New API、One API 基础上新增 One Hub、Done Hub、Sub2API、LiteLLM、OpenRouter 和 Vercel AI Gateway。查询只更新额度，不导入调用记录。密钥仅用于本次查询。[查看各平台的查询范围](https://github.com/Dreamfutura-Stephen/TokenTier/blob/v1.3.2/docs/gateway-quotas.md)

## 从应用内更新

安装本版后，默认在启动时检查 GitHub 最新正式版。发现新版本时，点击右上角「立即更新」下载，安装前会核对版本、文件大小和 SHA-256。可在「设置 → 关于 → 软件更新」手动检查或关闭启动检查。

从 v1.3.0 之前的版本升级，若曾使用内置网关，请先[迁移智能体连接](https://github.com/Dreamfutura-Stephen/TokenTier/blob/v1.3.2/docs/features.md#从旧版网关迁移)。

[功能说明](https://github.com/Dreamfutura-Stephen/TokenTier/blob/v1.3.2/docs/features.md) · [与 v1.3.1 比较](https://github.com/Dreamfutura-Stephen/TokenTier/compare/v1.3.1...v1.3.2)
