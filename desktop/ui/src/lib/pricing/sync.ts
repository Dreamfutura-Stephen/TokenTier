import { bundledMedia, mediaFeeds, type MediaFeed, type MediaSheet } from './mediaRates.ts'
import { bundled } from './bundled.ts'
import { modelFamilies, vendors, type Catalog, type Vendor, type Rates, type Sheet } from './types.ts'

const cacheKey = 'tokentier-api-prices-20261215-'
const hour = 3_600_000
type MediaSource = `media-${MediaFeed}`
export type PriceSource = Vendor | MediaSource
export const priceSources: PriceSource[] = [...vendors, ...mediaFeeds.map(id => `media-${id}` as const)]
const isMedia = (id: PriceSource): id is MediaSource => id.startsWith('media-')
const feed = (id: MediaSource) => id.slice(6) as MediaFeed

export type PriceSnapshot = {
  catalog: Catalog
  checked: Partial<Record<PriceSource, number>>
  failed: Partial<Record<PriceSource, number>>
}

function ratesValid(value: Rates, previous?: Rates, allowFree = false) {
  if (!value) return false
  if (allowFree && value.input === '0' && value.output === '0' && value.read === '0') {
    return value.write === undefined && value.longWrite === undefined && value.explicitRead === undefined
  }
  const valid = (s: string) => typeof s === 'string' && /^\d{1,6}(?:\.\d{1,10})?$/.test(s) && Number(s) > 0
  return valid(value.input) && valid(value.output)
    && (['read', 'write', 'longWrite', 'explicitRead'] as const).every(key =>
      value[key] === undefined ? previous?.[key] === undefined : valid(value[key]))
}

// Guard both untrusted documents and saved snapshots. A layout change or
// truncated response must not replace a working sheet with a handful of rows.
export function checkSheet(vendor: Vendor, sheet: Sheet, previous = bundled[vendor]) {
  const rows = Object.entries(sheet)
  if (rows.length < Object.keys(previous).length * 0.75 || rows.length > 500) return false
  return rows.every(([id, row]) => {
    const prior = previous[id]
    const free = vendor === 'zai' && (id === 'glm-4.5-flash' || id === 'glm-4.7-flash')
    if (!modelFamilies[vendor].test(id) || !/^[a-z0-9.-]{1,96}$/.test(id) || !ratesValid(row, prior, free)) return false
    if (row.tiers !== undefined || prior?.tiers) {
      if (vendor !== 'qwen' || row.long || !Array.isArray(row.tiers)
        || row.tiers.length < (prior?.tiers?.length ?? 1) || row.tiers.length > 8) return false
      let last = 0
      for (const tier of row.tiers) {
        if (!ratesValid(tier, row) || !Number.isSafeInteger(tier.above) || tier.above <= last) return false
        last = tier.above
      }
    }
    if (row.above === undefined) {
      if (row.long !== undefined || prior?.long) return false
    } else if (!Number.isSafeInteger(row.above) || row.above <= 0 || !row.long || !ratesValid(row.long, prior?.long)) return false
    return vendor === 'deepseek' ? !!row.peak && ratesValid(row.peak, prior?.peak) : row.peak === undefined
  })
}

// Accept only complete changes for the exact units this version understands.
// Text sheets can succeed independently when a media table changes format.
export function checkMediaSheet(id: MediaFeed, sheet: MediaSheet) {
  if (!sheet || Object.keys(sheet).length > 500) return false
  return Object.entries(bundledMedia[id]).every(([model, rates]) => {
    const row = sheet[model]
    return row && Object.keys(row).length === Object.keys(rates).length && Object.keys(rates).every(key =>
      typeof row[key] === 'string' && /^\d{1,6}(?:\.\d{1,10})?$/.test(row[key]) && Number(row[key]) > 0)
  })
}

export function loadPrices(now = Date.now()): PriceSnapshot {
  const snapshot: PriceSnapshot = { catalog: { ...bundled }, checked: {}, failed: {} }
  for (const vendor of priceSources) {
    try {
      const value = localStorage.getItem(cacheKey + vendor)
      if (!value) continue
      const { sheet, checked } = JSON.parse(value)
      if (!Number.isSafeInteger(checked) || checked <= 0 || checked > now) continue
      if (isMedia(vendor)) {
        const id = feed(vendor)
        if (!checkMediaSheet(id, sheet)) continue
        snapshot.catalog.media = { ...snapshot.catalog.media, [id]: sheet }
      } else {
        if (!checkSheet(vendor, sheet)) continue
        snapshot.catalog[vendor] = sheet
      }
      snapshot.checked[vendor] = checked
    } catch { /* Storage is optional. Always start with usable offline prices. */ }
  }
  return snapshot
}

export function dueSources(snapshot: PriceSnapshot, now: number) {
  return priceSources.filter(vendor => {
    const failed = snapshot.failed[vendor]
    const checked = snapshot.checked[vendor]
    if (failed && now >= failed) return now - failed >= hour
    return !checked || now < checked || now - checked >= 24 * hour
  })
}

export async function updatePrices(previous: PriceSnapshot, sources: readonly PriceSource[],
  download: (source: Vendor | MediaFeed) => Promise<string>, now = Date.now()): Promise<PriceSnapshot> {
  const catalog = { ...previous.catalog }
  const checked = { ...previous.checked }
  const failed = { ...previous.failed }
  const downloads = new Map<string, Promise<string>>()
  await Promise.all(sources.map(async source => {
    try {
      // Cached and offline quotes don't need the documentation parsers.
      const id = isMedia(source) ? feed(source) : source
      const task = downloads.get(id) ?? download(id)
      downloads.set(id, task)
      const text = await task
      let sheet: Sheet | MediaSheet
      if (isMedia(source)) {
        const { parseMediaSheet } = await import('./mediaSheets.ts')
        const provider = feed(source)
        sheet = parseMediaSheet(provider, text)
        if (!checkMediaSheet(provider, sheet)) throw new Error('Invalid media rates')
        catalog.media = { ...catalog.media, [provider]: sheet }
      } else {
        const { parsers } = await import('./parsers.ts')
        sheet = parsers[source](text, now)
        if (!checkSheet(source, sheet, previous.catalog[source]) || !checkSheet(source, sheet)) throw new Error('Invalid rates')
        catalog[source] = sheet
      }
      checked[source] = now
      delete failed[source]
      try {
        localStorage.setItem(cacheKey + source, JSON.stringify({ sheet, checked: now }))
      } catch { /* Keep the update in memory when storage is full. */ }
    } catch {
      failed[source] = now
    }
  }))
  return { catalog, checked, failed }
}

// Only downloaded sheets are disposable. Never clear the change log or unrelated WebView data.
export function priceCache(clear = false) {
  let bytes = 0
  for (const source of priceSources) {
    const name = cacheKey + source
    const raw = localStorage.getItem(name)
    if (raw == null) continue
    bytes += new Blob([raw]).size
    if (clear) localStorage.removeItem(name)
  }
  return bytes
}
