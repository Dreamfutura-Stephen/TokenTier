# TokenTier

TokenTier 根据你授权的数据源，在本机汇总 AI 智能体的 Token 用量、订阅额度和可核算的 API 费用。你可以从用量高峰追溯到具体项目、会话和调用记录。

[官网](https://tokentier.app/) · [下载 v1.3.2](https://github.com/Dreamfutura-Stephen/TokenTier/releases/tag/v1.3.2) · [核心功能图解](docs/features.md) · [从源码运行](#从源码运行) · [更新说明](VERSION_1.3.2.md) · [MIT 许可证](LICENSE)

> **升级提醒**　v1.3.0 已移除内置网关，曾将智能体指向 `127.0.0.1:18080` 的用户请先[手动迁移连接](docs/features.md#从旧版网关迁移)。

## 第一次使用

首次启动可按需授权，也可跳过，之后随时在「设置 → 数据源管理」中调整。首次引导预选本机智能体与会话、订阅额度与 API 余额，确认授权后才开始采集。

| 数据源 | 开启后可以查看 |
| --- | --- |
| 本机用量与会话 | 检测本机智能体，汇总支持的日志，按项目查看已保存的会话正文 |
| 订阅与额度 | 查看可获取的套餐、剩余额度及重置时间，刷新时可能联网查询供应商 |
| Magpie | 只读导入本机 `usage.jsonl` 中的调用记录 |
| CC Switch | 只读导入本机 `cc-switch.db` 中的逐次请求记录 |

只想统计 Token，可以只开本机用量。使用 Magpie 或 CC Switch 时可另开相应数据源。同一调用匹配成功后只计一次，失败、缺少用量或重复关系不明确的第三方记录不计入汇总。[查看读取路径和去重规则](docs/features.md#数据源管理)

## 用量看板

![用量看板，按小时展示四个模型的 Token 用量、近六个月热力图与模型占比](docs/images/dashboard.png)

看板默认按小时展示今天的用量。同一模型的订阅、官方 API 和中转站用量分色显示，悬停可查看明细，切换到「项目」可以找出用量最高的项目。

## 供应商与 API 余额

同一套餐的 5 小时和每周额度并排显示。手动填写 API 余额后，在「关联本机用量」选择智能体和供应商。TokenTier 会根据成功调用、当时生效的单价和倍率估算余额，优先使用记录里的实际扣费。

在「供应商列表 → API 额度与费率」点击「查询中转站额度」。查询只更新额度，密钥不会保存。支持 New API、One API、One Hub、Done Hub、Sub2API、LiteLLM、OpenRouter 和 Vercel AI Gateway。[网关接入与额度说明](docs/gateway-quotas.md)

![供应商列表演示，展示多周期额度、按调用扣减的余额和购买记录](docs/images/providers.png)

点击「获取订单」可通过本机阿里云 CLI 查询百炼预付订单，核对后勾选导入。其他供应商可导入 CSV 或手动记录。[查看扣减与订单规则](docs/features.md#供应商列表)

## 从桌面查看额度和近期活动

在 macOS 打开顶部浮岛，在 Windows 点击托盘图标，查看已授权的套餐和 API 余额。关闭智能体后，仍可查看当前周期内上次读取的订阅额度及读取时间。能确认额度归属时，面板会列出相关智能体。

| macOS 顶部浮岛 | Windows 托盘面板 |
| :---: | :---: |
| ![macOS 浮岛上的 DeepSeek API 余额、ChatGPT Pro 周额度及对应智能体](docs/images/macos-island.png) | ![Windows 托盘面板中的 Anthropic API 余额、订阅重置时间和当前调用](docs/images/windows-tray.png) |

本机任务可能正在等待工具执行，不能据此推断实时扣费。切到「用量」可查看分模型趋势和热力图。

## 核心功能

| [订阅额度与 API 余额](docs/features.md#剩余额度) | [额度耗尽预测](docs/features.md#额度预测) |
| --- | --- |
| ![按账号查看订阅周期和 API 余额](docs/images/quotas.png) | ![对比多份订阅的剩余趋势和预计耗尽时间](docs/images/forecast.png) |
| 分开查看 5 小时、每周等周期的剩余比例、重置时间和各 API 渠道的余额。 | 对照消耗速度和下次重置时间，判断哪份额度可能提前用完。 |
| **[订阅与 API 成本](docs/features.md#成本分析)** | **[项目与会话日志](docs/features.md#项目与会话)** |
| ![套餐折算成本与 API 调用费用对比](docs/images/costs.png) | ![按项目展开会话，查看模型、费用和 Token 构成](docs/images/projects.png) |
| 按所选日期折算订阅月费，单列有计费依据的 API 费用，并与相同用量的 API 等效价格比较。 | 展开项目查看各次会话，定位一条调用对应的消息、模型和费用。 |

[查看智能体配置](docs/features.md#智能体配置) · [查看数据洞察与 AI 报告说明](docs/features.md#数据洞察) · [接入图像、视频和音频用量](docs/media-billing.md)

> 截图使用虚构的演示数据。Windows 托盘图为面板预览，部分旧版截图中的网关状态和「请求中」标签已移除。

## 数据范围与隐私

未记录、无权读取或在本地被拒绝且没有有效用量的请求不纳入统计。Magpie 和 CC Switch 的费用估计不会作为实付金额。TokenTier 不会自动拉取完整 API 账单，等效价格只供比较，结算金额请以供应商账单为准。

自动查询额度取决于客户端版本、登录状态和供应商接口。MiniMax Code 需要兼容的 `mcode` 和 Node.js。WorkBuddy 目前提供查看指引和手动录入。未获取到额度时，界面会提示原因或下一步操作。

用量汇总与报告准备在本机完成。在线额度刷新、价格更新或主动查询供应商余额、模型列表时会访问相应服务。将报告交给自己的智能体后，数据处理方式取决于该智能体和模型服务的配置。分享日志或截图前，请检查其中的项目路径、对话内容和账号信息。

## 从源码运行

安装 Node.js 22.19+ 或 24、npm、Rust stable 和 Tauri CLI 1.x，并准备对应平台的桌面构建环境。macOS 浮岛需要 macOS 13+ 和 Swift 5.9+，Windows 需要 WebView2 和 Visual Studio C++ 构建工具。

```sh
git clone https://github.com/Dreamfutura-Stephen/TokenTier.git
cd TokenTier/desktop
npm ci --prefix ui
cargo tauri dev
```

在 `desktop` 目录运行 `cargo tauri build` 构建桌面端。仅运行 `npm run dev --prefix ui` 可以预览界面，读取本机用量和额度需要桌面端。

## 项目结构

| 目录 | 内容 |
| --- | --- |
| [desktop/ui](desktop/ui) | React、TypeScript 界面和前端测试 |
| [desktop/src-tauri](desktop/src-tauri) | Rust 本机采集、跨来源去重、额度查询与计价 |
| [desktop/island-swift](desktop/island-swift) | macOS 原生浮岛 |
| [desktop/island-web](desktop/island-web) | Windows 托盘面板等 WebView 界面 |
| [backend](backend) | 独立 Go 服务 |
| [docs](docs) | 接入说明、调研记录和历史设计 |

仓库保留了早期 [TokenNet 设计](docs/archive/TokenNet-README.md)、原型及部分规划文档。当前桌面端功能以本页和版本说明为准。
