import type { RequestLog } from '../usageMetrics'
import type { Catalog } from './types'
import { arkModels, bundledMedia, fixedMedia, mediaFeeds, type MediaRates, type MediaFeed } from './mediaRates.ts'

type Source = MediaFeed | 'xai'
const namespaces: Record<Source, string[]> = {
  openai: ['openai'], xai: ['xai', 'x-ai', 'grok'],
  doubao: ['doubao', 'volcengine', 'ark', 'bytedance'], byteplus: ['byteplus', 'bytedance'],
}

const ids = new Map<string, Source>()
for (const source of mediaFeeds) for (const id of Object.keys(bundledMedia[source])) ids.set(id, source)
for (const source of ['openai', 'xai'] as const) for (const id of Object.keys(fixedMedia[source])) ids.set(id, source)

export function isMediaRequest(log: Pick<RequestLog, 'model' | 'media'>) {
  return !!log.media || /^(?:[^/]+\/)?(?:(?:doubao-|dreamina-|dola-)?seed(?:ance|ream)|grok-imagine|gpt-(?:image|audio|(?:live-)?transcribe|4o-(?:mini-)?(?:transcribe|tts))|whisper-1|tts-1)(?:-|$)/i.test(log.model?.trim())
}

function lookup(name: string, catalog?: Catalog) {
  const key = name.trim().toLowerCase()
  const slash = key.indexOf('/')
  const raw = key.slice(slash + 1)
  const id = Object.hasOwn(arkModels, raw) ? arkModels[raw]
    : raw === 'doubao-seedream-4-0-20260415' ? 'doubao-seedream-4.0'
    : raw.startsWith('gpt-') ? raw.replace(/-\d{4}-\d\d-\d\d$/, '') : raw
  const source = ids.get(id)
  if (!source || (slash >= 0 && !namespaces[source].includes(key.slice(0, slash)))) return
  const rates = source === 'xai' ? fixedMedia.xai[id]
    : catalog?.media?.[source]?.[id] ?? bundledMedia[source][id] ?? fixedMedia.openai[id]
  return { source, rates, id }
}

type Unit = 'videoTokens' | 'image' | 'inputImage' | 'videoSeconds' | 'audioSeconds' | 'characters'
  | 'textIn' | 'textCache' | 'textOut' | 'imageIn' | 'imageCache' | 'imageOut' | 'audioIn' | 'audioOut'
type Term = { unit: Unit; count: number; price: string; divisor: number }

function valid(n: number | null | undefined): n is number {
  return n != null && Number.isSafeInteger(n) && n >= 0
}

// A missing modality cannot be treated as free. Derive it only if the complementary
// count is known or this model has exactly one priced modality on this side.
function split(total: number, text: number | undefined, other: number | undefined, textRate?: string, otherRate?: string) {
  if (text == null && !textRate) text = 0
  if (other == null && !otherRate) other = 0
  if (text == null && other != null) text = total - other
  if (other == null && text != null) other = total - text
  if (!valid(text) || !valid(other) || text + other !== total) return
  return [text, other]
}

function tokenTerms(log: RequestLog, rates: MediaRates): Term[] | undefined {
  const { promptTokens: input, completionTokens: output, media: m = {} } = log
  const read = log.cacheReadTokens ?? 0
  if (log.usageAvailable === false || !valid(input) || !valid(output) || !valid(read) || log.cacheWriteTokens
    || !valid(log.totalTokens) || input + read + output !== log.totalTokens) return
  const image = !!rates.imageOut
  if (image ? m.audioInputTokens || m.audioOutputTokens || m.cachedAudioTokens
    : m.imageInputTokens || m.imageOutputTokens || m.cachedImageTokens) return
  const inKey = image ? 'imageIn' : 'audioIn'
  const outKey = image ? 'imageOut' : 'audioOut'
  const incoming = split(input + read, m.textInputTokens, image ? m.imageInputTokens : m.audioInputTokens, rates.textIn, rates[inKey])
  const outgoing = split(output, m.textOutputTokens, image ? m.imageOutputTokens : m.audioOutputTokens, rates.textOut, rates[outKey])
  if (!incoming || !outgoing || (image && !outgoing[1])) return
  const [text, other] = incoming
  const cached = (image ? m.cachedImageTokens : m.cachedAudioTokens) ?? (!read || !other ? 0 : !text ? read : undefined)
  if (!valid(cached) || cached > read || cached > other || read - cached > text || (!image && read)) return
  const counts: [Unit, number][] = [
    ['textIn', text - (read - cached)], [inKey, other - cached],
    ['textCache', read - cached], ['imageCache', cached], ['textOut', outgoing[0]], [outKey, outgoing[1]],
  ]
  return counts.filter(([, n]) => n > 0).map(([unit, count]) => ({ unit, count, price: rates[unit], divisor: 1_000_000 }))
}

function mediaTerms(log: RequestLog, id: string, rates: MediaRates): Term[] | undefined {
  const m = log.media ?? {}
  const size = m.resolution?.toLowerCase() ?? ''
  if (id.includes('seedance-')) {
    const count = log.completionTokens
    if (log.usageAvailable === false || !valid(count) || !count || !/^(480p|720p|1080p|4k)$/.test(size)
      || (typeof m.hasVideoInput !== 'boolean' && !id.startsWith('seedance-1-'))) return
    return [{ unit: 'videoTokens', count, price: rates[size + (m.hasVideoInput ? 'Video' : '')], divisor: 1_000_000 }]
  }
  if (rates.characters) {
    if (!valid(m.characters)) return
    return [{ unit: 'characters', count: m.characters, price: rates.characters, divisor: 1_000_000 }]
  }
  if (rates.minute) {
    if (m.durationSeconds == null) return
    return [{ unit: 'audioSeconds', count: m.durationSeconds, price: rates.minute, divisor: 60 }]
  }
  if (rates.textIn) return tokenTerms(log, rates)
  const terms: Term[] = []
  if (rates.inputImage) {
    if (!valid(m.inputImages)) return
    if (m.inputImages) terms.push({ unit: 'inputImage', count: m.inputImages, price: rates.inputImage, divisor: 1 })
  }
  if (id.startsWith('grok-imagine-video')) {
    // Reference video inputs incur a separate fee not captured by output duration.
    if (m.hasVideoInput !== false || m.durationSeconds == null || !/^(480p|720p|1080p)$/.test(size)) return
    terms.push({ unit: 'videoSeconds', count: m.durationSeconds, price: rates[size], divisor: 1 })
  } else {
    if (!valid(m.generatedImages) || m.generatedImages === 0) return
    let price = rates.image
    if (rates.low) {
      const dims = /^(\d{1,5})x(\d{1,5})$/.exec(size)
      const pixels = dims && Number(dims[1]) * Number(dims[2])
      if (!pixels || pixels > 8_300_000) return
      price = pixels <= 2_610_000 ? rates.low : pixels <= 4_630_000 ? rates.medium : rates.high
    }
    terms.push({ unit: 'image', count: m.generatedImages, price, divisor: 1 })
  }
  return terms
}

export function quoteMedia(log: RequestLog, catalog?: Catalog) {
  if (log.status && !/^(?:20[01]|success|completed|succeeded|done|ok)$/i.test(log.status)) return
  const match = lookup(log.model ?? '', catalog)
  if (!match) return
  const { source, id, rates } = match
  const terms = mediaTerms(log, id, rates)
  if (!terms?.length || terms.some(t => !t.price || !Number.isFinite(t.count) || t.count <= 0 || t.count > Number.MAX_SAFE_INTEGER)) return
  return { source, currency: source === 'doubao' ? 'CNY' : 'USD', terms }
}
