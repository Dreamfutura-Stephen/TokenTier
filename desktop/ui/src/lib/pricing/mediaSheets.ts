import type { MediaFeed, MediaSheet } from './mediaRates'

// Read the unit headings and prices together. A changed table must not replace
// the last usable sheet with batch prices or another unit of measurement.
function table(section: string | undefined, columns: string) {
  const [header, divider, ...rows] = (section ?? '').trim().split(/\n\s*\n/)[0].split('\n').map(line =>
    line.startsWith('|') && line.endsWith('|') ? line.slice(1, -1).split('|').map(cell => cell.trim()) : [])
  if (header.join('|') !== columns || divider?.length !== header.length || !divider.every(cell => /^-+$/.test(cell))
    || !rows.length || rows.some(row => row.length !== header.length)) throw Error('Unexpected media table')
  return rows
}

function put(sheet: MediaSheet, id: string, key: string, cell: string, currency = '$') {
  const rate = cell.slice(currency.length)
  if (!cell.startsWith(currency) || !/^\d{1,6}(?:\.\d{1,10})?$/.test(rate) || Number(rate) <= 0
    || sheet[id]?.[key] !== undefined) throw Error('Invalid or duplicate media rate')
  sheet[id] ??= {}
  sheet[id][key] = rate
}

function openAI(text: string) {
  const sheet: MediaSheet = {}
  if (!text.includes('Prices per 1M tokens unless noted.')) return {}
  const images = text.split('<a id="image-generation"></a>')[1]?.split('<a id=')[0]
  const standard = images?.split(/^Standard\s+### Grouped Pricing Table data$/m)[1]
  for (const [id, kind, input, output, cached] of table(standard, 'Model|Modality|Input|Output|Cached input')) {
    if (!/^gpt-image-2(?:\.[56]-[a-z0-9-]+)?$/.test(id)) continue
    if (kind === 'Image') {
      put(sheet, id, 'imageIn', input)
      put(sheet, id, 'imageOut', output)
      put(sheet, id, 'imageCache', cached)
    } else if (kind === 'Text' && output === '-') {
      put(sheet, id, 'textIn', input)
      put(sheet, id, 'textCache', cached)
    } else return {}
  }

  const audio = text.split('<a id="transcription-and-speech"></a>')[1]?.split('<a id=')[0]
    .split('### Grouped Pricing Table data')
  const speech = table(audio?.[1], 'Model|Use case|Audio input|Text input|Text output|Estimated cost')
  for (const [id, , audioIn, textIn, textOut, estimate] of speech) {
    if (/^gpt-4o-(?:mini-)?transcribe(?:-diarize)?$/.test(id)) {
      put(sheet, id, 'audioIn', audioIn)
      put(sheet, id, 'textIn', textIn)
      put(sheet, id, 'textOut', textOut)
    } else if (['Whisper', 'gpt-transcribe', 'gpt-live-transcribe'].includes(id)) {
      // Use the minute column only for duration-priced models.
      if (![audioIn, textIn, textOut].every(cell => cell === '-') || !estimate.endsWith(' / minute')) return {}
      put(sheet, id === 'Whisper' ? 'whisper-1' : id, 'minute', estimate.slice(0, -' / minute'.length))
    }
  }
  for (const [id, kind, input, output] of table(audio?.[2], 'Model|Modality|Input|Output|Estimated cost')) {
    if (id === 'tts-1' || id === 'tts-1-hd') {
      if (kind !== 'Text' || output !== '-' || !input.endsWith(' / 1M characters')) return {}
      put(sheet, id, 'characters', input.slice(0, -' / 1M characters'.length))
    } else if (/^gpt-audio(?:-[a-z0-9.-]+)?$/.test(id) || id === 'gpt-4o-mini-tts') {
      if (kind !== 'Text' && kind !== 'Audio') return {}
      const key = kind.toLowerCase()
      if (input !== '-') put(sheet, id, key + 'In', input)
      if (output !== '-') put(sheet, id, key + 'Out', output)
    }
  }
  return sheet
}

function bytePlus(text: string) {
  const embedded = /"MDContent":("(?:[^"\\]|\\.)*")/.exec(text)?.[1]
  if (!embedded) return {}
  const markdown = clean(JSON.parse(embedded))
  if (!markdown.includes('Token prices are **USD per million tokens**')
    || !markdown.includes('Image generation prices are **per image**')) return {}
  const sheet: MediaSheet = {}
  const video = markdown.split('## Video generation models\n')[1]?.split('### Billing rules')[0]
  for (const [label, suffix] of [['without', ''], ['with', 'Video']]) {
    const body = video?.split('**Input ' + label + ' video**\n')[1]
    const [sizes, ...rows] = table(body, 'Model|Online inference||||Offline inference')
    if (sizes.join('|') !== '|480p|720p|1080p|4K|') return {}
    for (const [id, ...rates] of rows) {
      if (!/^(?:dreamina-)?seedance-[a-z0-9-]+$/.test(id)) continue
      for (let i = 0; i < 4; i++) {
        if (rates[i] !== 'Not supported') put(sheet, id, sizes[i + 1].toLowerCase() + suffix, rates[i])
      }
    }
  }
  const images = markdown.split('## Image generation models\n')[1]?.split('### Pricing\n')[1]
  for (const [label, input, output] of table(images, 'Model ID|Input image|Output image')) {
    const id = /^\x60((?:dola-)?seedream-[a-z0-9-]+)\x60$/.exec(label)?.[1]
    if (id && input === 'Free') put(sheet, id, 'image', output)
  }
  return sheet
}

function clean(markdown: string) {
  return markdown.replaceAll('\r', '').replaceAll('\\-', '-').replaceAll('<br>', '')
}

function doubao(markdown: string) {
  const sheet: MediaSheet = {}
  const video = markdown.split('## 按 token 单价\n')[1]?.split('### 计费单价\n')[1]
  const columns = '模型|输出视频分辨率|在线推理单价输入不含视频元/M token|在线推理单价输入包含视频元/M token'
  let model = ''
  for (const [label, size, standard, videoInput] of table(video, columns)) {
    if (label) model = label.toLowerCase()
    if (!/^doubao-seedance-[a-z0-9.-]+$/.test(model)) return {}
    for (const key of size.toLowerCase().split('、')) {
      if (!['480p', '720p', '1080p', '4k'].includes(key)) return {}
      put(sheet, model, key, standard, '')
      put(sheet, model, key + 'Video', videoInput, '')
    }
  }
  const images = markdown.split('# 图片生成模型\n')[1]?.split('## 计费单价\n')[1]
  for (const [name, input, output] of table(images, '模型名称|输入图单价元/张|输出图单价元/张')) {
    const id = name.toLowerCase()
    if (!/^doubao-seedream-[a-z0-9.-]+$/.test(id)) continue
    if (input === '免费') put(sheet, id, 'image', output, '')
    else if (id === 'doubao-seedream-5.5') {
      const tiers = /^\* P ≤ 2\.61M：([\d.]+)\* 2\.61M < P ≤ 4\.63M：([\d.]+)\* 4\.63M < P ≤ 8\.30M：([\d.]+)$/.exec(output)
      if (!tiers) return {}
      put(sheet, id, 'inputImage', input, '')
      put(sheet, id, 'low', tiers[1], '')
      put(sheet, id, 'medium', tiers[2], '')
      put(sheet, id, 'high', tiers[3], '')
    }
  }
  return sheet
}

export function parseMediaSheet(source: MediaFeed, text: string): MediaSheet {
  try {
    if (source === 'byteplus') return bytePlus(text)
    return source === 'openai' ? openAI(text.replaceAll('\r', '')) : doubao(clean(text))
  } catch {
    return {}
  }
}
