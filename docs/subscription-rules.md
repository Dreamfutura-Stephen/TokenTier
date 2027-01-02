# Subscription limits by plan

[English](#english) · [简体中文](#简体中文)

## English

[Feature guide](features.en.md) · Provider rules checked on 2026-12-20

**Who paid for the call?** A model can run through several providers. For example, `minimax/DeepSeek-Flash` in MiniMax Code points to MiniMax. A direct DeepSeek API call has its own bill. The billing route and account at the time of the request matter, especially after switching accounts.

**Which limits apply?** The table covers documented plans. A plan rule alone cannot establish the account, an exact debit or the remaining balance. Some services share limits across devices and tools. Use the account's own reset times and bill when available.

| Plan | Included usage | What to check |
| --- | --- | --- |
| [MiniMax Code, M Plan](https://code.minimax.io/tools/deepseek-flash) | Go, Explore and Build apply only the weekly limit to M4, DeepSeek V4.1 Flash and H3 image/video. Other language models such as M3.1 Flash use both 5-hour and weekly limits. Scale is weekly only. | On Build, the 5-hour reading may stay at 100% while the weekly reading falls. Off-peak discounts and purchased credits affect the debit. |
| [ChatGPT and Codex shared usage](https://help.openai.com/en/articles/20001625-understanding-chatgpt-and-codex-shared-usage-limits) | [Go has a monthly allowance](https://help.openai.com/en/articles/20001498-how-resets-work-in-codex). Plus and Business Standard have 5-hour and weekly limits. Pro 100, 200, 500 and Business Premium have a weekly limit. | Follow any additional model or feature limits shown on the account. API billing and additional credits are separate. |
| [Claude Code](https://support.claude.com/en/articles/11145838-use-claude-code-with-your-pro-max-or-ultra-plan) | Pro and Max share 5-hour and weekly limits with Claude. Ultra has a weekly limit. Verified Ultra accounts have no 5-hour limit. | Max and Ultra also have a separate weekly limit for Fable. Check verification status and any usage credits. |
| [Kimi Code](https://www.kimi.com/code/docs/en/kimi-code/membership.html) | Both current and legacy plans use a rolling 5-hour window and shared monthly quota. The weekly limit was removed. | Kimi Code is available from Plus or legacy Andante. Extra usage has its own balance. |
| [GLM Coding Plan](https://zcode.z.ai/en/docs/configuration) | Current credit-based plans have 5-hour and weekly limits. | Check the edition on [BigModel](https://docs.bigmodel.cn/cn/coding-plan/notice/usage-revision) or [Z.ai](https://docs.z.ai/devpack/notice/usage-revision). Older plans can use different units. |
| Alibaba Cloud Model Studio | [Coding Plan](https://www.alibabacloud.com/help/en/model-studio/coding-plan) counts requests over a rolling 5 hours, a week and a subscription month. [Token Plan Personal](https://www.alibabacloud.com/help/en/model-studio/token-plan-personal-overview) uses monthly credits. | Check which plan served the request, including when using Qwen, Kimi, GLM or MiniMax. One prompt can trigger several requests. |
| [Gemini Code Assist Standard and Enterprise](https://docs.cloud.google.com/gemini/docs/quotas) | Agent mode and Gemini CLI share daily model requests across model families. | Google [ended consumer access](https://developers.google.com/gemini-code-assist/docs/deprecations/code-assist-individuals?hl=en) through this sign-in path on June 18, 2026. An API key has its own billing context. |

### How to read the chart

Hover over a bar to see the model, plan and applicable limits. Open a call in Logs for details. For manually linked subscriptions, use the plan field’s suggestions (for example, `Kimi Code Plus` or `GLM Coding Plan Pro`). Custom names remain available. A label like `ChatGPT Pro 200` keeps the tier in the title. Older labels without a confirmed price stay as `ChatGPT Pro`.

MiniMax Code records with a known route and a matching account observation use that account. Without a matching observation, TokenTier can show **inferred** for a known model on a single current M Plan when the call falls within all applicable live windows and each has remaining quota. Inferred groups are separate from confirmed calls and do not allocate account percentages or add charges. Older calls without evidence stay unassigned. An explicit billing link takes precedence.

These are provider rules for interpreting usage. Automatic balance checks depend on the available data source. Never add percentages from different windows or convert a share of local tokens directly into credits spent.

## 简体中文

[功能说明](features.md) · 官方规则核对日期为 2026 年 12 月 20 日

**先确认调用走了哪个账号。** 同一个模型可能走不同渠道。MiniMax Code 中的 `minimax/DeepSeek-Flash` 走 MiniMax，直连 DeepSeek API 则单独计费。切换过账号时，需要核对调用发生时的账号和渠道。

**再看适用的额度周期。** 下表说明各套餐的官方规则。仅凭规则无法确定实际扣费账号、单次扣额或余额。多个设备和工具可能共用额度，重置时间和实付金额以账号页面及账单为准。

| 套餐 | 适用额度 | 核对要点 |
| --- | --- | --- |
| [MiniMax Code 的 M Plan](https://agent.minimax.cn/?open_pricing=1) | Go、Explore、Build 的 M4、DeepSeek V4.1 Flash、H3 图片和视频只用周额度。M3.1 Flash 等其他语言模型同时使用 5 小时和周额度。Scale 只有周额度。 | Build 的 5 小时额度保持 100% 时，周额度仍可能下降。实际消耗受错峰折扣和额外购买的积分影响。 |
| [ChatGPT 与 Codex 共享用量](https://help.openai.com/en/articles/20001625-understanding-chatgpt-and-codex-shared-usage-limits) | [Go 按月重置](https://help.openai.com/en/articles/20001498-how-resets-work-in-codex)。Plus、Business Standard 适用 5 小时和周额度。Pro 100、200、500 和 Business Premium 适用周额度。 | 另有模型或功能限制时查看账号提示。API 费用和额外积分单独核对。 |
| [Claude Code](https://support.claude.com/en/articles/11145838-use-claude-code-with-your-pro-max-or-ultra-plan) | Pro、Max 与 Claude 共用 5 小时和周额度。Ultra 有周额度，已验证的 Ultra 账号免除 5 小时限制。 | Max、Ultra 的 Fable 还有独立周限额。需核对验证状态和额外积分。 |
| [Kimi Code](https://www.kimi.com/code/docs/en/kimi-code/membership.html) | 新旧套餐均采用滚动 5 小时窗口及共享月度额度，周限额已取消。 | 从 Plus 或旧版 Andante 起支持 Kimi Code。额外用量余额单独计算。 |
| [GLM Coding Plan](https://zcode.z.ai/en/docs/configuration) | 新版积分套餐适用 5 小时和周额度。 | 核对[国内站](https://docs.bigmodel.cn/cn/coding-plan/notice/usage-revision)和[国际站](https://docs.z.ai/devpack/notice/usage-revision)的版本。旧版计量单位可能不同，国内站还有[加油包](https://docs.bigmodel.cn/cn/terms/credits-pack)。 |
| 阿里云百炼 | [Coding Plan](https://help.aliyun.com/zh/model-studio/coding-plan) 按请求计量，有滚动 5 小时、每周、订阅月三个限额。[Token Plan](https://help.aliyun.com/zh/model-studio/token-plan-usage-quota) 按订阅月计积分。 | 调用千问、Kimi、GLM 或 MiniMax 时都要看实际接入的套餐。一次提问可能产生多次请求。 |
| [Gemini Code Assist Standard 和 Enterprise](https://docs.cloud.google.com/gemini/docs/quotas) | 智能体模式和 Gemini CLI 跨模型共用每日模型请求数。 | Google 已于 2026 年 6 月 18 日[停止该登录方式的个人版访问](https://developers.google.com/gemini-code-assist/docs/deprecations/code-assist-individuals?hl=zh-cn)。使用 API 密钥时单独核对计费。 |

### 如何看图

鼠标移到柱状图上可以查看每个模型的套餐和适用周期。在「日志」中打开单次调用可查看详情。手动关联订阅时，可从套餐名称的候选列表中选择 `Kimi Code Plus`、`GLM Coding Plan Pro` 等，也可自定义。金额档位与套餐名合并显示，如 `ChatGPT Pro 200`。旧记录缺少档位依据时保留 `ChatGPT Pro`。

MiniMax Code 调用有明确渠道、且能匹配当时的账号观测记录时，归入该账号。缺少当时的观测记录时，只有一个有效 M Plan、模型已识别、调用处于适用的所有当前额度周期内且各周期仍有余量，才会标为**推定**。推定记录单独分组，不分摊账号额度百分比，也不增加实付费用。缺少证据的历史调用仍待归属。明确绑定的计费账号优先。

这些规则用于解读用量。能否自动查询余额取决于可用的数据源。不同周期的百分比不能相加，本地 Token 占比也不能直接换算为已扣积分。
