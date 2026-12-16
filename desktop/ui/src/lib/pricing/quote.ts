import { isMediaRequest, quoteMedia } from './media.ts'
import { modelFamilies, vendors, type Catalog, type Rates, type Vendor } from './types.ts'
import type { RequestLog } from '../usageMetrics'
import { bundled } from './bundled.ts'
import { isDeepSeekPeak } from './deepseek.ts'

const namespaces: Record<Vendor, readonly string[]> = {
  openai: ['openai'], anthropic: ['anthropic'], google: ['google', 'models'], deepseek: ['deepseek'],
  zai: ['zai', 'z.ai', 'z-ai', 'zhipu', 'zhipuai', 'glm', 'bigmodel'], minimax: ['minimax'],
  moonshot: ['moonshot', 'moonshotai', 'kimi'], qwen: ['qwen', 'alibaba', 'dashscope'],
  xai: ['xai', 'x-ai', 'grok'], mistral: ['mistral', 'mistralai'], byteplus: ['byteplus', 'bytedance'],
}

// Only aliases explicitly published on the model cards. Prefer an exact live ID.
const aliases: Record<string, string> = {
  'grok-4.7-latest': 'grok-4.7', 'grok-4.6-latest': 'grok-4.6',
  'grok-4.5-latest': 'grok-4.5', 'grok-4.3-latest': 'grok-4.3',
  'mistral-large-4': 'mistral-large-4-0', 'mistral-large-latest': 'mistral-large-4-0',
  'mistral-large': 'mistral-large-4-0', 'mistral-small-2603': 'mistral-small-4-0-26-03',
  'mistral-small-latest': 'mistral-small-4-0-26-03',
  'ministral-3b-2512': 'ministral-3-3b-25-12', 'ministral-3b-latest': 'ministral-3-3b-25-12',
  'ministral-8b-2512': 'ministral-3-8b-25-12', 'ministral-8b-latest': 'ministral-3-8b-25-12',
  'ministral-14b-2512': 'ministral-3-14b-25-12', 'ministral-14b-latest': 'ministral-3-14b-25-12',
}

// Never infer a model from the agent, subscription, account or a substring.
function modelKey(model: string): [Vendor, string] | undefined {
  const key = model.trim().toLowerCase()
  const slash = key.indexOf('/')
  const id = key.slice(slash + 1)
  const source = vendors.find(v => modelFamilies[v].test(id))
  if (!source || (slash >= 0 && !namespaces[source].includes(key.slice(0, slash)))) return
  return [source, source === 'anthropic' ? id.replace(/(\d)\.(\d)/, '$1-$2') : id]
}

export function findModel(modelName: string, catalog: Catalog = bundled) {
  const key = modelKey(modelName ?? '')
  if (!key) return
  const [source, id] = key
  const sheet = catalog[source]
  const model = sheet[id] ?? sheet[aliases[id]] ?? (source === 'openai' ? sheet[id.replace(/-\d{4}-\d\d-\d\d$/, '')]
    : source === 'anthropic' ? sheet[id.replace(/-\d{8}$/, '')] : undefined)
  if (model) return { source, model }
}

// RequestLog counters are disjoint. Context includes cached input, never output.
// Media SKUs have their own units, currencies and modality breakdowns.
export function quote(log: RequestLog, catalog: Catalog = bundled) {
  if (isMediaRequest(log)) return quoteMedia(log, catalog)
  // A local MiniMax Code route qualifies the display name, not the public DeepSeek SKU.
  const routed = log.agentType === 'minimax' && log.provider === 'minimax' && log.channelId == null
    && log.eventId?.startsWith('minimax:') && /^minimax\/deepseek-[^/]+$/i.test(log.model)
  const match = findModel(routed ? log.model.slice('minimax/'.length) : log.model, catalog)
  if (!match || log.usageAvailable === false || log.promptTokens == null || log.completionTokens == null) return
  const { source, model } = match

  const input = log.promptTokens, output = log.completionTokens
  const read = log.cacheReadTokens ?? 0
  const write = log.cacheWriteTokens ?? 0
  const extended = log.cacheWriteLongTokens ?? 0
  if (![input, output, read, write, extended, log.totalTokens].every(n => Number.isSafeInteger(n) && n >= 0)
    || extended > write || input + read + write + output !== log.totalTokens) return

  let rates: Rates = model
  const context = input + read + write
  if (model.long && context > model.above!) rates = model.long
  if (model.tiers) {
    for (const tier of model.tiers) {
      if (context <= tier.above) break
      rates = tier
    }
  }
  if (model.peak) {
    if (!Number.isFinite(log.timestampSecs) || log.timestampSecs <= 0) return
    if (isDeepSeekPeak(log.timestampSecs)) rates = model.peak
  }
  // DeepSeek bills fresh cache entries as cache misses. If no duration is
  // recorded, a separately reported write uses the standard short duration.
  const writeRate = source === 'deepseek' ? rates.input : rates.write
  // For Qwen a reported cache creation identifies explicit caching. A read
  // alone doesn't distinguish it from automatic prefix reuse.
  const readRate = source === 'qwen' && write && rates.explicitRead ? rates.explicitRead : rates.read
  if ((read && !readRate) || (write > extended && !writeRate) || (extended && !rates.longWrite)) return
  return {
    source, counts: [input, output, read, write - extended, extended],
    prices: [rates.input, rates.output, readRate, writeRate, rates.longWrite],
  }
}
