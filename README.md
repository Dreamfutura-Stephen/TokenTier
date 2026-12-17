# TokenTier

TokenTier 是一款桌面端 AI 智能体用量与额度看板。你可以查看今天各模型消耗的 Token、订阅还剩多少、哪个项目的成本最高，并从图表追溯到具体会话。

[最新版本 v1.2.1](https://github.com/Dreamfutura-Stephen/TokenTier/releases/tag/v1.2.1) · [更新说明](VERSION_1.2.1.md) · [媒体用量接入](docs/media-billing.md) · [MIT 许可证](LICENSE)

## 从哪里开始

- **看板** 默认按小时显示今天的用量。悬停在堆叠柱上查看各模型明细，切到「额度」查看支持的订阅窗口、重置时间和 API 余额。
- **数据洞察** 按模型、供应商、智能体和项目分析用量，对比订阅套餐折算费用、API 调用费用和等效价格。额度分析按周期展示剩余额度与耗尽预测。也可以在本机整理报表数据和提示词，检查后交给自己选择的智能体。
- **日志** 按项目和会话查看本机可读取的对话内容与调用记录。
- **智能体配置** 默认显示已检测到的智能体。需要使用自有 API 时，先在「供应商配置」保存渠道，再回到对应智能体选择供应商或查看手动接入说明。
- **桌面快捷入口** 在 macOS 顶部浮岛或 Windows 托盘查看智能体当前的套餐和额度，切到「用量」查看分模型趋势与热力图。API 渠道支持手动记录余额或额度，记录保存在本机，不会自动扣减。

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
