import type { TFunction } from 'i18next'
import { subscriptionId, type LocalChannels, type SubscriptionAccount } from './localChannels.ts'
import { subscriptionWarnings } from './planExpiry.ts'
import type { NotificationConfig } from '../stores/notificationStore'

type Settings = Pick<NotificationConfig, 'quotaRefresh' | 'quotaEarlyReset' | 'quotaResetSoon' | 'resetLeadMinutes'>
type Reset = {
  type: 'quotaRefresh' | 'quotaEarlyReset'
  key: string
  name: string
  before: number
  percent: number
  deadline: number
}
type Event = Reset
  | { type: 'quotaResetSoon'; key: string; name: string; percent?: number; deadline: number }
  | { type: 'quotaEarlyReset'; key: string; name: string; amount: number; expiry?: number }
  | { type: 'quotaResetSoon'; key: string; name: string; amount: number; expiry: number }

// Only a current, numbered login can own a reminder.
function identified(data: LocalChannels, a: SubscriptionAccount, now: number) {
  return a.current && /^[a-f0-9]{16}$/.test(a.key ?? '')
    && Number.isSafeInteger(a.number) && a.number > 0
    && (!a.expiresAt || a.expiresAt > now)
    && (a.id !== 'codex' || (!data.quota.signedOut && !data.quota.cached && data.codexMode !== 'api' && data.codexMode !== 'local'))
}

function liveAccount(data: LocalChannels, a: SubscriptionAccount, now: number, estimate = false) {
  return identified(data, a, now) && (!a.cached || estimate)
    && Number.isSafeInteger(a.checked) && a.checked > 0 && a.checked <= now && (estimate || now - a.checked <= 240)
}

// Only completed polls carry vouchers. A voucher-only response can leave the
// account's *windows* cached. Use the independent Codex timestamp in that case.
function codexVouchers(data: LocalChannels | undefined, now: number) {
  if (!data?.quota.resetCredits || !Number.isFinite(now)) return
  const { checked, codexChecked, accounts, resetCredits } = data.quota
  if (!Number.isSafeInteger(checked) || checked <= 0 || checked > now) return
  const active = accounts?.filter(a => a.id === 'codex' && a.current)
  if (active?.length !== 1 || !identified(data, active[0], now)) return
  const account = active[0]
  const at = codexChecked ?? account.checked
  if (!Number.isSafeInteger(at) || at <= 0 || at > checked || now - at > 240
    || (account.cached ? codexChecked == null : account.checked !== at)) return
  const { availableCount, nextExpiry } = resetCredits
  if (!Number.isSafeInteger(availableCount) || availableCount < 0) return
  if (nextExpiry != null && (!Number.isSafeInteger(nextExpiry) || nextExpiry <= now || nextExpiry > 253402300799)) return
  return { account, availableCount, nextExpiry }
}

export function currentCodexCredits(data: LocalChannels | undefined, now: number):
  { number: number; availableCount: number; nextExpiry?: number } | undefined {
  const credits = codexVouchers(data, now)
  if (!credits) return
  const { account, availableCount, nextExpiry } = credits
  return { number: account.number, availableCount, ...(availableCount && nextExpiry ? { nextExpiry } : {}) }
}

function resetWindows(data: LocalChannels, now: number, preview = false) {
  const accounts = data.quota.accounts ?? []
  return subscriptionWarnings(data, now, preview).flatMap(row => {
    const account = accounts.find(a => subscriptionId(a) + ':' + row.minutes === row.key)
    // No more responses arrive while a Claude user waits for quota.
    // The desktop must still have just verified the same login and route.
    const estimate = preview && account?.id === 'claude' && account.cached
      && now >= data.quota.checked && now - data.quota.checked <= 240
      && now - account.checked < row.minutes * 60
    if (!account || !liveAccount(data, account, now, estimate) || !row.reset || row.reset > 253402300799
      || account.windows.filter(w => w.minutes === row.minutes).length !== 1) return []
    return [{ ...row, reset: row.reset, account, estimate }]
  })
}

export function confirmedResets(previous: LocalChannels | undefined, snapshot: LocalChannels, now: number): Reset[] {
  if (!previous?.quota.checked || !snapshot.quota.checked || previous.quota.checked >= snapshot.quota.checked) return []
  const prior = resetWindows(previous, previous.quota.checked)
  const changes: Reset[] = []
  for (const row of resetWindows(snapshot, now)) {
    const before = prior.find(p => p.key === row.key)
    if (!before || before.account.plan !== row.account.plan || before.account.region !== row.account.region
      || row.checked <= before.checked || row.checked - before.checked > 300 || row.percent <= before.percent) continue

    const start = row.reset - row.minutes * 60
    // Claude starts the next five-hour window with the next message.
    const resumed = row.account.id === 'claude' && row.minutes === 300
      && start >= before.reset && start <= row.checked + 60
    const scheduled = before.reset <= row.checked && (resumed || Math.abs(start - before.reset) < 60)
    // An early refill may keep the old deadline or start a fresh cycle between
    // samples. Ignore small corrections and clock skew around a normal boundary.
    const restarted = row.reset - before.reset >= 60 && start >= before.checked - 60 && start <= row.checked + 60
    const early = before.reset - row.checked > 60 && row.percent === 100 && before.percent <= 95
      && (restarted || row.reset === before.reset)
    if (!scheduled && !early) continue
    changes.push({
      type: scheduled ? 'quotaRefresh' : 'quotaEarlyReset', key: row.key, name: row.name,
      before: before.percent, percent: row.percent, deadline: before.reset,
    })
  }
  return changes
}

const storageKey = 'tokentier.quota-reminders.v1'
let session: Map<string, number> | undefined

function lastNotices() {
  if (session) return session
  session = new Map()
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey) ?? '{}')
    for (const [key, value] of Object.entries(saved).slice(-256)) {
      if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) session.set(key, value)
    }
  } catch { /* Fall back to session-only deduplication. */ }
  return session
}

// Store one deadline per login, window and event, plus the last available
// voucher count. No provider text, account labels, voucher IDs or usage data.
export function takeResetReminders(previous: LocalChannels | undefined, snapshot: LocalChannels | undefined, config: Settings, now: number) {
  const due: Event[] = []
  if (!snapshot?.quota.checked || snapshot.quota.checked > now
    || (!config.quotaRefresh && !config.quotaEarlyReset && !config.quotaResetSoon)) return due
  const seen = lastNotices()
  let changed = false
  function remember(key: string, value: number) {
    if ((seen.get(key) ?? 0) === value) return
    changed = true
    seen.delete(key)
    if (value) seen.set(key, value)
  }

  if (previous && (config.quotaRefresh || config.quotaEarlyReset)) {
    for (const event of confirmedResets(previous, snapshot, now)) {
      const key = event.type + '/' + event.key
      if (!config[event.type] || (seen.get(key) ?? 0) >= event.deadline) continue
      remember(key, event.deadline)
      due.push(event)
    }
  }

  if (config.quotaResetSoon) {
    for (const row of resetWindows(snapshot, now, true)) {
      if (row.percent === 100 || row.reset - now > config.resetLeadMinutes * 60
        || (row.account.expiresAt && row.account.expiresAt <= row.reset)) continue
      const key = 'soon/' + row.key
      const last = seen.get(key)
      // A corrected estimate for the same cycle must not trigger another
      // alert as soon as the old deadline passes. Allow a restarted cycle.
      if (last && (last > now || row.reset - last < row.minutes * 30)) continue
      remember(key, row.reset)
      due.push({ type: 'quotaResetSoon', key: row.key, name: row.name, deadline: row.reset, percent: row.estimate ? undefined : row.percent })
    }
  }

  const credits = codexVouchers(snapshot, now)
  if (credits && (config.quotaEarlyReset || config.quotaResetSoon)) {
    const { account, availableCount: amount, nextExpiry: expiry } = credits
    const key = 'credits/' + subscriptionId(account)
    const name = 'Codex #' + account.number
    const previousCount = seen.get(key) ?? 0
    // One expiring voucher does not imply the entire balance expires. If
    // first discovered inside the lead window, send just the timed notice.
    const soon = 'expiry/' + key + '/' + expiry
    if (config.quotaResetSoon && amount > 0 && expiry && expiry - now <= config.resetLeadMinutes * 60 && !seen.has(soon)) {
      due.push({ type: 'quotaResetSoon', key, name, amount, expiry })
      remember(soon, expiry)
      remember(key, amount)
    } else if (config.quotaEarlyReset || amount < previousCount) {
      if (amount > previousCount) due.push({ type: 'quotaEarlyReset', key, name, amount, expiry })
      remember(key, amount)
    }
  }

  if (changed) {
    while (seen.size > 256) seen.delete(seen.keys().next().value!)
    try { localStorage.setItem(storageKey, JSON.stringify(Object.fromEntries(seen))) } catch { /* Use session. */ }
  }
  return due
}

// Coalesce simultaneous 5-hour and weekly changes for one login. A voucher
// is a separate action and must never be presented as a balance change.
export function resetMessages(events: Event[], t: TFunction, language: string) {
  const messages = new Map<string, { type: Event['type']; title: string; body: string }>()
  const percent = new Intl.NumberFormat(language, { style: 'percent' })
  const time = (at: number) => new Date(at * 1000).toLocaleString(language, {
    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
  })
  for (const event of events) {
    const { type, name } = event
    const key = type + '/' + event.key.split(':')[0]
    if ('amount' in event) {
      if (event.type === 'quotaResetSoon') {
        const body = t('settings.resetCreditSoonBody', { name, amount: event.amount, time: time(event.expiry) })
        messages.set(key, { type, title: t('settings.resetCreditSoonTitle'), body })
        continue
      }
      const body = t('settings.resetCreditBody', { name, amount: event.amount })
        + (event.expiry ? (language.startsWith('zh') || language === 'ja' ? '' : ' ')
          + t('settings.resetCreditExpiry', { time: time(event.expiry) }) : '')
      messages.set(key, { type, title: t('settings.resetAvailableTitle'), body })
      continue
    }
    const title = type === 'quotaResetSoon' ? t('settings.resetSoonTitle')
      : type === 'quotaRefresh' ? t('settings.resetRegularTitle') : t('settings.resetEarlyTitle')
    let body: string
    if (event.type === 'quotaResetSoon') {
      const when = time(event.deadline)
      body = event.percent == null
        ? t('settings.resetClaudeEstimate', { name, time: when })
        : t('settings.resetSoonBody', { name, time: when, percent: percent.format(event.percent / 100) })
    } else {
      body = t('settings.resetRestoredBody', {
        name, before: percent.format(event.before / 100), after: percent.format(event.percent / 100),
      })
    }
    const group = messages.get(key)
    if (group) group.body += ' · ' + body
    else messages.set(key, { type, title, body })
  }
  return [...messages.values()]
}
