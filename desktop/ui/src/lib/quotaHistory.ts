import { currentWindows, subscriptionId, type LocalChannels } from './localChannels.ts'
import { invoke, isTauri } from './tauri.ts'
import type { RelayQuota, RelaySnapshot } from './billingTypes'
import type { Channel } from '../stores/gatewayStore'

const proTiers = [100, 200, 500] as const
type ProTier = typeof proTiers[number]
export type Point = [at: number, remaining: number, reset: number | null, proTier?: ProTier]

export function codexProTier(plan?: string) {
  return proTiers.find(tier => plan === 'ChatGPT Pro ' + tier)
}
type Reading = { id: string; point: Point }
export type History = Record<string, Point[]>
const key = 'tokentier.quota-history.v1'

// Only the numeric Pro tier can accompany a measurement. Never store account labels.
export function subscriptionReadings(snapshot: LocalChannels | undefined, now: number, includeCached = false): Reading[] {
  if (!snapshot || !Number.isSafeInteger(snapshot.quota.checked)) return []
  const accounts = snapshot.quota.accounts ?? []
  const sources = [
    { id: 'codex', plan: snapshot.quota.plan, cached: snapshot.quota.cached, checked: snapshot.quota.codexChecked, windows: snapshot.codexMode === 'api' ? [] : snapshot.quota.windows },
    ...(snapshot.quota.installed ?? []).filter(agent => agent.id !== 'codex' && /^[a-z0-9_-]{1,32}$/.test(agent.id)),
  ].filter(source => !accounts.some(a => a.id === source.id))
  return [...accounts, ...sources].flatMap(source => {
    const cached = source.cached || ('current' in source && !source.current)
    if (cached && (!includeCached || !source.checked)) return []
    const checked = source.checked ?? snapshot.quota.checked
    if (!Number.isSafeInteger(checked)) return []
    const key = 'number' in source ? subscriptionId(source) : source.id
    const tier = source.id === 'codex' ? codexProTier(source.plan ?? undefined) : undefined
    return currentWindows(snapshot, now, source.windows ?? [], checked, cached)
      .filter(w => Number.isSafeInteger(w.minutes) && Number.isFinite(w.remaining) && (w.reset == null || Number.isSafeInteger(w.reset)))
      .map((w): Reading => ({
        id: key + ':' + w.minutes,
        point: tier ? [checked, w.remaining, w.reset ?? null, tier] : [checked, w.remaining, w.reset ?? null],
      }))
  })
}

export function quotaSummary(snapshot: LocalChannels | undefined, now: number) {
  const windows = subscriptionReadings(snapshot, now).map(({ id, point: [, remaining, reset] }) => ({
    minutes: Number(id.split(':')[1]), remaining, reset,
  }))
  return snapshot && windows.length ? { checked: snapshot.quota.checked || snapshot.quota.codexChecked, windows } : null
}

// Channel IDs can be reused. The desktop bridge drops revision timestamps, so
// isolate manual checks by a one-way local identifier, never a key or account name.
export async function balancePrefix(channel: Channel) {
  if (!Number.isSafeInteger(channel.id) || !channel.apiKey?.trim()) return null
  try {
    const identity = JSON.stringify([channel.id, channel.billingAccountId, channel.apiKey.trim()])
    return await balanceHistoryPrefix(identity)
  } catch { return null }
}

export async function relayHistoryId(id: string, url: string, key: string, quota: RelayQuota) {
  // Preserve existing New API and One API series. A Sub2API key may switch
  // between a wallet, subscription and key budget without changing its URL.
  const identity = [id, url, quota.platform, key]
  if (quota.platform === 'sub2api' && quota.scope) identity.push(quota.scope)
  return await balanceHistoryPrefix(JSON.stringify(identity)) + quota.unit
}

// Independent series keep wallet funds and cumulative site counters out of
// the key's available balance. Reuse the native numeric history format.
export async function relaySampleIds(historyId: string) {
  const [wallet, used, accountUsed] = await Promise.all(['wallet', 'used', 'accountUsed']
    .map(kind => balanceHistoryPrefix(JSON.stringify([historyId, kind]))))
  return { wallet: wallet + historyId.split(':').at(-1), used: used + 'credits', accountUsed: accountUsed + 'credits' }
}

export function relayReadings(snapshot: RelaySnapshot, previous?: RelaySnapshot): Reading[] {
  const result: Reading[] = []
  const ids = snapshot.sampleIds
  function collect(row: RelaySnapshot) {
    if (row.expiresAt != null && row.expiresAt <= row.checked) return
    function add(id: string | undefined, value: number | null | undefined) {
      if (id && value != null && Number.isFinite(value)) result.push({id, point:[row.checked,value,null]})
    }
    if (!row.unlimited) add(snapshot.historyId, row.remaining)
    if (row.platform === 'new-api') {
      add(ids?.wallet, row.accountRemaining)
      add(ids?.accountUsed, row.accountUsedCredits)
    }
    add(ids?.used, row.usedCredits)
  }
  // Preserve the original timestamp when upgrading from a single saved reading.
  if (previous?.historyId === snapshot.historyId && previous.checked < snapshot.checked) collect(previous)
  collect(snapshot)
  return result
}

// A counter reset or one isolated observation cannot establish interval use.
export function counterChange(points: Point[]) {
  if (points.length < 2 || points.some((p,i) => !Number.isSafeInteger(p[1]) || p[1] < 0 ||
    (i > 0 && (points[i-1][0] >= p[0] || points[i-1][1] > p[1])))) return
  return points.at(-1)![1] - points[0][1]
}

export async function balanceHistoryPrefix(identity: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(identity))
  const id = Array.from(new Uint8Array(digest, 0, 16), n => n.toString(16).padStart(2, '0')).join('')
  return 'balance:' + id + ':'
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
      if (!Array.isArray(series) || !/^(?:[a-z0-9_-]{1,32}(?:@[1-9]\d{0,9}(?:-[a-f0-9]{16})?)?:\d+|balance:[a-f0-9]{32}:(?:USD|CNY|credits))$/.test(id)) continue
      const points = series.filter(p => Array.isArray(p)
        && (p.length === 3 || (p.length === 4 && /^codex[:@]/.test(id) && proTiers.includes(p[3])))
        && Number.isSafeInteger(p[0])
        && p[0] > 0 && Number.isFinite(p[1]) && (p[2] == null || Number.isSafeInteger(p[2]))
        && (id.startsWith('balance:') || (p[1] >= 0 && p[1] <= 100 && (p[2] == null || p[2] > p[0]))))
      if (points.length) result[id] = points
    }
  } catch { /* Don't block current readings on a corrupt cache. */ }
  return result
}

export function appendReadings(history: History, additions: Reading[], now: number, accepted?: Reading[]): History {
  const next = { ...history }
  let changed = false
  for (const { id, point } of additions) {
    const series = next[id] ?? []
    if (point[0] > now || point[0] <= (series.at(-1)?.[0] ?? 0)) continue
    next[id] = [...series, point]
    accepted?.push({ id, point })
    changed = true
  }
  return changed ? next : history
}

let history: History | undefined
let loading: Promise<void> | undefined
let writing: Promise<void> | undefined
const pending: Reading[] = []

export function readQuotaHistory() {
  if (!history) {
    try { history = decodeHistory(localStorage.getItem(key)) } catch { history = {} }
  }
  return history
}

// An existing native file (including a restored empty one) wins over an old WebView copy.
// Don't remove the legacy key until native storage confirms a successful migration.
export function initializeQuotaHistory(): Promise<void> {
  if (!isTauri) return Promise.resolve()
  return loading ??= invoke<string>('load_quota_history', { legacy: JSON.stringify(readQuotaHistory()) })
    .then(stored => {
      history = appendReadings(decodeHistory(stored), pending, Infinity)
      try { localStorage.removeItem(key) } catch { /* Native file is authoritative. */ }
    }).catch(error => {
      loading = undefined
      throw error
    })
}

// Send only new samples. A failed batch stays queued for the next poll or manual backup.
export async function flushQuotaHistory(): Promise<void> {
  if (!isTauri) return
  await initializeQuotaHistory()
  if (writing || !pending.length) return writing
  writing = (async () => {
    while (pending.length) {
      const count = pending.length
      const readings: History = {}
      for (const { id, point } of pending) (readings[id] ??= []).push(point)
      await invoke('append_quota_history', { readings: JSON.stringify(readings) })
      pending.splice(0, count)
    }
  })().finally(() => { writing = undefined })
  return writing
}

export function saveQuotaReadings(additions: Reading[], now: number) {
  const previous = readQuotaHistory()
  history = appendReadings(previous, additions, now, isTauri ? pending : undefined)
  if (isTauri) {
    if (pending.length) void flushQuotaHistory().catch(() => console.warn('Quota history write pending'))
  } else if (previous !== history) {
    try { localStorage.setItem(key, JSON.stringify(history)) } catch { console.warn('Quota history storage unavailable') }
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

export function sameQuotaCycle(previous: Point, next: Point) {
  const gap = next[0] - previous[0]
  return gap > 0 && gap <= 1800 && previous[2] === next[2] && previous[3] === next[3]
    && previous[1] >= next[1] && previous[1] <= 100
}

type Forecast = {
  state: 'stale' | 'exhausted' | 'unknownReset' | 'insufficient' | 'idle' | 'untilReset' | 'depletes'
  observedSeconds: number
  samples: number
  rate?: number
  depletion?: number
}

// Only use the latest continuous interval of this window. Never extrapolate past reset.
export function quotaForecast(series: Point[], now: number): Forecast {
  const latest = series.at(-1)
  const empty = { observedSeconds: 0, samples: latest ? 1 : 0 }
  if (!latest || now < latest[0] || now - latest[0] > 240 || (latest[2] != null && latest[2] <= now)) {
    return { ...empty, state: 'stale' }
  }
  const [at, left, reset] = latest
  if (left === 0) return { ...empty, state: 'exhausted' }
  if (!reset) return { ...empty, state: 'unknownReset' }
  let first = series.length - 1
  while (first > 0 && series[first - 1][0] >= at - 6 * 3600 && sameQuotaCycle(series[first - 1], series[first])) first--
  const sample = { observedSeconds: at - series[first][0], samples: series.length - first }
  if (sample.samples < 3 || sample.observedSeconds < 1800) return { ...sample, state: 'insufficient' }
  const rate = (series[first][1] - left) * 3600 / sample.observedSeconds
  if (!rate) return { ...sample, state: 'idle', rate: 0 }
  const depletion = at + left * 3600 / rate
  return depletion < reset
    ? { ...sample, rate, state: 'depletes', depletion: Math.max(now, depletion) }
    : { ...sample, rate, state: 'untilReset' }
}

export function windowEstimate(series: Point[], now: number) {
  const { rate, depletion } = quotaForecast(series, now)
  return rate ? { rate, depletion: depletion ?? null } : null
}
