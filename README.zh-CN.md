[![TokenTier · 追踪 AI 用量、订阅额度与 API 费用 · tokentier.app](docs/images/tokentier-banner.png)](https://tokentier.app/?lang=zh-CN)

<p align="center">
  <a href="README.md">English</a> · <strong>简体中文</strong>
  &nbsp; | &nbsp;
  <a href="https://tokentier.app/?lang=zh-CN">tokentier.app</a> · <a href="https://tokentier.app/?lang=zh-CN#downloads">下载最新版</a> · <a href="docs/features.md">使用指南</a> · <a href="https://github.com/Dreamfutura-Stephen/TokenTier/releases">更新日志</a>
</p>

**TokenTier 是一款开源的 macOS 和 Windows 桌面用量看板。** 它在本机汇总你授权的 AI 编程工具记录，让你看清哪个项目消耗了最多 Token、哪份订阅快用完了，以及哪些调用产生了额外的 API 费用。

如果你同时用订阅、官方 API 和中转站调用同一个模型，TokenTier 会按计费来源分开展示。

## 下载与安装

| 平台 | 在 [GitHub Releases](https://github.com/Dreamfutura-Stephen/TokenTier/releases/latest) 中选择 | 安装方式 |
| --- | --- | --- |
| macOS 13+ · Apple 芯片和 Intel | `macOS-Universal.dmg` | 打开镜像，将 TokenTier 拖入「应用程序」。v1.6.3.1 已签名并通过 Apple 公证。 |
| Windows x64 | `Windows-x64-Setup.exe` | 运行安装程序。v1.6.3.1 尚未签名，系统可能提示发布者未知。请核对来源和 SHA-256。 |

从 v1.6.3 或更早版本升级时，请从[官网](https://tokentier.app/?lang=zh-CN#downloads)手动下载安装 v1.6.3.1。旧版无法识别四段版本号。发布页提供 `SHA256SUMS.txt`。升级后，可在「设置 → 关于 → 软件更新」查看后续新版本的变更说明。

## 第一次使用

1. **选择数据源。** 查看项目和会话，勾选「本机智能体与会话」。只关心余额，可以仅勾选「订阅额度与 API 余额」。确认后才开始采集，之后可在「设置 → 数据源管理」中修改。
2. **查看今天的用量。** 打开「看板 → 用量」，将鼠标移到某个小时的柱子上，查看各模型和计费来源的消耗。
3. **找到具体调用。** 例如下午 4 点用量突增，点击「用量明细」进入日志，选择 16 时的柱子，再按项目展开会话，定位对应的请求和回复。

![用量看板示例，按小时查看模型消耗、近半年热力图和用量分布](docs/images/dashboard.png)

*截图使用演示数据。*

## 你想查什么？

| 问题 | 在哪里看 | 能看到什么 |
| --- | --- | --- |
| 哪份套餐可能提前用完？ | [数据洞察 → 额度分析](docs/features.md#额度预测) | 对比 5 小时和每周额度的剩余比例、预计耗尽时间与下次重置时间。样本不足时暂不预测。 |
| 这笔用量算在哪个账号上？ | [日志](docs/features.md#项目与会话) | 按智能体、套餐或订单、模型组合筛选。无法确认来源的记录单独标记为「待归属」。 |
| 订阅和按量付费差多少？ | [数据洞察 → 成本分析](docs/features.md#成本分析) | 比较按天折算的订阅费、可核算的 API 费用和同等用量的 API 官价。等效价格仅供比较。 |
| API 余额还剩多少？ | [套餐与额度](docs/features.md#套餐与额度) | 查询支持的平台，或手填余额、单价和倍率并关联本机用量。手填余额按成功调用估算。 |
| 怎么生成使用报告？ | [数据洞察 → AI 报告](docs/features.md#数据洞察) | 在本机检查汇总数据和提示词，再交给自己选择的智能体生成报告。 |

<details>
<summary>查看额度预测、成本分析和会话截图</summary>

| 额度预测 | 成本分析 |
| --- | --- |
| ![对比多个订阅周期的额度变化和重置时间](docs/images/forecast.png) | ![订阅成本、API 消费与官价对比](docs/images/costs.png) |

![按项目展开会话，查看模型、调用次数和费用](docs/images/projects.png)

</details>

## 不打开主窗口，也能查看额度

macOS 点击顶部浮岛，Windows 点击系统托盘图标。展开套餐即可查看关联智能体的活跃时长、调用次数和 Token 用量。切换到「用量」，可按模型、套餐或智能体查看趋势。

| macOS 顶部浮岛 | Windows 托盘面板预览 |
| :---: | :---: |
| ![macOS 浮岛中的套餐剩余额度和智能体用量](docs/images/macos-island.png) | ![Windows 托盘中的模型用量和热力图](docs/images/windows-tray.png) |

智能体退出后，支持的套餐会保留当前周期上次读取的额度和时间。各智能体的额度占比由本机记录估算，多设备共用账号时可能与实际扣额不同。[查看估算方法](docs/features.md#桌面快捷入口)

## 数据来源与隐私

- **本机记录。** TokenTier 在本机整理用量与会话。只有智能体保存了对话正文并允许读取，才能查看对应消息。未落盘、无权读取或在本地被拒绝且没有有效用量的请求不纳入统计。
- **第三方日志。** Magpie 和 CC Switch 分别授权，只读导入 `usage.jsonl` 和 `cc-switch.db`。匹配成功的调用只计一次。失败、缺少有效用量或疑似重复但无法确认的第三方记录不计入汇总。[去重规则](docs/features.md#如何核对去重结果)
- **在线查询。** 刷新额度、价格和模型列表时会访问相应服务，检查更新时会访问 GitHub。额度查询不会附带会话正文。把报告材料交给云端智能体时，内容可能发送给相应的模型服务。
- **可用范围。** 自动查询取决于客户端和登录状态。MiniMax Code 需要兼容的 `mcode` 和 Node.js，WorkBuddy 目前提供查看指引和手动录入。费用缺失不代表免费，请以供应商账单为准。

[八个中转平台的查询范围](docs/gateway-quotas.md) · [购买记录与余额扣减](docs/features.md#套餐与额度) · [图像、视频和音频计费](docs/media-billing.md)

## 从源码运行

准备 Node.js 22.19+ 或 24、npm、Rust stable 和 Tauri CLI 1.x。macOS 需要 Swift 5.9+，Windows 需要 WebView2 和 Visual Studio C++ 构建工具。

```sh
git clone https://github.com/Dreamfutura-Stephen/TokenTier.git
cd TokenTier/desktop
npm ci --prefix ui
cargo tauri dev
```

在 `desktop` 目录运行 `cargo tauri build` 打包。使用 `npm run dev --prefix ui` 可以单独预览界面，读取本机记录需要桌面端。

[桌面界面](desktop/ui) · [采集与计费](desktop/src-tauri) · [macOS 浮岛](desktop/island-swift) · [Windows 托盘](desktop/island-web) · [官网源码与下载统计](website) · [问题反馈](https://github.com/Dreamfutura-Stephen/TokenTier/issues) · [MIT 许可证](LICENSE)
