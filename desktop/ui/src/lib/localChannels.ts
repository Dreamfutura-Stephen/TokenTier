import type { localUsageAgents, RequestLog } from './usageMetrics'
import type { BillingConfig, BillingMode } from './billingTypes'
import { resolveBilling } from './billing.ts'

type LocalChannel = {
  agentType: keyof typeof localUsageAgents
  provider: string
  planType?: BillingMode | null
  planLabel?: string
  since?: number | null
}
type QuotaWindow = { minutes: number; remaining: number; reset?: number | null }
export type QuotaIssue = 'client' | 'login' | 'incompatible' | 'failed' | 'network' | 'noLimit'
type DetectedAgent = { expiresAt?: number; cached?: boolean; checked?: number; id: string; name: string; plan?: string; region?: 'cn' | 'en'; windows?: QuotaWindow[]; issue?: QuotaIssue }

export type CreditReading = { used: number; resetsAt?: number }
export type SubscriptionAccount = {
  creditUsage?: CreditReading
  id: string
  number: number
  key?: string
  maskedName?: string
  expiresAt?: number
  multiple: boolean
  current: boolean
  plan?: string | null
  region?: 'cn' | 'en' | null
  checked: number
  cached: boolean
  windows: QuotaWindow[]
}
type AccountPeriod = { id: string; number: number; start: number; end: number }

export function subscriptionId(account: SubscriptionAccount) {
  return account.id + '@' + account.number + (account.key ? '-' + account.key : '')
}

// Display hints are never account keys. Keep them out of history and usage exports.
export function accountDisplay(account: SubscriptionAccount, accounts: SubscriptionAccount[]) {
  const mask = account.maskedName
  if (mask && /^[\p{L}\p{N}._-]{3}\*{3}$/u.test(mask) && /\p{L}/u.test(mask)) {
    const duplicate = accounts.some(a => a.id === account.id && a.number !== account.number && a.maskedName === mask)
    return { maskedName: mask, ...(duplicate && { accountNumber: account.number }) }
  }
  return account.multiple ? { accountNumber: account.number } : {}
}

export function accountLabel(label: string, number?: number | null, zh = false, maskedName?: string) {
  if (number === null) return label + (zh ? '（未归属）' : ' (unassigned)')
  const ordinal = number === undefined ? '' : zh ? number + '号' : '#' + number
  if (!maskedName) return !ordinal ? label : label + (zh ? '（' + ordinal + '）' : ' ' + ordinal)
  const hint = [maskedName, ordinal].filter(Boolean).join(' · ')
  return label + (zh ? '（' + hint + '）' : ' (' + hint + ')')
}

export type LocalChannels = {
  channels: LocalChannel[]
  codexMode?: BillingMode | null
  quota: {
    creditUsage?: CreditReading
    checked: number; codexChecked?: number; signedOut?: boolean; cached?: boolean
    plan?: string; windows: QuotaWindow[]; installed?: DetectedAgent[]
    accounts?: SubscriptionAccount[]; accountPeriods?: AccountPeriod[]
  }
}

function providerOf(log: RequestLog) {
  return log.provider && log.provider.toLowerCase() !== 'unknown' ? log.provider.toLowerCase() : ''
}

// The native poller emits consecutive observations in time order. Search each
// account separately so overlapping evidence never resolves by array order.
function includesTimestamp(periods: AccountPeriod[], at: number) {
  let low = 0, high = periods.length
  while (low < high) {
    const mid = Math.floor((low + high) / 2)
    if (periods[mid].start <= at) low = mid + 1
    else high = mid
  }
  return low > 0 && at <= periods[low - 1].end
}

// A present-day login alone is not evidence for past usage.
export function applyLocalConfig(logs: RequestLog[], snapshot?: LocalChannels) {
  if (!snapshot || (!snapshot.channels.length && !snapshot.quota.accounts?.length)) return logs
  const timelines = new Map<string, { account: SubscriptionAccount; periods: AccountPeriod[] }[]>()
  for (const account of snapshot.quota.accounts ?? []) {
    const group = timelines.get(account.id) ?? []
    const periods = snapshot.quota.accountPeriods?.filter(p => p.id === account.id && p.number === account.number) ?? []
    group.push({ account, periods })
    timelines.set(account.id, group)
  }
  return logs.map(log => {
    if (log.routeAccount || (log.sources && !log.sources.includes('local')) || log.billingAccountId || log.channelId != null) return log
    const channel = snapshot.channels.find(c => c.agentType === log.agentType)
    const provider = providerOf(log)
    const configured = !log.planType && channel?.since && log.timestampSecs >= channel.since
      && (!provider || channel.provider.toLowerCase() === provider)
      ? { ...log, provider: provider ? log.provider : channel.provider, planType: channel.planType ?? undefined } : log
    const timelinesForAgent = timelines.get(log.agentType)
    if (!timelinesForAgent || log.sources?.some(s => s !== 'local')
      || (configured.planType && configured.planType !== 'subscription' && configured.planType !== 'codingplan')) return configured
    const expected = log.agentType === 'codex' ? 'openai' : 'minimax'
    const actual = providerOf(configured)
    if (actual && actual !== expected) return configured
    const owners = timelinesForAgent.filter(item => includesTimestamp(item.periods, log.timestampSecs))
    const account = owners.length === 1 ? owners[0].account : undefined
    if (!account || (log.planLabel && account.plan && log.planLabel !== account.plan)) {
      return configured.planType ? { ...configured, subscriptionNumber: null } : configured
    }
    return { ...configured, planType: 'subscription', planLabel: log.planLabel ?? account.plan ?? undefined,
      subscriptionNumber: account.number, subscriptionMultiple: account.multiple }
  })
}

export function channelUsage(logs: RequestLog[], config: BillingConfig) {
  const rows = new Map<string, { agent: string; provider: string; mode: BillingMode; tokens: number }>()
  for (const log of logs) {
    const { mode, account } = resolveBilling(log, config)
    const provider = providerOf(log)
    const key = JSON.stringify([log.agentType, provider, mode, account?.id])
    let row = rows.get(key)
    if (!row) {
      row = { agent: log.agentName || log.agentType, provider: account?.name || (provider ? log.provider : ''), mode, tokens: 0 }
      rows.set(key, row)
    }
    row.tokens += log.totalTokens
  }
  return Array.from(rows, ([key, row]) => ({ key, ...row })).sort((a,b) => b.tokens - a.tokens)
}

export function currentWindows(snapshot: LocalChannels | undefined, now: number, windows = snapshot?.quota.windows, checked = snapshot?.quota.checked, cached = false) {
  if (!snapshot || !checked || now < checked || (!cached && now - checked > 240)) return []
  return (windows ?? []).filter(w => w.minutes > 0 && (!cached || now - checked < w.minutes * 60) && w.remaining >= 0 && w.remaining <= 100
    && (w.reset == null || w.reset > now))
}
