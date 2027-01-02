# TokenTier feature guide

**English** · [简体中文](features.md) · [Back to the project](../README.md)

[Data sources](#data-sources) · [Connections](#connections) · [Plans & limits](#plans-and-limits) · [Usage dashboard](#usage-dashboard) · [Remaining quota](#remaining-quota) · [Desktop shortcuts](#desktop-shortcuts) · [Data Insights](#data-insights) · [Cost analysis](#cost-analysis) · [Quota forecast](#quota-forecast) · [Projects and sessions](#projects-and-sessions) · [Software updates](#software-updates)

This guide covers the current source code. All accounts, projects, conversations and amounts in the screenshots are examples.

## Data sources

On first launch, TokenTier preselects **Local agents and sessions** and **Subscription limits and API balances**. Collection starts only after you confirm. Select Magpie and CC Switch separately if you use them. You can skip setup and change permissions later under **Settings → Data sources** via the gear in the upper right.

Enable quota checks alone to monitor balances. To read conversations in **Logs**, enable local agents and sessions.

| Permission | What TokenTier reads |
| --- | --- |
| Local agents and sessions | Installed agents, supported usage logs, media records and available conversation text. Some tools record usage only. |
| Subscription limits and API balances | Available plan details, remaining quota and reset times. Refreshing may contact your provider through a signed-in client or a provider service. |
| Magpie | `~/.config/magpie/usage.jsonl`, or `magpie/usage.jsonl` under `XDG_CONFIG_HOME` if it contains an absolute path. |
| CC Switch | Read-only access to the `proxy_request_logs` table in `~/.cc-switch/cc-switch.db`. |

`~` is your home directory. TokenTier can check whether a log file exists before permission is granted. It reads usage records only after authorization. Turning off a source stops collection and leaves the original files intact.

Magpie and CC Switch provide request records only. TokenTier leaves client settings unchanged and cannot reconstruct conversations from token counts. If records are missing, check that the tool is logging usage and that the file exists and is readable.

### Deduplication

In **Logs** and **Data Insights**, combine filters for agent, plan or order, and model. Magpie and CC Switch appear as sources in request details. A request found in multiple sources counts once.

TokenTier first checks for matching response IDs. It also compares the agent, session, model, timestamp, input, output and cache usage. Matched requests retain the local session link and can gain model, status code and timing details from third-party logs.

Totals exclude failed third-party requests, records without valid token usage and possible duplicates that cannot be confirmed. Check excluded records in **Logs**. Missing, inaccessible or corrupt files may leave gaps. Compare the originals if timestamps, model aliases or usage fields differ.

## Connections

Enable local agents and sessions, then open **Connections → Rescan**. Select a detected tool to see today's recorded requests and tokens, recent models and data sources. Enable quota access to see supported plans and limits. Some tools can be detected even when their quotas are unavailable.

## Plans and limits

**Subscription quotas** use the permissions in **Data sources**. Each plan has one row showing remaining quota and reset times side by side for each window. A missing reading is marked as unavailable.

### API quotas and rates

Edit a detected API or add a provider manually. Keep keys out of the address field. Configure the actual connection in your agent.

Choose **Link local usage**, select the agent, provider and start time, then preview the affected records before applying. Successful requests after that point reduce the starting balance. TokenTier deducts requests or tokens directly. For money and credits, it uses actual charges when available. Otherwise, it uses the rates, multiplier and top-up conversion in effect at the time of the call. TokenTier shows how many records could not be priced.

Effective price per million tokens = base price × multiplier × amount paid for the top-up ÷ units credited. Without top-up conversion, the conversion factor is 1. Input, output, cache reads and cache writes have separate rates. Recorded charges or credit deductions take precedence and do not get another multiplier. Equivalent API costs use official list prices where available.

TokenTier recalculates from authorized, deduplicated logs, so refreshing does not deduct usage twice. For existing manual balances, tracking starts on the first load after upgrading. Editing the balance or unit resets the starting point. Changing rates alone preserves it. After switching sources or deleting logs, check your starting balance against the provider's records.

### Relay balances

Under **Plans & limits → Add API provider**, enter the site URL and API key. Choose automatic detection or select New API, One API, One Hub, Done Hub, Sub2API, LiteLLM, OpenRouter or Vercel AI Gateway. Use HTTPS, or HTTP for a local loopback address. TokenTier queries only the selected site and does not save the key. Enter it again for each check. See [setup and balance coverage in Chinese](gateway-quotas.md).

The key's quota and the account balance are separate. An unlimited key can still run out of account credit. One API estimates use the site's billing endpoint, so check the site's figures if its billing rules differ. Balance checks do not import requests or deduct Magpie and CC Switch usage again. **Use manual estimate** restores your previous starting point.

### Official API purchases

- **Alibaba Cloud Model Studio.** Enable quota access and select **Fetch orders** to query paid prepaid orders using the default account in your local Alibaba Cloud CLI. The account needs the `bss:DescribeBillList` permission for [QueryBill](https://help.aliyun.com/zh/user-center/developer-reference/api-bssopenapi-2017-12-14-querybill/). Choose the billing period and product code, verify cash and stored-value card payments, then select orders to import.
- **Other providers.** Enter purchases manually or import a UTF-8 CSV. Use the column order `日期,供应商,金额,币种,订单号` (date, provider, amount, currency, order ID). Enter dates as YYYY-MM-DD and currencies such as CNY or USD. Each provider's order ID counts once. Without an ID, matching date, provider, currency and amount are treated as one purchase. Purchases do not directly count as request costs.
- **Usage by order.** Add or edit an order, link a billing account and select an effective date. The end date is inclusive. Leave it blank for an ongoing order. Orders for the same account cannot overlap. Only requests linked to that account during the selected period count toward the order. Payment dates and amounts alone cannot identify requests.

## Usage dashboard

Open **Dashboard → Usage** to see today's tokens, requests, actual costs and cache read rate. Select the past 7 days, past 30 days or a custom date range to compare longer periods.

![Hourly usage by model, a six-month heatmap and the usage breakdown](images/dashboard.png)

The example peaks around 4 PM. Hover over that bar to see each model's usage. Below the chart, switch the breakdown between models, providers, agents and projects. Select **Usage details** in the upper right to inspect requests in **Logs**.

## Remaining quota

Open **Dashboard → Quota**. A subscription can have both a short window and a weekly limit. Each has its own remaining percentage and reset time. Today's usage is counted once per account. Adding the two windows would count some requests twice.

![Subscription windows for Codex and MiniMax Code alongside Anthropic and DeepSeek API balances](images/quotas.png)

Each API balance and limit uses the provider's available units. A balance check gives a snapshot and cannot reconstruct individual charges. If a reading is missing, follow the prompts and confirm that you are signed in. Some apps must stay open for active checks.

For Codex, Claude Code, MiniMax Code and mmx, TokenTier stores the latest successful reading for the current window on your device. After closing the agent, briefly going offline or restarting TokenTier, the main window, Mac panel and Windows tray show the last reading with its original timestamp. After reset, wait for a new reading. Revoking quota access clears subscription snapshots. Missing values appear as guidance or a dash. A zero balance appears as zero.

### Subscription quota reminders

Open **Settings → Notifications → Subscription quota resets** or use the bell on the plans page. Save your changes, enable quota access and keep TokenTier running. Account reminders require a current, identifiable account in Codex, Claude Code, MiniMax Code or mmx.

- **Scheduled resets** keep your previous quota reset setting. TokenTier checks for a new cycle and an increase in the remaining quota before notifying you.
- **Early resets** tell you when a window refills early, when TokenTier first sees an available Codex reset credit or when the credit count increases.
- **Advance notice** shows the estimated local reset time and remaining quota. Choose 5, 15, 30 or 60 minutes in advance. The initial choice is 15 minutes. Full windows and missing or expired deadlines are skipped. While Claude is idle, a freshly verified login can still receive a time-only reminder based on its last valid reading.

**Codex reset credits** appear under your Codex account in **Plans & limits**, with the earliest known expiry. Enable **Advance notice** for one reminder before that credit expires, using your selected lead time. Receiving a credit does not refill your quota. TokenTier never redeems it for you. [How Codex resets work](https://help.openai.com/en/articles/20001498-how-resets-work-in-codex)

In **Plans & limits → Subscription quotas → Connect Claude Code**, copy the launch command and run it in a terminal (PowerShell on Windows). It uses [Claude Code session settings](https://code.claude.com/docs/en/cli-reference) to replace the status line for that session only. After the first model response, refresh your quotas or wait for the next poll. Each window is optional. API sessions do not provide subscription windows. Revoking quota access clears the snapshot and session settings file. Copy the command again to reconnect.

First-time setup offers two independent choices, both off by default. **Receive quota reset alerts** enables alerts from account readings and manually recorded times. **Get advance notice of official resets** allows public feed checks. Selecting only the second option lets you browse announcements without delivery. Existing preferences are preserved. Change these choices in **Settings → Notifications**.

When enabled, TokenTier checks all subscribed sources hourly. Sources include the Codex changelog, OpenAI News, the Gemini and Antigravity blogs, Claude, MiniMax, Cursor and GitHub Copilot. **How announcement checks work** explains the sources and limitations. To limit checks to the first four sources, select **Subscribe only to Codex and Gemini**. Turn on **Early resets** for new announcements and **Advance notice** for events with a confirmed start time and time zone. You can refresh manually, browse past notices or open the original announcement to check eligibility.

Use **Add a one-time reset reminder** to save one local reset time each for Codex and Gemini. Copy the time from the provider’s usage page and save. With quota access and **Advance notice** enabled, TokenTier can remind you once at the selected lead time even offline. The time stays on this device. You can leave public announcements off.

Top-ups and quota resets are listed separately. Announcements cannot confirm that your account received extra quota. TokenTier does not read personal Gemini quotas automatically.

In setup or Settings → Notifications, enable official announcements to reveal **Also check X for reset notices**. This optional switch is off by default. It checks the GitHub feed hourly for Codex, Gemini and Antigravity notices from Tibo, Varun Mohan and Anshul Ramachandran. The default feeds from tokenusage.dev and CodexReset require no key. Hints and reports of resets already underway are for reference only. Enable **Early resets** to receive alerts about upcoming resets verified against the original post. Official announcements update matching notifications. Third-party estimates never trigger countdowns. See the [collector and deployment guide in Chinese](phase-three-quota-resets.zh-CN.md#x-人员预告与官方确认).

Official announcements, early resets and advance notice are off by default. Plan expiry reminders are independent. Sleep, offline periods or usage between checks can prevent confirmation.

## Desktop shortcuts

The compact macOS panel shows available subscription quotas and API balances, including zero balances. It groups five-hour and weekly limits by plan. Expanding the panel opens **Quota** by default, or **Usage** if you enabled usage alone.

The macOS floating panel and Windows tray group quota cards by plan or API channel. Each card lists the agents that used it, active time, requests and tokens. The summary covers the longest active window or the last 24 hours if no window is known. Hover for individual windows.

In **Usage**, compare trends, requests, tokens and shares by **model**, **plan** or **agent** for today, 7 days or 30 days. Switching views preserves the date range and six-month heatmap. All views use the same deduplicated records. Unassigned calls still count toward totals.

| macOS floating panel | Windows tray preview |
| :---: | :---: |
| ![ChatGPT and MiniMax quotas and reset times on macOS](images/macos-island-en.png) | ![Model usage and heatmap in the Windows tray](images/windows-tray-en.png) |

- **In progress** means a supported local agent has an unfinished task. It may be waiting for a tool and consuming no tokens.
- **Last 5 minutes** means a call was recorded recently. Activity with no confirmed plan appears separately to avoid assigning API requests to a subscription with the same name.
- **Active time** counts each calendar minute with at least one recorded call once. Idle minutes are excluded.
- **Quota share** uses the provider's reset times to define each window. The estimate is `(100% − remaining percentage) × agent tokens ÷ all locally attributed tokens for that plan` within the window. If 70% of the weekly quota remains and one agent used 40% of the week's recorded tokens, that agent accounts for roughly 12% of the weekly limit. Shared accounts across devices, missing records and model-specific billing weights can affect accuracy.

Use the API card to record a balance and limit. Quick entries from the Mac panel and Windows tray stay separate on your device. For automatic deductions, enter the quota and rates in **Plans & limits** and link local usage.

## Data Insights

Choose a date range. In **Overview**, compare it with the previous period and review model and agent rankings. Use filters to focus on one project or another subset of usage.

![Thirty days of usage, comparison with the previous period and rankings by model and agent](images/insights.png)

Select **AI report** and choose your own agent. TokenTier prepares a summary and prompt on your computer. Review them, then copy and paste them into the selected agent to generate the report. An agent using a cloud model may send what you share to its model provider.

## Share a poster

1. Choose a date range on the usage dashboard or in Data Insights and select **Share poster**. For an annual report, select **Year to date** in Data Insights. Changing the design keeps the original data and filters.
2. The preview opens on your current report. Use the controls above it to switch between **Overview**, **Usage**, **Sessions**, **Activity** and **Costs**, or use the left and right arrow keys while the controls have focus. AI reports only offer types supported by their data. Choose a thumbnail just below the type controls when multiple designs are available. **Activity** shows a heatmap of daily token usage for the selected dates and filters. Long ranges are grouped by month or year. A dash marks days with only unmetered calls. Older reports without saved daily usage display a notice. Your optional signature on the right stays in place when switching types. **Neon mixer** and **Token receipt** also let you hide tool names. The image and caption omit account details, projects, costs and chats by default. With more than three tools, the top two appear separately and the rest are grouped under **Other**.
3. Select **Save image** on the right to save the current preview as a 1080 × 1440 PNG, or copy the image and caption into a social app. On macOS and browsers that support file sharing, you can also pick an app from the system share menu.

The **Costs** tab opens on the pricing calculator with amounts hidden. Select **Cost receipt** to see itemized charges or **Cost breakdown** to compare costs in gold with the equivalent API list price in teal. The chart uses hourly points for one day, daily points for 2–62 days and monthly points for longer periods. Missing prices leave gaps. Filters limit costs to API calls. If an older report lacks a time series, the period spans more than 120 months or currencies cannot be combined, the poster shows itemized amounts.

Token totals count metered calls and use local dates for active days. Tool shares use total tokens as the denominator. The cache percentage is cache reads divided by input tokens. A dash indicates missing data. You can also create a poster for an AI report period without running an agent. New reports retain their original poster data, with aggregate totals only when **Models & tools** is off.

## Cost analysis

In **Data Insights → Cost analysis**, review the estimated total and compare plans. TokenTier prorates each official monthly fee by the fraction of that month in your date range. A subscription covering several models counts once.

![Monthly plan prices, prorated fees, API charges and the equivalent API list price](images/costs.png)

In this example, $39.27 in prorated subscriptions plus $13.35 in API usage comes to **$52.62**. The $157.77 equivalent API list price shows what the same usage would cost at published API rates. It is excluded from spending.

Expand the pricing details to check coverage. Magpie and CC Switch estimates are excluded from actual charges. TokenTier needs a billed amount or a recorded credit deduction that account rules can convert to money. Missing costs do not imply free usage. Check the provider's invoice for final charges.

## Quota forecast

Open **Data Insights → Quota** to compare remaining quota, hourly consumption, estimated depletion and reset times. View multiple windows together or select one. Dashed lines mark gaps longer than 30 minutes, increases and resets. They add no readings. Cached snapshots do not count as fresh observations.

![Three quota windows and remaining quota trends for Codex and MiniMax Code](images/forecast.png)

Here, Codex has 37% of its weekly quota left and may run out before reset. The MiniMax Code five-hour quota should last until reset. Forecasts use the last six hours within the same window and require at least three readings over 30 minutes or more of continuous observation, with some consumption. The forecast changes as usage changes.

## Projects and sessions

In **Logs**, bar colors distinguish models and billing sources. The same GPT model can appear separately for a subscription, a direct API account and a relay service. Hover for requests, tokens and each group's share of tokens. Select a bar to inspect that period. Unassigned calls still count toward known usage.

Open **Logs → Sessions** and expand a project. Each row shows the agent, model, request count, token breakdown and available prices. Switch to **Requests** to inspect individual calls.

![Sessions in the Atlas project with request counts, models and costs](images/projects.png)

Open a session to read messages available locally. Select a request at the top and choose **Locate call** to jump to the relevant response. Token counts alone cannot recover messages that the client never saved.

![Tokens, costs and the highlighted response for the second request in a sample session](images/conversation.png)

Check screenshots for project paths, account details and conversation text before sharing. Unrecorded, inaccessible or locally rejected requests may be missing from totals.

## Software updates

In **Settings → About**, click **Check for Updates**. If the button still shows v1.6.3, check again and confirm v1.6.4 before updating. You can also download the installer from [tokentier.app](https://tokentier.app/#downloads).

Starting with v1.3.2, TokenTier checks [GitHub's latest stable release](https://github.com/Dreamfutura-Stephen/TokenTier/releases/latest) once per launch. The check requests public version information without sending local conversations, usage or API keys. Under **Settings → About → Software updates**, turn off startup checks or check manually.

From v1.6.3.1, this section shows the available version’s release notes when provided. You can collapse the notes, change the interface language or read them again if an update fails.

When a release is available, select **Update now** in the upper right. Save pending settings first. TokenTier verifies the target version, file size and SHA-256 checksum before installation.

- **macOS.** TokenTier verifies the installer and app signatures and checks notarization. If the app is in a writable system or user Applications folder, TokenTier replaces it and restarts. Otherwise, follow the disk image instructions to install manually.
- **Windows x64.** TokenTier opens the installer and exits. Follow the installer prompts.
- **If the update cannot proceed**, select **View release** to visit GitHub when there is no matching installer with a checksum. Network or verification errors stop the update. Try again later.
