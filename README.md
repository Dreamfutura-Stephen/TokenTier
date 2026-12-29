[![TokenTier · Track AI usage, quotas and API costs · tokentier.app](docs/images/tokentier-banner-en.png)](https://tokentier.app/?lang=en)

<p align="center">
  <strong>English</strong> · <a href="README.zh-CN.md">简体中文</a>
  &nbsp; | &nbsp;
  <a href="https://tokentier.app/?lang=en">tokentier.app</a> · <a href="https://tokentier.app/?lang=en#downloads">Download</a> · <a href="docs/features.en.md">Guide</a> · <a href="https://github.com/Dreamfutura-Stephen/TokenTier/releases">Releases</a>
</p>

**TokenTier is an open-source desktop dashboard for AI coding tools on macOS and Windows.** It brings together the records you authorize on your computer. See which projects use the most tokens, which plans might run out before they reset, and which requests add to your API bill.

If you use the same model through a subscription, a direct API account and a third-party API service, TokenTier shows each source separately.

## Download and install

| Platform | File ending on [GitHub Releases](https://github.com/Dreamfutura-Stephen/TokenTier/releases/latest) | Installation |
| --- | --- | --- |
| macOS 13+ · Apple silicon and Intel | `macOS-Universal.dmg` | Open the disk image and drag TokenTier to Applications. The v1.6.3.1 release has a Developer ID signature and Apple notarization. |
| Windows x64 | `Windows-x64-Setup.exe` | Run the installer. Windows may show an unknown publisher warning because v1.6.3.1 is unsigned. Verify the source and SHA-256 checksum. |

If you use v1.6.3 or earlier, install v1.6.3.1 manually from [tokentier.app](https://tokentier.app/#downloads). Earlier versions cannot read four-part release numbers. Each release includes `SHA256SUMS.txt`. After upgrading, see **Settings → About → Software updates** for changes in the next available version.

## Find the source of a usage spike

1. **Choose your data sources.** Enable **Local agents and sessions** to see projects and conversations. If you only want balances, select **Subscription limits and API balances** alone. Collection starts after confirmation. Change permissions under **Settings → Data sources**.
2. **Check today's usage.** In the dashboard's **Usage** tab, hover over an hourly bar to see token counts by model and billing source.
3. **Trace a request.** For a spike at 4 PM, open **Usage details**, select the 16:00 bar in **Logs**, then expand a project to find the session, request and response.

![Dashboard with hourly token counts, a six-month activity heatmap and a usage breakdown](docs/images/dashboard.png)

*Screenshots use sample data.*

## What can I check?

| Question | Where to look | What to look for |
| --- | --- | --- |
| Will my plan last until reset? | [Data Insights → Quota](docs/features.en.md#quota-forecast) | Compare the remaining five-hour and weekly limits with the estimated time of depletion and the next reset. Forecasts appear once enough readings are available. |
| Which account covered this request? | [Logs](docs/features.en.md#projects-and-sessions) | Filter by agent, plan or purchase order, and model. Requests without a reliable match remain unassigned. |
| How does my subscription compare with API pricing? | [Data Insights → Cost analysis](docs/features.en.md#cost-analysis) | Compare prorated subscription fees and known API charges with the list price for the same usage. The list price is a benchmark. |
| How much API credit is left? | [Plans & limits](docs/features.en.md#plans-and-limits) | Query a supported provider or enter a starting balance, rates and multiplier. Link local usage to estimate the balance after successful calls. |
| Can I generate a usage report? | [Data Insights → AI report](docs/features.en.md#data-insights) | Review the summary and prompt prepared on your device, then send them to an agent you choose. |

<details>
<summary>Preview quota forecasts, cost comparisons and session logs</summary>

| Quota forecast | Cost comparison |
| --- | --- |
| ![Remaining quota and reset times across multiple plans](docs/images/forecast.png) | ![Subscription costs, API charges and equivalent list prices](docs/images/costs.png) |

![Sessions grouped by project with models, requests and costs](docs/images/projects.png)

</details>

## Check limits without opening the main window

Open the floating panel at the top of your Mac screen or click the Windows tray icon. Each plan lists the agents using it, their active time, request counts and tokens. Switch to **Usage** for trends by model, plan or agent.

| macOS floating panel | Windows tray preview |
| :---: | :---: |
| ![Plan quotas and agent usage on macOS](website/assets/macos-island-en.png) | ![Model usage and heatmap in the Windows tray](website/assets/windows-tray-en.png) |

For supported plans, the last reading and its timestamp stay visible until the current period ends, even after the agent quits. Per-agent shares are estimates based on local records and can differ from actual usage across devices. [Calculation details](docs/features.en.md#desktop-shortcuts)

## Data sources and privacy

- **Local records.** TokenTier processes usage and sessions on your computer. Messages are visible only if the agent saved the text and you granted access. Totals exclude unreadable or missing records and locally rejected requests with no valid usage.
- **Third-party logs.** Magpie and CC Switch are separate, read-only permissions for `usage.jsonl` and `cc-switch.db`. Matched calls count once. Totals exclude failed third-party requests, records without valid usage and unresolved possible duplicates. [Matching rules](docs/features.en.md#deduplication)
- **Network access.** Quota, price and model lookups contact the relevant services. Update checks contact GitHub. Quota checks exclude conversation text. Sending report material to a cloud agent may share it with that agent's model provider.
- **Coverage.** Automatic quota checks depend on client support and sign-in status. MiniMax Code needs a compatible `mcode` and Node.js. WorkBuddy currently offers guidance and manual entry. Missing costs don't imply free usage. Check your provider's invoice for final charges.

See [orders and balance tracking](docs/features.en.md#plans-and-limits). Additional guides in Chinese cover [quota checks for eight platforms](docs/gateway-quotas.md) and [image, video and audio pricing](docs/media-billing.md).

## Run from source

Install Node.js 22.19+ or 24, npm, stable Rust and Tauri CLI 1.x. On macOS, install Swift 5.9+. On Windows, install WebView2 and the Visual Studio C++ build tools.

```sh
git clone https://github.com/Dreamfutura-Stephen/TokenTier.git
cd TokenTier/desktop
npm ci --prefix ui
cargo tauri dev
```

From `desktop`, run `cargo tauri build` to package the app. For a UI preview, use `npm run dev --prefix ui`. Local data collection requires the desktop app.

[Desktop UI](desktop/ui) · [Collection and billing](desktop/src-tauri) · [macOS panel](desktop/island-swift) · [Windows tray](desktop/island-web) · [Website and download statistics](website) · [Report an issue](https://github.com/Dreamfutura-Stephen/TokenTier/issues) · [MIT license](LICENSE)
