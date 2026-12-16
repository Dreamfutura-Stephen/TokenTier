import test from 'node:test'
import assert from 'node:assert/strict'
import { parseMediaSheet } from '../src/lib/pricing/mediaSheets.ts'

const imageTable = [
  '### Grouped Pricing Table data', '',
  '| Model | Modality | Input | Output | Cached input |', '| --- | --- | --- | --- | --- |',
  '| gpt-image-2 | Image | $8 | $30 | $2 |', '| gpt-image-2 | Text | $5 | - | $1.25 |',
].join('\n')

const openAI = [
  'Prices per 1M tokens unless noted.', '<a id="image-generation"></a>', 'Standard', imageTable,
  'Batch', imageTable.replace('$8', '$4'), '<a id="transcription-and-speech"></a>',
  '### Grouped Pricing Table data', [
    '| Model | Use case | Audio input | Text input | Text output | Estimated cost |', '|---|---|---|---|---|---|',
    '| Whisper | Transcription | - | - | - | $0.006 / minute |',
    '| gpt-4o-transcribe | Transcription | $6 | $2.5 | $10 | $0.006 / minute |',
  ].join('\n'), '### Grouped Pricing Table data', [
    '| Model | Modality | Input | Output | Estimated cost |', '|---|---|---|---|---|',
    '| gpt-audio-mini | Audio | $10 | $20 | - |', '| gpt-audio-mini | Text | $0.60 | $2.40 | - |',
    '| gpt-4o-mini-tts | Audio | - | $12 | - |', '| gpt-4o-mini-tts | Text | $0.60 | - | - |',
    '| tts-1 | Text | $15 / 1M characters | - | - |',
  ].join('\n'),
].join('\n\n')

test('OpenAI selects standard modality prices and excludes per-minute estimates on token-priced models', () => {
  const result = parseMediaSheet('openai', openAI)
  assert.deepEqual(result['gpt-image-2'], { textIn: '5', imageIn: '8', imageOut: '30', imageCache: '2', textCache: '1.25' })
  assert.deepEqual(result['gpt-4o-transcribe'], { audioIn: '6', textIn: '2.5', textOut: '10' })
  assert.deepEqual(result['whisper-1'], { minute: '0.006' })
  assert.deepEqual(result['gpt-audio-mini'], { audioIn: '10', audioOut: '20', textIn: '0.60', textOut: '2.40' })
  assert.deepEqual(result['gpt-4o-mini-tts'], { textIn: '0.60', audioOut: '12' })
  assert.deepEqual(result['tts-1'], { characters: '15' })
})

test('changing a modality, a unit, or a price invalidates OpenAI updates', () => {
  for (const [from, to] of [
    ['1M tokens', '1K tokens'], ['Standard', 'Priority'], ['Cached input', 'Other output'],
    ['1M characters', '1K characters'], ['/ minute', '/ second'], ['Audio input', 'Image input'],
    ['$30', '$0'], ['$8', '$-8'], ['$15', '€15'], ['| gpt-image-2 | Text', '| gpt-image-2 | Image'],
  ]) assert.deepEqual(parseMediaSheet('openai', openAI.replace(from, to)), {}, from)
})

const seedance = [
  '|Model |<br>Online inference<br> ||||<br>Offline inference<br> |', '|---|---|---|---|---|---|',
  '| |<br>480p<br> |<br>720p<br> |<br>1080p<br> |<br>4K<br> | |',
  '|dreamina\\-seedance\\-2\\-0\\-260128 |$7 |$7 |$7.7 |$4 |$2 |',
].join('\n')

function bytePlus(source) {
  return parseMediaSheet('byteplus', JSON.stringify({MDContent: source}))
}

const international = [
  'Token prices are **USD per million tokens**.', 'Image generation prices are **per image**.',
  '## Video generation models', '**Input without video**', seedance,
  '**Input with video**', seedance.replaceAll('$7', '$3').replace('$4', 'Not supported'),
  '### Billing rules', '**Input without video**', seedance.replaceAll('$7', '$100'),
  '## Image generation models', '### Pricing', [
    '|Model ID |Input image |Output image |', '|---|---|---|',
    '|`seedream-4-5-251128` |Free |$0.04 |', '|`dola-seedream-5-0-pro-260628` |$0.10 |$0.20 |',
  ].join('\n'),
].join('\n\n')

test('BytePlus reads online resolution bands from the embedded table only, and skips tiered image models', () => {
  assert.deepEqual(bytePlus(international), {
    'dreamina-seedance-2-0-260128': {
      '480p': '7', '720p': '7', '1080p': '7.7', '4k': '4', '480pVideo': '3', '720pVideo': '3', '1080pVideo': '3.7',
    },
    'seedream-4-5-251128': { image: '0.04' },
  })
  for (const [from, to] of [
    ['million', 'thousand'], ['per image', 'per token'], ['Online', 'Offline'], ['1080p', '720p'],
    ['Input with video', 'Input with audio'], ['$0.04', '$-0.04'],
  ]) assert.deepEqual(bytePlus(international.replace(from, to)), {}, from)
  assert.deepEqual(parseMediaSheet('byteplus', international), {})
})

const doubao = [
  '## 按 token 单价', '### 计费单价', [
    '|模型 |输出视频分辨率 |在线推理单价<br>输入不含视频<br>元/M token |在线推理单价<br>输入包含视频<br>元/M token |',
    '|---|---|---|---|', '|Doubao\\-Seedance\\-2.0 |480p、720p |46 |28 |', '||1080p |51 |31 |',
  ].join('\n'), '# 图片生成模型', '## 计费单价', [
    '|模型名称 |输入图单价<br>元/张 |输出图单价<br>元/张 |', '|---|---|---|',
    '|Doubao-Seedream-5.5 |0.05 |* P ≤ 2.61M：0.13<br>* 2.61M < P ≤ 4.63M：0.23<br>* 4.63M < P ≤ 8.30M：0.52 |',
    '|Doubao-Seedream-4.0 |免费 |0.20 |',
  ].join('\n'),
].join('\n\n')

test('Doubao keeps CNY input conditions, combined bands, price per output and exact image pixel thresholds', () => {
  assert.deepEqual(parseMediaSheet('doubao', doubao), {
    'doubao-seedance-2.0': {
      '480p': '46', '720p': '46', '1080p': '51', '480pVideo': '28', '720pVideo': '28', '1080pVideo': '31',
    },
    'doubao-seedream-5.5': { inputImage: '0.05', low: '0.13', medium: '0.23', high: '0.52' },
    'doubao-seedream-4.0': { image: '0.20' },
  })
  for (const [from, to] of [
    ['元/M token', '元/K token'], ['输入不含视频', '输入包含视频'], ['1080p', '720p'],
    ['2.61M', '2.00M'], ['元/张', '元/次'], ['0.20', '0.00'],
  ]) assert.deepEqual(parseMediaSheet('doubao', doubao.replace(from, to)), {}, from)
})
