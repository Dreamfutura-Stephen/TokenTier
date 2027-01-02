# 三期订阅额度重置提醒

2027 年 1 月 2 日更新。TokenTier 桌面端的账号提醒适用于已授权、可识别当前账号的 Codex、Claude Code、MiniMax Code 和 mmx。官方公告独立覆盖六个平台的八个公开来源，其中 Codex 和 Gemini 各有两个。

## 建议与已落地范围

保留三类独立开关，复用通知中心、应用内弹窗、系统通知、浮岛或托盘及语音。已有「额度刷新」设置迁移为「常规重置提醒」。新增的临时和预告提醒默认关闭。三类提醒都与套餐到期、续费、余额充值分开。

| 用户要知道什么 | 根据什么判断 | 用户看到什么 |
| --- | --- | --- |
| 常规重置后能否继续使用 | 相邻读数跨过原定时间，余量上升，下个重置点推进一个周期 | 额度已按期重置，附窗口与前后剩余比例 |
| 原定时间前，额度有没有恢复 | 同一窗口提前回满，时间仍与原周期或新周期相符 | 额度提前恢复。无法从余量推断是补偿、手动兑换还是活动 |
| 有没有可使用的临时重置机会 | Codex 返回正数可用券，首次发现或数量增加 | 有可用的重置券，附可用数量及已知到期时间。需要用户自行使用 |
| 哪张券快过期了 | 当前 Codex 账号有可用券，最早的已知到期时间进入预告范围 | 「套餐与额度」显示可用数量和最近到期时间。开启预告后，按该到期时间提醒一次 |
| 重置还需要等多久 | 正在使用的窗口有有效的未来时间，进入用户选定的提前范围 | 额度即将重置，附本机时区下的预计月日、时分与当前余量 |

个人预告依据账号当前有效的重置时间。举例来说，周额度在周五 14 时重置，用户选择提前 15 分钟，周五 13 时 45 分起会收到一次预告。14 时后只有读数证实恢复才发常规提醒。如果周二已提前恢复且平台把时间改到下周二，旧的周五计划随最新读数失效。

## 主流套餐的差异

| 来源 | 官方规则 | 实现取舍 |
| --- | --- | --- |
| [OpenAI · Codex 重置说明](https://help.openai.com/en/articles/20001498-how-resets-work-in-codex) | Go 按月，Plus 和 Business Standard 有 5 小时及周窗口，Pro 和 Business Premium 按周。自动重置只影响部分账号或窗口。可保存的重置券需兑换，额外重置可能改变下次时间。 | 按账号及窗口跟踪。预告采用最新时间。券数量和实际回升分别判断，不自动兑换。 |
| [Gemini 应用](https://support.google.com/gemini/answer/16275805?hl=en)与 [Antigravity](https://antigravity.google/docs/plans/) | 各产品的基础额度独立，符合条件的订阅者可[购买 AI 点数](https://support.google.com/googleone/answer/17103110?hl=en)补充用量。 | 公告归在 Gemini 下，适用产品和账号以原文为准。暂不自动读取 Gemini 个人额度或确认到账。 |
| [Claude · 额度周期](https://support.claude.com/en/articles/11647753-how-do-usage-and-length-limits-work)及[单次重置](https://support.claude.com/en/articles/17007452-what-is-a-limit-reset) | 适用时，5 小时从首条消息起算，周时点由账号决定。部分重置只恢复指定窗口，原周时点可保留。 | 临时恢复允许原时点保持不变。将来扩展模型专属额度时还要区分同周期的不同用量池。 |
| [Claude · 2026 节日活动](https://support.claude.com/en/articles/19096155-holiday-2026-usage-promotion) | 活动期间消耗减半，开始时用量不自动清零。另有资格和使用期限不同的重置券。 | 活动、可领取权益和已恢复额度分开表达。不能把活动开始日填为账号重置日。 |
| [MiniMax Code · M Plan](https://code.minimax.io/tools/deepseek-flash) | 部分模型只消耗周额度，短窗口可能始终满额。 | 不为已经满额的窗口发送预告。区分 MiniMax Code 与 mmx 的登录来源。 |
| [Kimi Code · 会员权益](https://www.kimi.com/code/docs/en/kimi-code/membership.html) | 新旧套餐均取消周额度，保留滚动 5 小时和共享月度额度。额外用量余额独立。 | 同步修正旧版套餐的周期标签，不生成虚构的周预告。 |
| [阿里云百炼 · Coding Plan](https://help.aliyun.com/zh/model-studio/coding-plan) | 5 小时窗口逐分钟释放，周一和订阅月起始日均在北京时间零点重置。 | 滚动恢复需单独识别“恢复可用”，不能在第一笔释放时推送整个窗口已重置。 |
| [GitHub Copilot · 个人额度](https://docs.github.com/en/copilot/concepts/billing-and-usage/individuals/billing) | 月度 AI Credits 在每月 1 日 UTC 零点刷新，与订购日无关。 | 未来如接入，按 UTC 日历月处理，不能简单累加 30 天。 |

## 技术路径与防误报

1. **沿用已授权的本机读取。** [原生采集器](../desktop/src-tauri/src/island_quota.rs)通过同一次 [Codex App Server](https://developers.openai.com/codex/app-server/) 的 `account/rateLimits/read` 读取 `resetsAt`、窗口时长、已用百分比和可选的 `rateLimitResetCredits`。券数以 `availableCount` 为准，明细可能不全，只取已列出且状态可用的最早未来到期时间。无字段视为未知。券 ID、标题及描述不进入通知或账号缓存。
2. **用新鲜读数判定变化。** [重置判断](../desktop/ui/src/lib/quotaResets.ts)判定额度回升时只接受有本机随机标识的当前账号，忽略缓存、未来读数、超 240 秒的读数、已到期套餐及同长度的歧义窗口。前后间隔不得超过 300 秒，账号、套餐、区域和窗口时长必须一致。常规周期允许不足 60 秒的时间偏差。
3. **临时提醒采用保守阈值。** 距原时点超过 60 秒，剩余额度至少回升 5 个百分点至 100%，且时点保持不变或新窗口在相邻两次采样之间开始。该阈值是产品取舍。若重置后很快又有消耗、只恢复了一部分、刚好离线或窗口消失，可能漏报。新券提醒只比较可用数量，同数替换可能无法识别。到期预告单独按账号和最早的已知到期时间去重。首次发现已临近到期时优先发预告，避免同一轮重复提醒。
4. **预告跟随当前快照。** [桌面监控](../desktop/ui/src/components/layout/AppLayout.tsx)复用原生轮询和 30 秒时钟，在刷新、恢复焦点和重新可见时复查。提前量可选 5、15、30、60 分钟，初值 15 分钟。满额、套餐早于或同时到期、重置时间已过的窗口均跳过。应用完全退出时不发送。读数和系统调度可能使实际投递稍晚。
5. **合并与去重。** 同一账号同次检查内的同类窗口合发一条，保留各自比例。该次消息已经包含低额度时不再重复弹出低额预警。按来源、随机账号标识、窗口和事件分开记录最近的提醒时点，预告时点相差不足半个周期时按同一周期去重。重启和切换提前量不重发。去重表最多 256 条，存储不可用时只保证本次运行内去重。沿用[现有投递渠道](../desktop/ui/src/stores/notificationStore.ts)，系统通知权限被拒不影响通知中心。

## Claude Code 接入

在「套餐与额度 → 订阅额度 → 接入 Claude Code」点「复制启动命令」，粘贴到终端执行。Windows 请用 PowerShell。该命令使用 [Claude Code 的单次会话配置](https://code.claude.com/docs/en/cli-reference)，只在这次会话中替换状态栏。收到模型回复后，在「套餐与额度」刷新或等待下次自动检查。首次回复前、使用 API 或未返回某个窗口时，相应额度可能为空。关闭额度授权会删除 TokenTier 的接入配置和读数。如需重新接入，重新复制命令。

[官方状态栏规范](https://code.claude.com/docs/en/statusline)给出 `rate_limits.five_hour` 和 `rate_limits.seven_day`。每个窗口独立读取 `used_percentage` 和 Unix 秒 `resets_at`。对已用比例向上取整，例如使用 0.1% 时显示剩余 99%，避免提前报满。忽略网关的 `spend_limit`、上下文窗口及缺失或异常的重置时间。5 小时窗口可能由下条消息开启，允许新起点落在原截止时间与新读数之间。

[原生桥](../desktop/src-tauri/src/island_quota/claude.rs)在桌面运行时初始化前接收至多 64 KiB JSON。只读取本机 Claude 登录配置中的账号、组织和套餐相关字段。保留匿名身份、规范套餐、读数时间、有效窗口，以及最多各 32 个窗口指纹和匿名会话归属，以识别状态栏重绘和跨账号旧会话。原始输入、会话 ID、对话、令牌和工程路径不写入快照。没有账号或组织标识，或桌面端和终端使用不同的配置目录时，可能无法关联。在切换账号后请新开会话。

Claude 空闲时不产生新响应。每轮确认同一登录、套餐、直连路由和未过期窗口后，保留原始时间。超过 240 秒的读数标为历史值，只允许按仍有效的重置时间发预告，并标明“根据上次读数”。不引用旧比例，不据此触发回升或低额度提醒。长时间离线后首次回复可能无法确认已恢复。

## 官方充值与重置公告

首次设置提供两个独立选项，默认都不勾选，确认授权后生效。跳过授权不会启动检测。已有用户保留原设置，也可以在「设置 → 通知」更改并保存。

- 「接收额度重置提醒」控制常规、临时和预告三类通知，开启后可以逐项调整。仅开启此项时，依据账号读数或手动补录的时间提醒。
- 「获取官方重置预告」允许联网读取公告。仅开启此项时可以浏览公告，不会推送。两项都开启时，临时提醒可推送新公告，预告提醒可按明确的生效时间提前通知。

首次启用后立即检查一次，运行期间所有已订阅平台每小时检查一次。重启应用、变更订阅范围或手动刷新可提前重新检查。本地预告计时独立运行，无需等到下一次联网。OpenAI News 及官方更新日志不保证收录每次重置，可另选下方的 X 人员预告。

需授权额度查询并保持桌面端运行。只关注重点平台时，勾选「只订阅 Codex 和 Gemini」，官网仅检查下表前四个来源。面板支持手动刷新、查看过往公告及打开原文。

| 平台 | 公开来源 | 自动检查间隔 |
| --- | --- | --- |
| Codex | [Codex 更新日志](https://learn.chatgpt.com/docs/changelog/rss.xml) | 1 小时 |
| Codex | [OpenAI News](https://openai.com/news/rss.xml)，筛选明确提及 Codex 的条目 | 1 小时 |
| Gemini | [Gemini 博客](https://blog.google/products-and-platforms/products/gemini/rss/) | 1 小时 |
| Gemini | [Antigravity 博客](https://antigravity.google/blog/rss.xml) | 1 小时 |
| Claude | [Claude Changelog](https://claude.com/changelog/rss.xml) | 1 小时 |
| MiniMax | [MiniMax Code](https://code.minimax.io/docs/changelog.md)，按版本发布日期归档 | 1 小时 |
| Cursor | [Cursor Changelog](https://cursor.com/changelog/rss.xml) | 1 小时 |
| GitHub Copilot | [GitHub Changelog](https://blog.github.com/changelog/feed/)，筛选明确提及 Copilot 的条目 | 1 小时 |

[采集器](../desktop/src-tauri/src/reset_feeds.rs)只访问预设 HTTPS 来源及下述 Google 官方文章，不跟随重定向，不附带账号、用量或凭据。单源超时 15 秒。Codex 更新日志与 OpenAI News 分别读取开头最多 512 KiB 和 128 KiB 的完整条目，其他来源上限各 2 MiB。Google 的两份摘要有时省略发放信息，例如 [2026 年 5 月 19 日的 Antigravity 活动](https://antigravity.google/blog/changes-to-antigravity-plans/)。采集器从每份订阅源选取 90 天内最多两篇与套餐、额度或活动相关的官方原文，仅解析正文段落，单篇最多 1 MiB、超时 6 秒。正文读取失败时标注部分来源不可用，仍可使用摘要中的明确信息。关闭公告或撤销额度授权会丢弃在途结果。单源失败时停止使用该来源的旧预告，同平台其他有效来源仍可用。

[事件判断](../desktop/ui/src/lib/resetFeeds.ts)区分临时重置、重置券发放、充值与补量。补量不会被当作账号重置。过滤周期规则、一般购买教程、撤回和常见非额度事件。

- **临时重置提醒**推送发布不足 24 小时的新公告。无确切生效时间的公告最多展示 72 小时。
- **预告重置提醒**只在公告明确给出重置、发券或补量的生效时间和时区时触发，且生效时间须在发布后 90 天内。发布日期、兑换截止时间和仅有日期的活动均不能代替生效时间。面板显示生效时间和计划提醒时间。按所选提前量发送，首次发现已进入预告范围时只发一条。
- **去重与改期**按最新检查结果处理撤回和改期。Codex 和 Gemini 的同平台、同类型、同一生效时间跨来源公告合并提醒。公告与预告分别去重，本地保留最近 128 个标记。

过往案例仅供查看，不进入推送队列。包括 [MiniMax 9 月 28 日的 Token Plan 重置](https://code.minimax.io/docs/changelog)、[Codex 11 月 24 日的 Business 重置券](https://help.openai.com/en/articles/20001498-how-resets-work-in-codex)、[Claude 12 月 21 日的手动重置机会](https://support.claude.com/en/articles/19096155-holiday-2026-usage-promotion)和 [Antigravity 12 月 24 日的节日公告](https://x.com/antigravity/status/2136234006907883978)。Claude 活动的计量减半和重置券期限不同。[Antigravity 引用的原帖](https://x.com/_mohansolo/status/2136233307503525904)说明当次重置涉及 Antigravity 的 Gemini 额度，原周刷新时间不变。不能据此推断 Gemini 应用或 Gemini CLI 的额度也已重置。该历史链接不参与自动提醒。

## X 人员预告与官方确认

首次授权或「设置 → 通知」中开启「获取官方重置预告」后，可以单独勾选「同时获取 X 重置预告」，默认关闭。关闭官方预告会同时关闭 X。若只想浏览，保持「临时重置提醒」关闭。打开帖子会跳转至 X，自动检查无需登录 X，也不会向采集端发送个人用量。

| 关注产品 | 人员与原帖示例 | 如何显示 |
| --- | --- | --- |
| Codex | [Tibo @thsottiaux](https://x.com/thsottiaux/status/2109812360596865224) | 即使只提到当天结束前全局重置，也仅作为预告 |
| Gemini / Antigravity | [Varun Mohan @_mohansolo](https://x.com/_mohansolo/status/2099922649380192426)、[Anshul Ramachandran @_anshulr](https://x.com/_anshulr/status/2065159034869830019) | 限于相应产品，不能推断所有 Gemini 客户端同时重置 |

[采集脚本](../tools/collect_reset_signals.py)默认只访问免费公开接口。TokenTier 桌面端每小时从 GitHub 读取共享结果。打开原帖和数据源链接时才会在本机访问相应网站。

| 来源 | 读取内容 | 判断依据 |
| --- | --- | --- |
| [Data: tokenusage.dev](https://tokenusage.dev/resets) | [Codex 消息](https://tokenusage.dev/api/resets) | 区分直接重置、重置券和两者同时发生 |
| [Data: tokenusage.dev](https://tokenusage.dev/antigravity-reset) | [Antigravity 消息](https://tokenusage.dev/api/antigravity-resets) | 检查两位 Google 负责人的原帖，仅表示文中产品范围 |
| [CodexReset](https://codexreset.ai/developers/) | [待发生的活动](https://codexreset.ai/api/v1/resets.json) | 只使用 `scheduled` 做预告，忽略概率预测。已明确生效的同帖不再作为未来预告 |

- **重置线索**仅供查看。采集器用 X 公开嵌入接口核对原帖 ID、作者和英文表述，每轮最多核对 8 个不同帖子。作者不符或已删除的帖子丢弃。无法核实、正文截断、暗示或语义不明确的帖子不推送。
- **人员预告**须为近 24 小时内发布且明确提到未来重置的消息。打开「临时重置提醒」后可收到一次通知。CodexReset 给出明确未来时间时可显示当地时间，不安排倒计时。
- **已发布的重置消息**表示原帖提到正在或已经发生的重置，仅供查看。任何第三方消息都不能证明本人的额度已经恢复。
- **官方公告**来自上表的官网来源。帖子按 ID 去重，同产品、发布时间相差至多 12 小时的重置按一次活动合并。官方公告优先，已有的 X 通知在通知中心原位更新。窗口内不同活动可能误合并，间隔较久的同一活动也可能被分开。充值和重置券单独处理。
- 官方确认带有明确生效时间且尚未进入提前提醒时段时，可再按用户选择的提前量提醒一次。若确认时已经进入提醒时段，直接更新原通知，避免连续打扰。

### 维护者部署

[GitHub Actions 工作流](../.github/workflows/reset-signals.yml)合入默认分支后生效，需允许工作流写入独立的 `reset-signals` 分支。每小时第 17 分钟采集，也可在 `main` 上手动触发。默认无需注册 X 开发者账号或预付费。按 [tokenusage.dev 使用条款](https://tokenusage.dev/terms)保留每条消息的 `source` 和转发署名要求，在展示处提供对应来源链接。共享的 `signals.json` 不含原帖正文、凭据或用户数据。

可选的 [X Recent Search](https://docs.x.com/x-api/posts/search-recent-posts) 可能[产生费用](https://docs.x.com/x-api/getting-started/pricing)。仅在仓库 Actions Variables 中将 `TOKENTIER_X_ENABLED` 设为 `true`，并在 Secrets 配置 `X_BEARER_TOKEN` 时才会请求。三个账号合并查询，每轮最多读取 100 条，核对数字作者 ID。首次回查 24 小时，之后按 `since_id` 增量读取。分页未取全不推进进度。请求失败或快照过期后回查 24 小时。删除开关即可停用，不影响免费源。

每次检查独立记录来源状态。免费源采集时间或共享快照超过 3 小时视为失效。可用来源继续展示，异常来源在通知页标明。上游采集和客户端检查各有一次等待时间，Actions 排队、措辞变化或平台漏收也可能导致延迟或遗漏。手动刷新仅重读共享快照，不会增加 X API 调用。

## 补录一次重置时间

从官方用量页确认未来的本地时间，在「补录一次重置时间」中填写并保存。Codex 和 Gemini 各可保留一个时间，可修改或移除。授权额度查询后，只开启「预告重置提醒」即可，无需订阅公开公告。时间仅存本机，桌面端离线运行时也能提前 5、15、30 或 60 分钟提醒一次，默认 15 分钟。补录不会改变账户额度，也不会自动推算下一周期。

## 已知限制

公开源依赖平台实际发布的内容与格式，解析规则偏保守。仅在客户端、社交媒体或帮助中心发布的重置、没有时区的相对时间、临时调整以及持续时间短于检查间隔的公告都可能漏报。平台公告不修改任何账号余额。账号确认与公开公告分别去重，可能各收到一条。
