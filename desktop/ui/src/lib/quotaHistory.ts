import { currentWindows, type LocalChannels } from './localChannels.ts'
import type { Channel } from '../stores/gatewayStore'

export type Point = [at: number, remaining: number, reset: number | null]
type Reading = { id: string; point: Point }
type History = Record<string, Point[]>
const key = 'tokentier.quota-history.v1'
const year = 366 * 86400
const maxPoints = 6000

// Persist only application identifiers, timestamps, window durations and measured values.
export function subscriptionReadings(snapshot: LocalChannels | undefined, now: number): Reading[] {
  if (!snapshot || !Number.isSafeInteger(snapshot.quota.checked)) return []
  const sources = [
    { id: 'codex', windows: snapshot.quota.windows },
    ...(snapshot.quota.installed ?? []).filter(agent => agent.id !== 'codex' && /^[a-z0-9_-]{1,32}$/.test(agent.id)),
  ]
  return sources.flatMap(source => currentWindows(snapshot, now, source.windows ?? [])
    .filter(w => Number.isSafeInteger(w.minutes) && Number.isFinite(w.remaining) && (w.reset == null || Number.isSafeInteger(w.reset)))
    .map((w): Reading => ({
      id: source.id + ':' + w.minutes,
      point: [snapshot.quota.checked, w.remaining, w.reset ?? null],
    })))
}

export function quotaSummary(snapshot: LocalChannels | undefined, now: number) {
  const windows = subscriptionReadings(snapshot, now).map(({ id, point: [, remaining, reset] }) => ({
    minutes: Number(id.split(':')[1]), remaining, reset,
  }))
  return snapshot && windows.length ? { checked: snapshot.quota.checked, windows } : null
}

// Channel IDs can be reused. The desktop bridge drops revision timestamps, so
// isolate manual checks by a one-way local identifier, never a key or account name.
export async function balancePrefix(channel: Channel) {
  if (!Number.isSafeInteger(channel.id) || !channel.apiKey?.trim()) return null
  try {
    const identity = JSON.stringify([channel.id, channel.billingAccountId, channel.apiKey.trim()])
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(identity))
    const id = Array.from(new Uint8Array(digest, 0, 16), n => n.toString(16).padStart(2, '0')).join('')
    return 'balance:' + id + ':'
  } catch { return null }
}

export async function balanceReadings(channel: Channel, values: { currency: string; total: string }[], now: number): Promise<Reading[]> {
  const prefix = await balancePrefix(channel)
  if (!prefix) return []
  return values.filter(v => /^(USD|CNY)$/.test(v.currency) && v.total.trim() && Number.isFinite(Number(v.total)))
    .map(v => ({ id: prefix + v.currency, point: [now, Number(v.total), null] }))
}

export function decodeHistory(data: string | null): History {
  const result: History = {}
  try {
    const raw = JSON.parse(data ?? '{}')
    for (const [id, series] of Object.entries(raw)) {
      if (!Array.isArray(series) || !/^(?:[a-z0-9_-]{1,32}:\d+|balance:[a-f0-9]{32}:(?:USD|CNY))$/.test(id)) continue
      const points = series.filter(p => Array.isArray(p) && p.length === 3 && Number.isSafeInteger(p[0])
        && Number.isFinite(p[1]) && (p[2] == null || Number.isSafeInteger(p[2])))
      if (points.length) result[id] = points.slice(-maxPoints)
    }
  } catch { /* Don't block current readings on a corrupt cache. */ }
  return result
}

export function appendReadings(history: History, additions: Reading[], now: number): History {
  const next = { ...history }
  let changed = false
  for (const [id, series] of Object.entries(history)) {
    if (series[0][0] >= now - year) continue
    next[id] = series.filter(([at]) => at >= now - year)
    if (!next[id].length) delete next[id]
    changed = true
  }
  for (const { id, point } of additions) {
    const series = next[id] ?? []
    if (point[0] <= (series.at(-1)?.[0] ?? 0)) continue
    // Keep recent samples for forecasts. Older history needs only changes and periodic anchors.
    const retained = series.filter(([at, value, reset], i) => !i || at >= now - 86400
      || value !== series[i - 1][1] || reset !== series[i - 1][2]
      || Math.floor(at / 10800) !== Math.floor(series[i - 1][0] / 10800))
    next[id] = [...retained, point].slice(-maxPoints)
    changed = true
  }
  return changed ? next : history
}

let history: History | undefined
export function readQuotaHistory() {
  if (!history) {
    try { history = decodeHistory(localStorage.getItem(key)) } catch { history = {} }
  }
  return history
}

export function saveQuotaReadings(additions: Reading[], now: number) {
  const previous = readQuotaHistory()
  history = appendReadings(previous, additions, now)
  if (previous !== history) {
    try { localStorage.setItem(key, JSON.stringify(history)) } catch { /* Session-only on storage failure. */ }
  }
}

export function periodHistory(series: Point[], range: { start: string; end: string }) {
  const from = new Date(range.start + 'T00:00:00').getTime() / 1000
  const end = new Date(range.end + 'T00:00:00')
  const until = end.setDate(end.getDate() + 1) / 1000
  let exhaustions = 0
  const points = series.filter(([time, remaining, reset], i) => {
    if (time < from || time >= until) return false
    if (remaining <= 0 && (i === 0 || series[i - 1][1] > 0 || series[i - 1][2] !== reset)) exhaustions++
    return true
  })
  return { points, exhaustions }
}

// Short rolling estimate. Never join resets, missing periods, or a replenishment.
export function windowEstimate(series: Point[], now: number) {
  const latest = series.at(-1)
  if (!latest) return null
  const [at, left, reset] = latest
  if (!reset || reset <= now || now < at || now - at > 240 || left <= 0) return null
  let first = series.length - 1
  while (first > 0) {
    const [time, value, end] = series[first - 1]
    if (time < at - 6 * 3600 || end !== reset || series[first][0] - time > 1800 || value < series[first][1]) break
    first--
  }
  const duration = at - series[first][0]
  if (series.length - first < 3 || duration < 1800 || series[first][1] <= left) return null
  const rate = (series[first][1] - left) * 3600 / duration
  const depletion = at + left * 3600 / rate
  return { rate, depletion: depletion < reset ? Math.max(now, depletion) : null }
}
