import type { TFunction } from 'i18next'
import type { NotificationConfig } from '../stores/notificationStore'

export const resetSources = {
  codex: { name: 'Codex', home: 'https://learn.chatgpt.com/docs/changelog', url: /^https:\/\/(?:learn\.chatgpt\.com\/docs\/changelog#[\w-]+$|openai\.com\/(?:index|news|blog)\/|help\.openai\.com\/en\/articles\/)/ },
  gemini: { name: 'Gemini', home: 'https://blog.google/products-and-platforms/products/gemini/',
    url: /^https:\/\/(?:blog\.google\/(?:innovation-and-ai|products-and-platforms)\/|antigravity\.google\/blog\/)/ },
  claude: { name: 'Claude', home: 'https://claude.com/changelog', url: /^https:\/\/(?:support\.claude\.com\/en\/articles\/|claude\.com\/changelog\/)/ },
  minimax: { name: 'MiniMax', home: 'https://code.minimax.io/docs/changelog', url: /^https:\/\/code\.minimax\.io\/docs\/changelog(?:[/#]|$)/ },
  cursor: { name: 'Cursor', home: 'https://cursor.com/changelog', url: /^https:\/\/cursor\.com\/changelog(?:[/#]|$)/ },
  copilot: { name: 'GitHub Copilot', home: 'https://blog.github.com/changelog/', url: /^https:\/\/(?:blog\.github\.com|github\.blog)\/changelog\// },
}
export type Provider = keyof typeof resetSources
export const focusProviders = ['codex', 'gemini'] as const
export type FocusProvider = typeof focusProviders[number]
export const isFocus = (provider: Provider): provider is FocusProvider => provider === 'codex' || provider === 'gemini'
export const providers = Object.keys(resetSources) as Provider[]

// Editorial examples are intentionally outside the delivery pipeline. They
// describe the provider's event date, not an account's grant or reset time.
const holidaySource = 'https://x.com/antigravity/status/2136234006907883978'
export const resetArchive = [
  { provider: 'gemini', date: '2026-12-24', title: 'resetFeedGemini', url: holidaySource },
  { provider: 'claude', date: '2026-12-21', title: 'resetFeedClaude', url: 'https://support.claude.com/en/articles/19096155-holiday-2026-usage-promotion' },
  { provider: 'codex', date: '2026-11-24', title: 'resetFeedCodex', url: 'https://help.openai.com/en/articles/20001498-how-resets-work-in-codex' },
  { provider: 'minimax', date: '2026-09-28', title: 'resetFeedMini', url: resetSources.minimax.home },
  { provider: 'gemini', date: '2026-05-19', title: 'resetFeedBonus', url: 'https://antigravity.google/blog/changes-to-antigravity-plans/' },
] as const

export type Announcement = { kind?: 'reset' | 'credit' | 'voucher'; provider: Provider; title: string; url: string; published: number; startsAt?: number }
type SignalKind = 'reset' | 'voucher' | 'both'
type Signal = {
  provider: FocusProvider
  author: string
  id: string
  published: number
  kind: SignalKind
  stage: 'hint' | 'preview' | 'reported'
  source?: string
  startsAt?: number
}
const feedCredits = {
  codex: 'https://tokenusage.dev/resets',
  gemini: 'https://tokenusage.dev/antigravity-reset',
  codexReset: 'https://codexreset.ai/',
} as const
const sourceLabels = {
  codex: 'tokenusage.dev · Codex', gemini: 'tokenusage.dev · Antigravity', codexReset: 'CodexReset', x: 'X API',
}
type Source = keyof typeof sourceLabels
type Health = 'ok' | 'partial' | 'limited' | 'unavailable' | 'unconfigured'
type SocialReport = {
  status: Health
  checked: number
  sources: Partial<Record<Source, Health>>
  entries: Signal[]
}

export function sourceCredit(source?: string) {
  if (source === feedCredits.codex || source === feedCredits.gemini) return 'Data: tokenusage.dev'
  if (source === feedCredits.codexReset) return 'CodexReset'
}

export function affectedSources(report?: SocialReport) {
  return (Object.keys(sourceLabels) as Source[])
    .filter(key => report?.sources?.[key] && report.sources[key] !== 'ok')
    .map(key => sourceLabels[key])
}

function sourceKey(post: Signal): Source | undefined {
  if (post.source === undefined) return 'x'
  if (post.source === feedCredits[post.provider]) return post.provider
  if (post.provider === 'codex' && post.source === feedCredits.codexReset) return 'codexReset'
}
export type FeedResult = { ok: Provider[]; partial?: Provider[]; entries: Announcement[]; social?: SocialReport }
type Settings = Pick<NotificationConfig, 'resetFeeds' | 'resetSocial' | 'quotaEarlyReset' | 'quotaResetSoon' | 'resetLeadMinutes' | 'resetPriorityOnly' | 'resetAt'>
const day = 86400
// A post doesn't identify a provider's event. Group nearby staff reports
// only with resets on the same product, never with credits or vouchers.
const nearby = (a: number, b: number) => Math.abs(a - b) <= 12 * 3600

export function socialLink(url: unknown, provider?: Provider): url is string {
  if (typeof url !== 'string') return false
  const match = /^https:\/\/x\.com\/(thsottiaux|_mohansolo|_anshulr)\/status\/[1-9]\d{0,19}$/.exec(url)
  return !!match && (!provider || provider === (match[1] === 'thsottiaux' ? 'codex' : 'gemini'))
}

export function socialStatus(report: SocialReport | undefined, now: number) {
  if (!report || !Number.isSafeInteger(report.checked) || report.checked > now + 300
    || now - report.checked > 10800 || !Array.isArray(report.entries)) return 'unavailable'
  return report.status
}

const overlaps = (a: SignalKind, b: SignalKind) => a === 'both' || b === 'both' || a === b

export function visibleSocial(result: FeedResult | undefined, now: number) {
  const signals: (Signal & { url: string })[] = []
  const report = result?.social
  if (!report || !['ok', 'partial'].includes(socialStatus(report, now))) return signals
  // A confirmed reset must still mask the post once its countdown expires.
  const official = validatedAnnouncements(result, now, true)
  const recent = report.entries.filter(post => post && isFocus(post.provider) && typeof post.author === 'string'
    && typeof post.id === 'string' && /^[1-9]\d{0,19}$/.test(post.id)
    && ['hint', 'preview', 'reported'].includes(post.stage)
    && (post.kind === 'reset' || (post.provider === 'codex' && ['voucher', 'both'].includes(post.kind)))
    && Number.isSafeInteger(post.published) && post.published <= report.checked
    && post.published <= now && now - post.published < day)
    .sort((a, b) => Number(a.stage === 'hint') - Number(b.stage === 'hint') || b.published - a.published)
  for (const post of recent) {
    const key = sourceKey(post)
    if (!key || !['ok', 'partial'].includes(report.sources?.[key] ?? '')) continue
    const unresolved = post.author === '' && post.stage === 'hint' && key !== 'x'
    const url = 'https://x.com/' + (unresolved ? 'i' : post.author) + '/status/' + post.id
    if (!unresolved && !socialLink(url, post.provider)) continue
    // An estimated time from CodexReset is for display only. The official
    // countdown path above never receives third-party data.
    const startsAt = key === 'codexReset' && post.stage === 'preview' ? post.startsAt : undefined
    if (startsAt !== undefined && (!Number.isSafeInteger(startsAt) || startsAt <= now || startsAt > post.published + 90 * day)) continue
    if (signals.some(e => e.id === post.id)) continue
    const covered = (kind: SignalKind) => official.some(e => e.provider === post.provider
      && (e.kind ?? 'reset') === kind && nearby(e.published, post.published))
      || signals.some(e => e.provider === post.provider && overlaps(e.kind, kind) && nearby(e.published, post.published))
    // A banked grant may still be pending after the automatic reset is confirmed.
    const reset = post.kind !== 'voucher' && !covered('reset')
    const voucher = post.kind !== 'reset' && !covered('voucher')
    if (!reset && !voucher) continue
    const kind = reset && voucher ? 'both' : reset ? 'reset' : 'voucher'
    signals.push({ ...post, kind, url, startsAt })
  }
  return signals
}

// Also check links restored from the notification inbox. They can outlive
// the native fetch that supplied them or be edited in local storage.
export function officialLink(url: unknown, provider?: Provider): url is string {
  if (typeof url !== 'string' || url.length > 512 || !/^https:\/\/[a-z0-9.-]+\/[a-zA-Z0-9_./%#-]+$/.test(url)) return false
  if (url.includes('..') || /%(?:2e|2f|5c)/i.test(url)) return false
  if ((!provider || provider === 'gemini') && url === holidaySource) return true
  return providers.some(id => (!provider || id === provider) && resetSources[id].url.test(url))
}

export function visibleAnnouncements(result: FeedResult, now: number, priorityOnly = false) {
  return validatedAnnouncements(result, now, priorityOnly).filter(entry => !entry.startsAt || entry.startsAt > now)
}

function validatedAnnouncements(result: FeedResult, now: number, priorityOnly: boolean) {
  return result.entries.filter(entry => {
    if (!entry || entry.url === holidaySource || (priorityOnly && !isFocus(entry.provider))
      || (entry.kind !== undefined && !['reset', 'credit', 'voucher'].includes(entry.kind))
      || !providers.includes(entry.provider) || !result.ok.includes(entry.provider)
      || !officialLink(entry.url, entry.provider) || typeof entry.title !== 'string' || !entry.title.trim()
      || entry.title.length > 240 || /[\p{Cc}\u202a-\u202e\u2066-\u2069<>]/u.test(entry.title)
      || !Number.isSafeInteger(entry.published) || entry.published <= 0 || entry.published > now) return false
    if (entry.startsAt == null) return now - entry.published < 3 * day
    return Number.isSafeInteger(entry.startsAt) && entry.startsAt > entry.published && entry.startsAt > now - day && entry.startsAt <= entry.published + 90 * day
  }).sort((a, b) => Number(isFocus(b.provider)) - Number(isFocus(a.provider))
    || (a.startsAt ?? Infinity) - (b.startsAt ?? Infinity) || b.published - a.published)
}

// The local reminder clock can tick frequently. Network checks are hourly
// for every subscription scope, including Codex and Gemini only.
export function feedCheckDue(checked: number, now: number) {
  return !checked || now < checked || now - checked >= 3600
}

export const feedTitles = {
  reset: ['settings.resetFeedNew', 'settings.resetFeedSoon'],
  credit: ['settings.resetFeedCredit', 'settings.resetFeedCreditSoon'],
  voucher: ['settings.resetFeedVoucher', 'settings.resetFeedVoucherSoon'],
} as const

const seenKey = 'tokentier.official-resets.v1'
let seen: Set<string> | undefined

type Notice = { type: 'quotaEarlyReset' | 'quotaResetSoon'; title: string; body: string; officialUrl?: string; socialUrl?: string; socialSource?: string }
export function takeAnnouncements(result: FeedResult | undefined, config: Settings, now: number, t: TFunction,
  language: string, accountDeadlines: number[] = [], confirm?: (url: string, notice: Notice) => void) {
  const due: Notice[] = []
  if (!config.quotaEarlyReset && !config.quotaResetSoon) return due
  if (!seen) {
    seen = new Set()
    try {
      const stored = JSON.parse(localStorage.getItem(seenKey) ?? '[]')
      if (Array.isArray(stored)) for (const s of stored.slice(-128)) if (typeof s === 'string') seen.add(s)
    } catch { /* De-duplicate within this session. */ }
  }
  const localTime = (value: number) => new Date(value * 1000).toLocaleString(language, { dateStyle: 'medium', timeStyle: 'short' })
  const entries = config.resetFeeds && result ? validatedAnnouncements(result, now, config.resetPriorityOnly) : []
  const recordedKey = (id: FocusProvider, at: number) => 'recorded/' + id + '/' + Math.floor(at / 60)
  let changed = false
  // Keep cross-source matches across restarts and transient feed outages.
  // A confirmed item consumes one pending notice, leaving distinct official
  // schedules and their lead-time reminders independent.
  // Keep existing reset markers valid, distinguishing banked grants from
  // automatic resets even if a product announces both on the same day.
  function tierKey(tier: 'post' | 'official', kind: SignalKind, provider: Provider) {
    return (kind === 'reset' ? tier : tier + '-' + kind) + '/' + provider + '/'
  }
  function previous(tier: 'post' | 'official', provider: Provider, published: number, kind: SignalKind) {
    const prefix = tierKey(tier, kind, provider)
    return [...seen!].reverse().find(key => key.startsWith(prefix) && nearby(Number(key.split('/')[2]), published))
  }
  for (const { provider, url, title, published, startsAt, kind = 'reset' } of entries) {
    const name = resetSources[provider].name
    const key = url + '|' + published
    // Cross-posts on the product feed and corporate news share a single alert.
    const soon = startsAt && isFocus(provider) ? [provider, kind, startsAt].join('|') : key + '|soon|' + startsAt
    const publishedKey = startsAt && isFocus(provider) ? 'published/' + soon : key
    const [generalTitle, timedTitle] = feedTitles[kind]
    const matchable = isFocus(provider) && kind !== 'credit'
    const officialKey = tierKey('official', kind === 'voucher' ? 'voucher' : 'reset', provider) + published
    const bulletin = (): Notice => {
      const schedule = startsAt ? t(kind === 'reset' ? 'settings.resetFeedSchedule' : 'settings.resetFeedStart',
        { time: localTime(startsAt) }) + ' · ' : ''
      return { type: 'quotaEarlyReset', title: t(generalTitle, { name }),
        body: schedule + t('settings.resetFeedBody', { title }), officialUrl: url }
    }
    const inWindow = startsAt && config.quotaResetSoon && startsAt - now <= config.resetLeadMinutes * 60
    const pending = matchable && !seen.has(key) && previous('post', provider, published, kind)
    if (pending) {
      const original = pending.split('/').slice(3).join('/')
      if (socialLink(original, provider)) confirm?.(original, bulletin())
      // Avoid a second push when confirmation first arrives inside the
      // lead window. A future window still has its own timed reminder.
      if (inWindow) {
        seen.add(soon)
        if (kind === 'reset') seen.add(recordedKey(provider, startsAt))
      }
      seen.delete(pending)
      seen.add(officialKey)
      seen.add(publishedKey)
      seen.add(key)
      changed = true
    }
    if (startsAt && startsAt <= now) continue
    // On startup the local reminder can run before the public request completes.
    if (startsAt && isFocus(provider) && kind === 'reset' && config.resetAt?.[provider]
      && recordedKey(provider, config.resetAt[provider]) === recordedKey(provider, startsAt)
      && seen.has(recordedKey(provider, startsAt))) continue
    // A newly discovered event already inside its lead window gets one
    // timed heads-up, not a second general announcement at the same time.
    if (startsAt && inWindow && !seen.has(soon)) {
      const time = localTime(startsAt)
      due.push({ type: 'quotaResetSoon', title: t(timedTitle, { name }),
        body: t(kind === 'reset' ? 'settings.resetFeedAt' : 'settings.resetFeedNotifyAt', { time }), officialUrl: url })
      seen.add(soon)
      seen.add(publishedKey)
      seen.add(key)
      if (isFocus(provider) && kind === 'reset') seen.add(recordedKey(provider, startsAt))
    } else if (config.quotaEarlyReset && now - published < day && !seen.has(publishedKey) && !seen.has(key)) {
      due.push(bulletin())
      seen.add(publishedKey)
      seen.add(key)
    }
    if (matchable && seen.has(key) && !seen.has(officialKey)) {
      seen.add(officialKey)
      changed = true
    }
  }
  if (config.resetFeeds && config.resetSocial && config.quotaEarlyReset) {
    const titles = {
      reset: 'settings.resetSocialTitle', voucher: 'settings.resetSocialVoucherTitle', both: 'settings.resetSocialBothTitle',
    }
    for (const { provider, url, published, author, kind, stage, source } of visibleSocial(result, now)) {
      if (stage !== 'preview' || seen.has(url)) continue
      const kinds: SignalKind[] = kind === 'both' ? ['reset', 'voucher'] : [kind]
      const fresh = kinds.filter(k => !previous('official', provider, published, k) && !previous('post', provider, published, k))
      if (!fresh.length) continue
      const title = titles[fresh.length === 2 ? 'both' : fresh[0]]
      due.push({ type: 'quotaEarlyReset', title: t(title, { name: resetSources[provider].name }),
        body: t('settings.resetSocialBody', { author: '@' + author }), socialUrl: url, socialSource: source })
      seen.add(url)
      for (const k of fresh) seen.add(tierKey('post', k, provider) + published + '/' + url)
    }
  }
  // A time copied from the provider's usage page can work offline. It has
  // no public source URL and can never confirm a balance change.
  if (config.quotaResetSoon) for (const provider of focusProviders) {
    const at = config.resetAt?.[provider]
    if (!at || !Number.isSafeInteger(at) || at <= now || at - now > config.resetLeadMinutes * 60) continue
    const key = recordedKey(provider, at)
    if (seen.has(key)) continue
    seen.add(key)
    changed = true
    if (provider === 'codex' && accountDeadlines.some(end => Math.floor(end / 60) === Math.floor(at / 60))) continue
    due.push({ type: 'quotaResetSoon', title: t('settings.resetFeedManualTitle', { name: resetSources[provider].name }),
      body: t('settings.resetFeedManualBody', { time: localTime(at) }) })
  }
  if (changed || due.length) {
    seen = new Set([...seen].slice(-128))
    try { localStorage.setItem(seenKey, JSON.stringify([...seen])) } catch { /* Use memory only. */ }
  }
  return due
}
