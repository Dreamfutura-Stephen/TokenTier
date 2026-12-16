import type { TFunction } from 'i18next'
import type { RequestLog } from './usageMetrics'

export type MediaTotals = Partial<Record<'image' | 'videoSeconds' | 'audioSeconds' | 'characters', number>>

export function addMedia(totals: MediaTotals, log: RequestLog) {
  const m = log.media
  if (!m) return totals
  function add(unit: keyof MediaTotals, value?: number) {
    if (value != null && Number.isFinite(value) && value > 0) totals[unit] = (totals[unit] ?? 0) + value
  }
  add('image', m.generatedImages)
  add('characters', m.characters)
  if (/seedance|grok-imagine-video/i.test(log.model)) add('videoSeconds', m.durationSeconds)
  else if (/audio|transcribe|whisper|tts/i.test(log.model)) add('audioSeconds', m.durationSeconds)
  return totals
}

export function mediaTotals(logs: RequestLog[]) {
  return logs.reduce<MediaTotals>(addMedia, {})
}

export function mediaText(totals: MediaTotals, t: TFunction, separator = ' · ') {
  return Object.entries(totals).map(([key, n]) =>
    t('media.' + key + 'Amount', { value: n.toLocaleString(undefined, { maximumFractionDigits: 6 }) })
  ).join(separator)
}
