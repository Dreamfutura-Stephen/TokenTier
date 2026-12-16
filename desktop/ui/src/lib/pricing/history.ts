import { bundledMedia, mediaFeeds } from './mediaRates.ts'
import { vendors, type Catalog, type Rates } from './types.ts'

export type PriceChange = {
  at: number
  provider: string
  model: string
  item: string
  band: 'base' | 'peak' | 'offPeak' | 'media' | number
  before: string
  after: string
}

const key = 'tokentier-rate-changes-v1'
const limit = 1000
const textItems: (keyof Rates)[] = ['input', 'output', 'read', 'write', 'longWrite', 'explicitRead']

export function loadChanges(raw?: string) {
  try {
    const rows = JSON.parse(raw ?? localStorage.getItem(key) ?? '[]')
    if (Array.isArray(rows)) return rows.slice(0, limit).filter((row): row is PriceChange =>
      row && Number.isSafeInteger(row.at) && row.at > 0 && row.at < 8.64e15 &&
      [row.model, row.provider, row.item, row.before, row.after].every(s => typeof s === 'string' && s.length <= 128) &&
      (Number.isSafeInteger(row.band) || ['base', 'peak', 'offPeak', 'media'].includes(row.band)))
  } catch { /* Storage may be unavailable. */ }
  return []
}

// Record observed changes, not vendor effective dates. Only compare the same
// billable item across two successful, validated versions of a sheet.
export function appendChanges(existing: PriceChange[], previous: Catalog, next: Catalog, at: number): PriceChange[] {
  const rows: PriceChange[] = []
  function add(provider: string, model: string, item: string, band: PriceChange['band'], before?: string, after?: string) {
    if (before && after && Number(before) !== Number(after)) rows.push({ at, provider, model, item, band, before, after })
  }
  for (const provider of vendors) {
    if (previous[provider] === next[provider]) continue
    for (const [model, rate] of Object.entries(next[provider])) {
      const old = previous[provider][model]
      if (!old) continue
      const compare = (band: PriceChange['band'], a?: Rates, b?: Rates) => {
        for (const item of textItems) add(provider, model, item, band, a?.[item], b?.[item])
      }
      compare(rate.peak ? 'offPeak' : 'base', old, rate)
      if (rate.peak) compare('peak', old.peak, rate.peak)
      if (rate.above && rate.above === old.above) compare(rate.above, old.long, rate.long)
      for (const tier of rate.tiers ?? []) compare(tier.above, old.tiers?.find(t => t.above === tier.above), tier)
    }
  }
  for (const provider of mediaFeeds) {
    const old = previous.media?.[provider] ?? bundledMedia[provider]
    const fresh = next.media?.[provider] ?? bundledMedia[provider]
    if (old === fresh) continue
    for (const [model, rates] of Object.entries(bundledMedia[provider])) {
      for (const item of Object.keys(rates)) add(provider, model, item, 'media', old[model]?.[item], fresh[model]?.[item])
    }
  }
  return rows.length ? rows.concat(existing).slice(0, limit) : existing
}

export function recordChanges(existing: PriceChange[], previous: Catalog, next: Catalog) {
  const rows = appendChanges(existing, previous, next, Date.now())
  try {
    if (rows !== existing) localStorage.setItem(key, JSON.stringify(rows))
  } catch { /* Keep the current session's observations if the cache is full. */ }
  return rows
}
