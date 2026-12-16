import { arkModels, bundledMedia, fixedMedia, mediaFeeds, type MediaRates } from '../../lib/pricing/mediaRates.ts'
import type { PriceSource } from '../../lib/pricing/sync'
import { vendors, type Catalog, type ModelRate, type Rates, type Vendor } from '../../lib/pricing/types.ts'

type Model = {
  id: string
  source?: PriceSource
  alias?: string
} & ({ media: true; vendor: Vendor | 'doubao'; rate: MediaRates; currency: 'USD' | 'CNY' } | { media: false; vendor: Vendor; rate: ModelRate })

const aliases = new Map(Object.entries(arkModels).map(([id, name]) => [name, id]))

export function priceModels(catalog: Catalog, media: boolean): Model[] {
  if (!media) return vendors.flatMap(vendor => Object.entries(catalog[vendor]).map(([id, rate]) =>
    ({ vendor, id, rate, media: false as const, source: vendor })))

  const rows: Model[] = []
  for (const vendor of mediaFeeds) {
    for (const [id, fallback] of Object.entries(bundledMedia[vendor])) {
      rows.push({
        vendor, id, alias: aliases.get(id), media: true, source: `media-${vendor}`,
        rate: catalog.media?.[vendor]?.[id] ?? fallback, currency: vendor === 'doubao' ? 'CNY' : 'USD',
      })
    }
  }
  for (const vendor of ['openai', 'xai'] as const) {
    for (const [id, rate] of Object.entries(fixedMedia[vendor])) rows.push({ vendor, id, rate, media: true, currency: 'USD' })
  }
  return rows
}

// Lower bounds are exclusive and upper bounds inclusive, matching quote().
type Band = { rates: Rates; from: number; to?: number; period?: 'peak' | 'offPeak' }
export function textBands(rate: ModelRate): Band[] {
  if (rate.peak) return [
    { rates: rate, from: 0, period: 'offPeak' },
    { rates: rate.peak, from: 0, period: 'peak' },
  ]
  const tiers = rate.tiers ?? (rate.long ? [{ ...rate.long, above: rate.above! }] : [])
  return [rate, ...tiers].map((rates, i) => ({
    rates, from: tiers[i - 1]?.above ?? 0, to: tiers[i]?.above,
  }))
}

const pixels = { low: '≤ 2.61 MP', medium: '2.61 < P ≤ 4.63 MP', high: '4.63 < P ≤ 8.30 MP' }
export function mediaItem(model: string, key: string) {
  if (key === 'minute') return { label: 'audio', unit: 'minute', spec: '' } as const
  if (key === 'characters') return { label: 'characters', unit: 'millionChars', spec: '' } as const
  if (key === 'image' || key === 'inputImage') return { label: key === 'image' ? 'outputImage' : key, unit: 'image', spec: '' } as const
  if (key === 'low' || key === 'medium' || key === 'high') return { label: 'outputImage', unit: 'image', spec: pixels[key] } as const
  if (model.startsWith('grok-imagine-video')) return { label: 'video', unit: 'second', spec: key } as const
  if (model.includes('seedance-')) return {
    label: key.endsWith('Video') ? 'withVideo' : 'withoutVideo', unit: 'millionTokens', spec: key.replace(/Video$/, ''),
  } as const
  return { label: key, unit: 'millionTokens', spec: '' } as const
}
