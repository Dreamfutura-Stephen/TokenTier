# TokenTier 媒体用量接入

在 **看板 → 额度** 查看各渠道今日的图片张数、视频秒数、音频秒数、字符数和实际返回的 Token。**数据洞察 → 成本分析** 按币种汇总等效价格和实际消费。打开 **日志** 中的单条记录，可以展开单价、数量和计算公式。

## 数据来源

先在[数据源管理](features.md#数据源管理)开启本机用量与会话。此项需要用户确认授权，也控制下述媒体文件的读取。

- Codex 和 Claude Code 的本地记录明确包含媒体模型 ID 和用量明细时，沿用对应的智能体来源。
- Magpie 和 CC Switch 可单独授权读取本机调用记录。仅有 Token 总数时，无法推算图片张数、视频分辨率或音频时长。旧版桌面网关已移除，仍使用旧连接的客户端请先[手动迁移](features.md#从旧版网关迁移)。
- 异步视频任务、语音文件等没有直接返回用量的调用，可让调用程序将完成记录追加到用户主目录下的 `~/.tokentier/media/*.jsonl`。在日志或数据洞察的「数据来源」选择 **Media API**。使用 UTF-8 编码，每行一个 JSON 对象，以换行符结束。桌面端随本机用量定期扫描。
- 同一任务使用稳定的供应商名和任务 ID。多次轮询结果只计一次，后续可以用同一 ID 补录实际账单。若本机日志或第三方数据源已记录同一任务，请勿重复导入，跨来源的媒体任务可能无法自动匹配。TokenTier 不会轮询生成任务，也无法直接看到其他应用内未写入日志的消费。

## 最小样例

以下是虚构的调用记录，便于对接时验证格式。接入时使用任务自己的 ID 和完成时间。时间支持 Unix 秒或带时区的 ISO 8601 字符串。

```jsonl
{"id":"v-1","timestamp":"2026-12-16T11:00:00+08:00","provider":"Volcengine","model":"doubao-seedance-2-0-260128","usage":{"completion_tokens":108000},"media":{"resolution":"720p","hasVideoInput":false,"durationSeconds":5},"billed_amount":"4.20","billed_currency":"CNY"}
{"id":"i-1","timestamp":"2026-12-16T11:01:00+08:00","provider":"OpenAI","model":"gpt-image-2","usage":{"input_tokens":300,"output_tokens":3000,"input_tokens_details":{"text_tokens":80,"image_tokens":220}},"media":{"generatedImages":2}}
{"id":"i-2","timestamp":"2026-12-16T11:02:00+08:00","provider":"BytePlus","model":"seedream-4-5-251128","usage":{"generated_images":3}}
{"id":"a-1","timestamp":"2026-12-16T11:03:00+08:00","provider":"OpenAI","model":"whisper-1","media":{"durationSeconds":90}}
{"id":"a-2","timestamp":"2026-12-16T11:04:00+08:00","provider":"OpenAI","model":"tts-1-hd","media":{"characters":5000}}
```

建议只写入计量字段，省去密钥、提示词、媒体内容和下载地址。也可把供应商返回的 JSON 放在 `response` 内，保留外层 `id`、`provider`、`timestamp`、`model` 和必要的 `media` 补充字段。生成任务应写入最终成功结果。未完成、失败或只有请求数量的任务无法确定最终用量。

## 计量规则

| 类型 | 计价依据 |
| --- | --- |
| Seedance | 采用 `usage.completion_tokens`，按模型、输出分辨率和是否输入视频选价。火山方舟与 BytePlus 使用各自的模型 ID 和币种。仅有成片时长无法精确计算费用。 |
| GPT Image | 按文本输入、图片输入、缓存和图片输出 Token 分别计算。混合输入存在缓存时需要提供 `media.cachedImageTokens`。输出张数仅用于展示。 |
| Seedream | 按成功输出的张数计价。5.5 还需要 `media.inputImages` 和统一的输出尺寸，例如 `2048x2048`。混合尺寸缺少逐张明细时不估算。 |
| Grok Imagine | 图片按输入和输出张数计算。视频按输出分辨率、秒数及输入图张数计算，需要明确 `inputImages` 和 `hasVideoInput`。包含视频输入的任务暂不估价。 |
| Whisper、GPT Transcribe、TTS-1 | 时长模型用秒数除以 60 后按分钟计价。TTS-1 系列按可计费字符数计算。 |
| GPT Audio、GPT-4o Transcribe、GPT-4o mini TTS | 使用各自的文本和音频 Token。混合输入或输出需提供 `audio_tokens` 等明细，不再叠加时长估算。[转写接口](https://developers.openai.com/api/reference/resources/audio/subresources/transcriptions/methods/create/) 的 `input_token_details` 和 [图片接口](https://developers.openai.com/api/reference/resources/images/methods/generate) 的 `input_tokens_details` 均可识别。 |

**等效价格**采用标准在线价，文本和媒体 Token 单价按每百万个计算。每 24 小时检查 [OpenAI](https://developers.openai.com/api/docs/pricing/)、[火山方舟](https://docs.volcengine.com/docs/ark/model-pricing) 和 [BytePlus](https://docs.byteplus.com/en/docs/ModelArk/model-pricing) 的公开价表。异常时保留最近一次有效价格。旧版 [GPT Image](https://developers.openai.com/api/docs/models/gpt-image-1)、Grok Imagine 的[图片](https://docs.grok.com/developers/models/grok-imagine-image)和[视频](https://docs.grok.com/developers/models/grok-imagine-video)采用内置价格。历史等效价格随价表更新，未包含专属优惠、批量折扣和附加服务费。

**实际消费**使用记录中明确提供的 API 账单金额或按账号规则折算的实际扣点。TokenTier 不会根据媒体任务 ID 向供应商拉取账单，也不会把第三方估算当作实付。导入记录默认按 API 归类，可用 `plan_type` 声明订阅等其他方式。账单金额应填写十进制字符串，币种用三个大写字母表示。剩余额度依赖渠道提供的余额或配额数据，不能从等效价格反推。
