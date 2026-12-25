import type { Account } from './billingTypes'
import { subscriptionId, type LocalChannels } from './localChannels.ts'
import { subscriptionReadings } from './quotaHistory.ts'
import type { Channel } from '../stores/gatewayStore'
import type { NotificationConfig } from '../stores/notificationStore'

type Plan = { id: string; name: string; expiresAt: number }
type Schedule = Pick<NotificationConfig, 'planExpiry' | 'expiryDays' | 'expiryTime'>

const brands: Record<string, string> = { codex: 'ChatGPT', minimax: 'MiniMax', mmx: 'MiniMax' }

// System notifications may appear on a locked screen. Never include an account
// name, masked login, custom channel name, API URL or order reference.
export function channelLabel(channel: Channel) {
  const vendor = ['OpenAI', 'Anthropic', 'Google', 'Grok Build', 'Cursor', 'Windsurf', 'Cline'].includes(channel.vendorType)
    ? channel.vendorType : 'TokenTier'
  return vendor + ' #' + channel.id
}

function channelEnd(text: string) {
  const date = text.slice(0, 10)
  const day = new Date(date)
  if (!/^\d{4}-\d{2}-\d{2}(?:T|$)/.test(text) || !Number.isFinite(+day) || day.toISOString().slice(0, 10) !== date) return NaN
  // Match the native balance reader's ISO date / RFC 3339 semantics.
  return Date.parse(text) / 1000
}

export function planExpiries(snapshot: LocalChannels | undefined, channels: Channel[], accounts: Account[], sub2api: boolean) {
  const plans: Plan[] = []
  const quota = snapshot?.quota
  const current = quota?.accounts?.find(a => a.current && a.id === 'minimax')
  const agent = quota?.installed?.find(a => a.id === 'minimax' && !a.cached)
  const end = current?.expiresAt ?? agent?.expiresAt
  if (end && (!current || Number.isSafeInteger(current.number))) {
    const label = current?.multiple ? ' #' + current.number : ''
    plans.push({ id: 'minimax:' + (current?.number ?? 1), name: 'MiniMax' + label, expiresAt: end })
  }
  for (const channel of channels) {
    if (channel.status !== 'ACTIVE' || !Number.isSafeInteger(channel.id) || typeof channel.expiresAt !== 'string') continue
    const type = channel.planType ?? accounts.find(a => a.id === channel.billingAccountId)?.mode
    if (type !== 'codingplan' && type !== 'subscription' && type !== 'trial') continue
    plans.push({ id: 'channel:' + channel.id, name: channelLabel(channel), expiresAt: channelEnd(channel.expiresAt) })
  }
  // Purchase.usage.until is the last day attributed to an order. Some relays
  // also return budget reset times as expiresAt. Neither is a membership end.
  if (sub2api) for (const { relay, mode } of accounts) {
    if (mode !== 'api' || relay?.platform !== 'sub2api' || relay.scope !== 'subscription'
        || !relay.expiresAt || !/^balance:[a-f0-9]{32}:USD$/.test(relay.historyId)) continue
    plans.push({ id: relay.historyId, name: 'Sub2API', expiresAt: relay.expiresAt })
  }
  return plans.filter(p => Number.isFinite(p.expiresAt) && p.expiresAt > 0 && p.expiresAt < 253402300800)
}

// Calendar days, not elapsed 24-hour periods, even across DST transitions.
function day(date: Date) {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000
}

export function duePlans(plans: Plan[], config: Schedule, now: Date, sent: string[]) {
  const { planExpiry, expiryDays, expiryTime } = config
  if (!planExpiry || !Number.isInteger(expiryDays) || expiryDays < 1 || expiryDays > 30
      || !/^([01]\d|2[0-3]):[0-5]\d$/.test(expiryTime)) return []
  const [hour, minute] = expiryTime.split(':').map(Number)
  if (now.getHours() * 60 + now.getMinutes() < hour * 60 + minute) return []
  const today = day(now)
  const seen = new Set(sent)
  return plans.flatMap(plan => {
    const expiry = new Date(plan.expiresAt * 1000)
    // A revised expiry or a changed reminder time must not repeat today's reminder.
    const stamp = today + '/' + plan.id
    if (!(expiry > now) || day(expiry) - today > expiryDays || seen.has(stamp)) return []
    seen.add(stamp)
    return [{ ...plan, stamp }]
  })
}

const storageKey = 'tokentier.plan-expiry.v1'
let session: string[] = []

export function takeReminders(plans: Plan[], config: Schedule, now: Date) {
  if (!config.planExpiry || !plans.length) return []
  let prior: string[] = []
  try {
    const data: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '[]')
    if (Array.isArray(data)) prior = data.filter(s => typeof s === 'string')
  } catch { /* Use session records if browser storage is unavailable. */ }
  const recent = [...new Set([...session, ...prior])].filter(s => Math.abs(Number(s.split('/')[0]) - day(now)) <= 2)
  const due = duePlans(plans, config, now, recent)
  if (due.length) {
    session = [...recent, ...due.map(p => p.stamp)]
    try { localStorage.setItem(storageKey, JSON.stringify(session)) } catch { /* Session-only deduplication. */ }
  }
  return due
}

export function expiryMessage(plan: Plan, language: string) {
  const lang = language.toLowerCase()
  const { name } = plan
  const date = new Date(plan.expiresAt * 1000).toLocaleString(lang, { dateStyle: 'medium', timeStyle: 'short' })
  const messages: Record<string, [string, string]> = {
    en: ['Plan ending soon', name + ' expires on ' + date + '.'],
    zh: ['套餐即将到期', name + ' 套餐将于 ' + date + ' 到期。'],
    'zh-tw': ['方案即將到期', name + ' 方案將於 ' + date + ' 到期。'],
    ja: ['プランの有効期限が近づいています', name + ' の有効期限は ' + date + ' です。'],
    ko: ['요금제 만료 예정', name + ' 요금제가 ' + date + '에 만료됩니다.'],
    es: ['Tu plan está por vencer', name + ' vence el ' + date + '.'],
    fr: ['Fin de forfait imminente', 'Le forfait ' + name + ' expire le ' + date + '.'],
  }
  const [title, body] = messages[lang] ?? messages.en
  return { title, body }
}

export function subscriptionWarnings(snapshot: LocalChannels | undefined, now: number) {
  return subscriptionReadings(snapshot, now).flatMap(({ id, point: [checked, percent, reset] }) => {
    const [key, duration] = id.split(':')
    const [source, login] = key.split('@')
    const brand = Object.hasOwn(brands, source) ? brands[source] : undefined
    if (!brand) return []
    const label = login ? ' #' + Number.parseInt(login, 10) : ''
    const minutes = Number(duration)
    const period = minutes % 1440 === 0 ? minutes / 1440 + 'd' : minutes % 60 === 0 ? minutes / 60 + 'h' : minutes + 'min'
    // A moving reset timestamp alone does not mean quota has been replenished.
    return [{ key: id, name: brand + label + ' · ' + period, percent, checked, reset, minutes }]
  })
}

// Compare only adjacent live observations. A cached balance, changing login,
// read after sleep or sliding deadline is not evidence of a quota reset.
export function confirmedResets(previous: LocalChannels | undefined, snapshot: LocalChannels, now: number) {
  if (!previous?.quota.checked || !snapshot.quota.checked) return []
  const prior = subscriptionWarnings(previous, previous.quota.checked)
  return subscriptionWarnings(snapshot, now).filter(row => {
    const account = snapshot.quota.accounts?.find(a => a.current && a.key && subscriptionId(a) + ':' + row.minutes === row.key)
    const last = previous.quota.accounts?.find(a => a.current && account && subscriptionId(a) === subscriptionId(account))
    if (!account || !last || account.plan !== last.plan || account.region !== last.region) return false
    const before = prior.find(p => p.key === row.key)
    if (!before?.reset || !row.reset || row.percent <= before.percent) return false
    const duration = row.minutes * 60
    return row.checked - before.checked <= 300 && before.checked < before.reset && before.reset <= row.checked
      && Math.abs(row.reset - before.reset - duration) < 60
  })
}

export function resetMessage(name: string, percent: number, language: string) {
  const lang = language.toLowerCase()
  const amount = new Intl.NumberFormat(lang, { style: 'percent' }).format(percent / 100)
  const labels: Record<string, string> = {
    zh: '额度已重置，剩余 ' + amount, 'zh-tw': '額度已重設，剩餘 ' + amount,
    ja: 'リセット後の残り ' + amount, ko: '초기화 후 잔여량 ' + amount,
    es: 'Cuota restablecida. Queda ' + amount, fr: 'Quota réinitialisé. Il reste ' + amount,
  }
  return name + ' · ' + (labels[lang] ?? 'Quota reset. ' + amount + ' remaining')
}
