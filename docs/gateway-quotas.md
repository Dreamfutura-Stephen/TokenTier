# 第三方平台额度查询

[返回功能说明](features.md#套餐与额度)

## 查询一次余额

1. 打开「设置 → 数据源管理」，开启「订阅额度与 API 余额」及对应平台的查询权限。
2. 进入「套餐与额度 → API 充值 → 添加 API 供应商 → 第三方中转站」选择平台。手动填写无需密钥或授权。使用密钥查询时，填写便于分辨的名称，例如「开发团队」。
3. 自建站点可填写 API 根地址或以 `/v1` 结尾的地址，保留反向代理的路径前缀。支持 HTTPS，本机回环地址也可用 HTTP。OpenRouter 和 Vercel 可直接选择平台，自动填入官方地址。
4. 确认地址和额度范围，输入当前调用使用的密钥，点击「授权并查询」。无需输入管理密钥。自动识别失败可手选平台。

自动识别只访问公开信息，不携带密钥。切换站点或平台会清空已输入的密钥。查询不会跟随重定向，也不会把密钥写入账单配置。每次刷新需重新输入。页面显示上次成功读取的时间，失败时保留旧读数。

## 查看中转站趋势

在「套餐与额度」选择已有中转站，点击「更新额度」，使用同一密钥查询。进入「数据洞察 → 额度分析」，点击中转站名称查看趋势。New API 同时返回账户余额和累计积分时，可切换「查看积分趋势」与「查看余额趋势」。刷新订阅额度不会重新查询中转站。

图表按实际查询时间记录，精确到秒。选定日期内的累计积分从 100 增至 160，再次查询仍为 160，整个区间消耗为 60。只选最后两次时显示 0。只有一次读数或累计值回退时不显示差值。更换密钥会开启新的统计序列。账户可能包含多个密钥的用量，账户与密钥的消耗不能相加。

## 如何理解结果

| 平台及接口依据 | 读数范围 | 注意事项 |
| --- | --- | --- |
| [New API](https://github.com/QuantumNous/new-api/blob/main/controller/token.go) | 当前令牌额度，另列可获取的账户余额 | 令牌不限额时仍可能受账户限制。无法确认货币换算时保留积分单位。 |
| [One API](https://github.com/songquanpeng/one-api/blob/main/controller/billing.go) | 站点账单 | 根据订阅上限和累计使用量估算，实际统计范围取决于站点设置。 |
| [One Hub](https://github.com/MartialBE/one-hub/blob/main/controller/billing.go) | 站点账单 | 无限额令牌可能返回用户账户的额度。 |
| [Done Hub](https://github.com/deanxv/done-hub/blob/main/controller/billing.go) | 站点账单 | 按站点设置返回令牌或用户额度。 |
| [Sub2API](https://github.com/Wei-Shaw/sub2api/blob/main/backend/internal/handler/gateway_handler.go) | 当前密钥、钱包或订阅 | 优先按接口返回的计费模式显示。仅返回速率限制时不推算余额。切换计费模式后单独记录趋势。 |
| [LiteLLM](https://docs.litellm.ai/docs/proxy/budget_windows) | 当前虚拟密钥的美元预算 | 多个预算周期并存时取剩余金额最小的一项。密钥预算不包含团队或用户的其他限制。 |
| [OpenRouter](https://openrouter.ai/docs/api/reference/limits) | 当前密钥的美元额度 | 直接读取当前周期剩余值。密钥不限额时仍受账户余额和组织策略约束。 |
| [Vercel AI Gateway](https://vercel.com/docs/ai-gateway/sdks-and-apis/rest-api) | 团队共享美元余额 | 不叠加 Token Pass，不按历史累计消费推算总上限。 |

## 调用与扣费

查询平台额度只更新余额，不增加请求数或 Token。逐次调用仍来自已授权的本机日志、Magpie 和 CC Switch，沿用[调用匹配和去重规则](features.md#数据源管理)。已查询的余额不会再被本机日志扣减。若要恢复按单价和倍率估算，打开对应记录的「更新额度」，选择「手动填写」并保存当前余额。

例如站点返回余额 12 美元，同一笔 1 美元调用也出现在 Magpie 和 CC Switch 中。两份日志匹配后记一次调用，站点读数仍为 12 美元。需要更新站点余额时再次发起查询。

## 需要独立接入的工具

下列接口没有接入通用密钥查询。使用它们时，仍可通过已授权的本机日志统计能匹配到的调用。

- [CLIProxyAPI](https://help.router-for.me/management/api) 的用量队列读取后会移除相应记录。直接消费可能导致已有统计工具漏记。后续适合接入独立导出或由现有消费者转存的明细。
- [Cloudflare AI Gateway](https://developers.cloudflare.com/ai-gateway/observability/analytics/) 通过 GraphQL 提供账户分析数据，需要账户 ID 和分析读取权限。可用于总量核对，不能直接作为余额或叠加到逐次请求。
- [Portkey](https://portkey.ai/docs/aigw/api-reference/admin-api/introduction) 的管理接口采用独立组织权限。后续接入需要独立的只读授权及工作区选择。
