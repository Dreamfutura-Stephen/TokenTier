# MiniMax Code 积分统计

TokenTier 在已允许额度查询、MiniMax Code 登录有效且有明确账号和余额时，复用当前地区的会话读取 MiniMax 桌面端「积分明细」。不发起登录，不刷新凭据，不使用其他地区或 mmx 的账号。

[MiniMax M Plan 说明](https://platform.minimax.io/docs/m-plan/faq)中的公开额度接口提供时段配额。这里使用的 `GET /minimax-cloud/api/v1/credit/details` 是客户端接口，可能随客户端变更。它提供发放批次，每笔请求的扣费时间、模型和项目均不可见。

- **积分余额**来自会员信息。明细不可用时仍保留这一项。
- **有效批次已用**合计有效期内各批次的 `consumed_amount`。每批已用加剩余应等于发放量，剩余总量还必须与同次查询的余额一致。最早一批到期后等待新读数。批次到期可能使这个累计值下降。
- **近 7 天消耗**只累计同一账号、地区、有效批次集合在相邻实时采样间的已用增量，按观测时间归入 24 小时分桶。首次查询、重启后首读、间隔超过 5 分钟、批次变化或计数回退均不补算。记录可能少于完整账单，两项指标不能相加。
- 最多读取 5 页，每页 20 条，明细共享 15 秒超时，整轮查询仍限 55 秒。分页不全、重复、返回异常或无法核对时隐藏本次批次值。原始批次和凭据不写入额度缓存。

回归测试见 `desktop/src-tauri/tests/mcode.test.mjs`、`island_quota/credits.rs` 和各端的积分展示测试。实机核对需在已有 MiniMax Code 登录且有有效批次时，从 `desktop/src-tauri` 执行下列只读查询。

```sh
TOKENTIER_TEST_MCODE="$HOME/.minimax-code/bin/mcode" cargo test --locked live_minimax_grants -- --ignored --nocapture
```
