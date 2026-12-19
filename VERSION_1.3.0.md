# TokenTier v1.3.0

2026 年 12 月 19 日

**升级前请注意**　本版移除了内置网关。如果曾将智能体指向 `127.0.0.1:18080`，请先[迁移到官方连接或现有代理](https://github.com/Dreamfutura-Stephen/TokenTier/blob/v1.3.0/docs/features.md#从旧版网关迁移)。TokenTier 不会自动改写智能体配置。直接使用官方客户端的用户无需更改连接。

## 自己选择用量来源

- 首次启动时可选择授权或跳过。默认预选本机智能体与会话、订阅额度与 API 余额，确认后才开始读取。之后可在「数据源管理」随时调整。
- 新增 Magpie 和 CC Switch 两个可选的只读来源。同一调用在多个来源匹配成功时只计一次，并保留可用的本机会话关联。
- 从「日志」可查看来源和未计入的记录。失败、缺少有效用量或疑似重复但无法确认的第三方记录不进入汇总。

## 按套餐查看额度，按实际调用估算余额

- 「供应商列表」集中显示套餐和 API 余额。同一套餐只占一行，5 小时和每周额度各自显示剩余比例与重置时间。
- 手填 API 余额并关联本机用量后，成功调用自动扣减。优先采用记录里的实际费用，否则按调用时的单价、倍率和充值换算比例估算。重复刷新不会重复扣减。
- 已有手填余额从升级后首次加载起算。重新填写余额或改变单位会重设起点。估算依赖已授权且仍可读取的日志，切换数据源或删除历史日志后请核对余额。浮岛和托盘单独保存的快捷记录仍需手动更新。

![供应商列表，使用演示数据](https://raw.githubusercontent.com/Dreamfutura-Stephen/TokenTier/v1.3.0/docs/images/providers.png)

## 导入官网 API 购买记录

- 点击「获取订单」，通过本机已配置的阿里云 CLI 默认账号查询百炼已支付的预付订单。需要开启额度授权并具备账单查询权限。核对账期和产品代码后，可勾选订单导入。此功能已用模拟账单测试，尚未通过真实账号验证。
- 其他供应商支持 CSV 导入或手动录入。同一供应商的相同订单号只计一次，购买金额与调用成本分开统计。

[下载与安装](https://github.com/Dreamfutura-Stephen/TokenTier/releases/tag/v1.3.0) · [功能图解](https://github.com/Dreamfutura-Stephen/TokenTier/blob/v1.3.0/docs/features.md) · [与 v1.2.2 比较](https://github.com/Dreamfutura-Stephen/TokenTier/compare/v1.2.2...v1.3.0)
