# TokenTier v1.2.2

2026 年 12 月 17 日发布。打开 macOS 浮岛或 Windows 托盘，现在可以直接看到每份额度还剩多少、哪些智能体正在使用它。

[查看完整功能图解](https://github.com/Dreamfutura-Stephen/TokenTier/blob/v1.2.2/docs/features.md) · [查看本次代码变更](https://github.com/Dreamfutura-Stephen/TokenTier/compare/v1.2.1...v1.2.2)

## 按套餐和 API 渠道查看额度

- 订阅卡片显示已识别的套餐等级，例如 ChatGPT Pro、MiniMax Build。同一套餐的 5 小时、每周等额度和重置时间放在一起。
- 已配置的 API 渠道优先展示额度。即使尚未关联智能体，也能查看已记录的余额和上限，或通过「配置额度或金额」在本机更新。手动记录不会自动扣减。
- 「正在调用」移到对应额度下方。同一渠道有多个智能体在使用时，名单集中展示。没有进行中的调用时，卡片自动收起这部分。

![演示数据，Claude Code 与 Cursor 共用 DeepSeek API，Codex 使用 ChatGPT Pro](https://raw.githubusercontent.com/Dreamfutura-Stephen/TokenTier/v1.2.2/docs/images/macos-island.png)

## 区分进行中的调用和近期活动

- 「请求中」跟踪网关请求，包含流式响应。「任务中」根据本机任务状态识别 Codex 和 macOS 上受支持的 MiniMax Code 任务。仅打开应用不会显示为正在调用。
- 「近 5 分钟」与当前调用分开展示。无法确认归属的调用标为「未匹配额度」，避免把它计到其他套餐或同名渠道。

## 新增图文说明

仓库首页与功能图解新增 10 张演示截图，介绍用量看板、订阅与 API 额度、成本对比、额度预测、项目会话、智能体配置和桌面快捷入口。

本版本提供源码。截图均使用演示数据。Windows 托盘为面板预览，尚未在 Windows 真机验证。
