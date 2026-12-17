# TokenTier

TokenTier 在本机汇总 AI 智能体的 Token 用量、订阅额度和 API 费用。你可以查看哪些智能体正在共用一份额度，也可以从用量高峰追溯到具体项目和会话。

[最新版本 v1.2.2](https://github.com/Dreamfutura-Stephen/TokenTier/releases/tag/v1.2.2) · [核心功能图解](docs/features.md) · [从源码运行](#从源码运行) · [更新说明](VERSION_1.2.2.md) · [MIT 许可证](LICENSE)

![用量看板，按小时展示四个模型的 Token 用量、近六个月热力图与模型占比](docs/images/dashboard.png)

看板默认按小时展示今天的用量。把鼠标移到柱子上即可查看每个模型的消耗，切换到「项目」可以找出用量最高的项目。

## 哪些智能体正在使用这份额度？

在 macOS 打开顶部浮岛，在 Windows 点击托盘图标。每份订阅或 API 渠道下方都会列出正在使用它的智能体。下图中，Claude Code 和 Cursor 共用一个 API 渠道，Codex 使用 ChatGPT Pro 订阅。

| macOS 顶部浮岛 | Windows 托盘面板 |
| :---: | :---: |
| ![macOS 浮岛上的 DeepSeek API 余额、ChatGPT Pro 周额度及对应智能体](docs/images/macos-island.png) | ![Windows 托盘面板中的 Anthropic API 余额、订阅重置时间和当前调用](docs/images/windows-tray.png) |

「请求中」表示网关请求仍在进行，「任务中」表示本机检测到尚未结束的任务。仅打开应用不会计入正在调用。切到「用量」可查看分模型趋势和热力图。

## 核心功能

| [订阅额度与 API 余额](docs/features.md#剩余额度) | [额度耗尽预测](docs/features.md#额度预测) |
| --- | --- |
| ![按账号查看订阅周期和 API 余额](docs/images/quotas.png) | ![对比多份订阅的剩余趋势和预计耗尽时间](docs/images/forecast.png) |
| 分开查看 5 小时、每周等周期的剩余比例、重置时间和各 API 渠道的余额。 | 对照消耗速度和下次重置时间，判断哪份额度可能提前用完。 |
| **[订阅与 API 成本](docs/features.md#成本分析)** | **[项目与会话日志](docs/features.md#项目与会话)** |
| ![套餐折算成本与 API 调用费用对比](docs/images/costs.png) | ![按项目展开会话，查看模型、费用和 Token 构成](docs/images/projects.png) |
| 按所选日期折算订阅月费，单列 API 调用费用，并与相同用量的 API 等效价格比较。 | 展开项目查看各次会话，定位一条调用对应的消息、模型和费用。 |

[查看智能体配置](docs/features.md#智能体配置) · [查看数据洞察与 AI 报告说明](docs/features.md#数据洞察) · [接入图像、视频和音频用量](docs/media-billing.md)

> 截图使用虚构的演示数据。Windows 托盘图展示的是面板预览。当前版本提供源码。

## 数据范围与隐私

支持的智能体可直接从本机日志统计用量，无需接入网关。未记录、无权读取或在本地被拒绝的请求可能不在统计范围内。等效价格按参考单价估算，实际消费以服务商账单为准。

自动查询额度取决于客户端版本、登录状态和供应商接口。MiniMax Code 需要兼容的 `mcode` 和 Node.js。WorkBuddy 目前提供查看指引和手动录入。未获取到额度时，界面会提示原因或下一步操作。

用量汇总与报告准备在本机完成。查询在线额度、更新价格或使用网关时会访问相应服务。将报告交给自己的智能体后，数据处理方式取决于该智能体和模型服务的配置。分享日志或截图前，请检查其中的项目路径、对话内容和账号信息。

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
| [desktop/src-tauri](desktop/src-tauri) | Rust 本机采集、额度查询、计价与可选网关 |
| [desktop/island-swift](desktop/island-swift) | macOS 原生浮岛 |
| [desktop/island-web](desktop/island-web) | Windows 托盘面板等 WebView 界面 |
| [backend](backend) | 独立 Go 服务 |
| [docs](docs) | 接入说明、调研记录和历史设计 |

仓库保留了早期 [TokenNet 设计](docs/archive/TokenNet-README.md)、原型及部分规划文档。当前桌面端功能以本页和版本说明为准。
