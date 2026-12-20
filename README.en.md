[![TokenTier · Track AI usage, quotas and API costs · tokentier.app](docs/images/tokentier-banner.png)](https://tokentier.app/)

<p align="center">
  <a href="README.md">简体中文</a> · <strong>English</strong>
  &nbsp; | &nbsp;
  <a href="https://tokentier.app/">tokentier.app</a> · <a href="https://github.com/Dreamfutura-Stephen/TokenTier/releases/latest">Download</a> · <a href="docs/features.md">Guide (中文)</a> · <a href="https://github.com/Dreamfutura-Stephen/TokenTier/releases">Releases</a>
</p>

**TokenTier is an open-source desktop dashboard for AI coding tools on macOS and Windows.** It brings together the records you authorize on your computer. See which projects use the most tokens, which plans might run out before they reset, and which requests add to your API bill.

If you use the same model through a subscription, a direct API account and a third-party gateway, TokenTier shows each source separately. Keep your existing agent configuration. You don't need to route requests through TokenTier.

## Download and install

| Platform | File ending on [GitHub Releases](https://github.com/Dreamfutura-Stephen/TokenTier/releases/latest) | Installation |
| --- | --- | --- |
| macOS 13+ · Apple silicon and Intel | `macOS-Universal.dmg` | Open the disk image and drag TokenTier to Applications. The v1.3.2 release has a Developer ID signature and Apple notarization. |
| Windows x64 | `Windows-x64-Setup.exe` | Run the installer. Windows may show an unknown publisher warning because v1.3.2 is unsigned. Verify the source and SHA-256 checksum. |

Each release includes `SHA256SUMS.txt`. Starting with v1.3.2, TokenTier checks for updates on launch. Change this in **Settings → About**. If your agents still point to the built-in gateway from before v1.3.0, restore their provider or proxy settings before upgrading. [Migration guide (中文)](docs/features.md#从旧版网关迁移)

## Find the source of a usage spike

1. **Choose your data sources.** Enable **Local agents and sessions** to see projects and conversations. If you only want balances, select **Subscription limits and API balances** alone. Collection starts after confirmation. Change permissions under **Settings → Data sources**.
2. **Check today's usage.** In the dashboard's **Usage** tab, hover over an hourly bar to see token counts by model and billing source.
3. **Trace a request.** For a spike at 4 PM, open **Usage details**, select the 16:00 bar in **Logs**, then expand a project to find the session, request and response.

![Dashboard with hourly token counts, a six-month activity heatmap and a usage breakdown](docs/images/dashboard.png)

*Screenshots show sample data in Chinese. Some older screenshots include a gateway status indicator that has since been removed.*

## What can I check?

| Question | Where to look | What to look for |
| --- | --- | --- |
| Will my plan last until reset? | [Data Insights → Quota](docs/features.md#额度预测) | Compare the remaining five-hour and weekly limits with the estimated time of depletion and the next reset. Forecasts appear once enough readings are available. |
| Which account covered this request? | [Logs](docs/features.md#项目与会话) | Filter by agent, plan or purchase order, and model. Requests without a reliable match remain unassigned. |
| How does my subscription compare with API pricing? | [Data Insights → Cost analysis](docs/features.md#成本分析) | Compare prorated subscription fees and known API charges with the list price for the same usage. The list price is a benchmark. |
| How much API credit is left? | [Providers](docs/features.md#供应商列表) | Query a supported provider or enter a starting balance, rates and multiplier. Link local usage to estimate the balance after successful calls. |
| Can I generate a usage report? | [Data Insights → AI report](docs/features.md#数据洞察) | Review the summary and prompt prepared on your device, then send them to an agent you choose. |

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
| ![Subscription limits and API balances on macOS](docs/images/macos-island.png) | ![Plans and agent activity in the Windows tray](docs/images/windows-tray.png) |

For supported plans, the last reading and its timestamp stay visible until the current period ends, even after the agent quits. Per-agent shares are estimates based on local records and can differ from actual usage across devices. [Calculation details (中文)](docs/features.md#桌面快捷入口)

## Data sources and privacy

- **Local records.** TokenTier processes usage and sessions on your computer. Messages are visible only if the agent saved the text and you granted access. Totals exclude unreadable or missing records and locally rejected requests with no valid usage.
- **Third-party logs.** Magpie and CC Switch are separate, read-only permissions for `usage.jsonl` and `cc-switch.db`. Matched calls count once. Totals exclude failed third-party requests, records without valid usage and unresolved possible duplicates. [Matching rules (中文)](docs/features.md#如何核对去重结果)
- **Network access.** Quota, price and model lookups contact the relevant services. Update checks contact GitHub. Quota checks exclude conversation text. Sending report material to a cloud agent may share it with that agent's model provider.
- **Coverage.** Automatic quota checks depend on client support and sign-in status. MiniMax Code needs a compatible `mcode` and Node.js. WorkBuddy currently offers guidance and manual entry. Missing costs don't imply free usage. Check your provider's invoice for final charges.

Further guides in Chinese cover [eight gateway platforms](docs/gateway-quotas.md), [orders and balance tracking](docs/features.md#供应商列表), and [image, video and audio pricing](docs/media-billing.md).

## Run from source

Install Node.js 22.19+ or 24, npm, stable Rust and Tauri CLI 1.x. On macOS, install Swift 5.9+. On Windows, install WebView2 and the Visual Studio C++ build tools.

```sh
git clone https://github.com/Dreamfutura-Stephen/TokenTier.git
cd TokenTier/desktop
npm ci --prefix ui
cargo tauri dev
```

From `desktop`, run `cargo tauri build` to package the app. For a UI preview, use `npm run dev --prefix ui`. Local data collection requires the desktop app.

[Desktop UI](desktop/ui) · [Collection and billing](desktop/src-tauri) · [macOS panel](desktop/island-swift) · [Windows tray](desktop/island-web) · [Website](website) · [Report an issue](https://github.com/Dreamfutura-Stephen/TokenTier/issues) · [MIT license](LICENSE)
