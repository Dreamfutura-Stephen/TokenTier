import type { localUsageAgents, RequestLog } from './usageMetrics'
import type { BillingConfig, BillingMode } from './billingTypes'
import { mPlanCycle, mPlanTitle } from './subscriptionRules.ts'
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
type DetectedAgent = { creditUsage?: CreditReading; expiresAt?: number; cached?: boolean; checked?: number; id: string; name: string; plan?: string; region?: 'cn' | 'en'; windows?: QuotaWindow[]; issue?: QuotaIssue }

export type CreditReading = {
  /** Rolling 24-hour buckets, oldest first. */
  week?: { daily: number[]; estimated: boolean }
  checkedAt?: number; used?: number; limit?: number; balance?: number; resetsAt?: number; balanceChange?: number; changedAt?: number
}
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
export type AccountHint = Pick<SubscriptionAccount, 'id' | 'number' | 'maskedName'>

export function accountDisplay(account: AccountHint, visible: AccountHint[]) {
  const peers = visible.filter(a => a.id === account.id && a.number !== account.number)
  if (!peers.length) return {}
  const mask = account.maskedName
  if (mask && /^[\p{L}\p{N}._-]{3}\*{3}$/u.test(mask) && /\p{L}/u.test(mask)) {
    const duplicate = peers.some(a => a.maskedName === mask)
    return { maskedName: mask, ...(duplicate && { accountNumber: account.number }) }
  }
  return { accountNumber: account.number }
}

// Count the accounts that survived row filtering, not all logins ever observed.
export function labelAccountRows<T extends object>(accounts: Map<T, AccountHint>) {
  const visible = [...accounts.values()]
  for (const [row, account] of accounts) Object.assign(row, accountDisplay(account, visible))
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

// A current login can suggest a plan only for unassigned native events within
// its live windows. It never establishes historical ownership or a debit.
function currentMPlan(snapshot: LocalChannels, now: number) {
  const { quota, channels } = snapshot
  if (channels.some(c => c.agentType === 'minimax' &&
    (c.provider.toLowerCase() !== 'minimax' || (c.planType && c.planType !== 'subscription')))) return
  const accounts = quota.accounts?.filter(a => a.id === 'minimax') ?? []
  const installed = quota.installed?.filter(a => a.id === 'minimax') ?? []
  const source = accounts.length ? accounts[0] : installed[0]
  if (!source || source.cached || !source.plan || (source.expiresAt != null && source.expiresAt <= now)) return
  if (accounts.length ? accounts.length !== 1 || !accounts[0].current || accounts[0].multiple
    : installed.length !== 1 || installed[0].issue) return
  if (quota.accountPeriods?.some(p => p.id === 'minimax' && p.number !== accounts[0]?.number)) return
  const title = mPlanTitle(source.plan)
  if (!title || channels.some(c => c.agentType === 'minimax' && c.planLabel && mPlanTitle(c.planLabel) !== title)) return
  const windows = currentWindows(snapshot, now, source.windows ?? [], source.checked ?? quota.checked)
  const available = (at: number, minutes: number) => windows.some(w => w.minutes === minutes &&
    w.remaining > 0 && w.reset != null && at >= w.reset - minutes * 60)
  return (log: RequestLog) => {
    if (!log.model || log.timestampSecs > now || !available(log.timestampSecs, 10080)) return
    const cycle = mPlanCycle(title, log.model)
    if (cycle === 'weekly' || (cycle === 'fiveWeekly' && available(log.timestampSecs, 300))) return title
  }
}

export function applyLocalConfig(logs: RequestLog[], snapshot?: LocalChannels, now = snapshot?.quota.checked ?? 0) {
  if (!snapshot) return logs
  const suggest = currentMPlan(snapshot, now)
  if (!suggest && !snapshot.channels.length && !snapshot.quota.accounts?.length) return logs
  const timelines = new Map<string, { account: SubscriptionAccount; periods: AccountPeriod[] }[]>()
  for (const account of snapshot.quota.accounts ?? []) {
    const group = timelines.get(account.id) ?? []
    const periods = snapshot.quota.accountPeriods?.filter(p => p.id === account.id && p.number === account.number) ?? []
    group.push({ account, periods })
    timelines.set(account.id, group)
  }
  return logs.map(log => {
    if (log.routeAccount || log.sources?.some(s => s !== 'local') || log.sources?.length === 0 || log.billingAccountId || log.channelId != null) return log
    const channel = snapshot.channels.find(c => c.agentType === log.agentType)
    const provider = providerOf(log)
    const configured = !log.planType && channel?.since && log.timestampSecs >= channel.since
      && (!provider || channel.provider.toLowerCase() === provider)
      ? { ...log, provider: provider ? log.provider : channel.provider, planType: channel.planType ?? undefined,
        ...(channel.planType === 'subscription' && !log.planLabel && channel.planLabel && { planLabel: channel.planLabel }) } : log
    const timelinesForAgent = timelines.get(log.agentType)
    if (configured.planType && configured.planType !== 'subscription' && configured.planType !== 'codingplan') return configured
    if (!timelinesForAgent && log.agentType !== 'minimax') return configured
    const expected = log.agentType === 'codex' ? 'openai' : 'minimax'
    const actual = providerOf(configured)
    if (actual && actual !== expected) return configured
    const nativeMini = log.agentType === 'minimax' && !configured.planType
    if (nativeMini && (actual !== 'minimax' || !log.eventId?.startsWith('minimax:') || log.media
      || log.excludedReason || log.debit != null || log.billedAmount != null)) return configured
    const owners = timelinesForAgent?.filter(item => includesTimestamp(item.periods, log.timestampSecs)) ?? []
    if (nativeMini && !owners.length && !log.planLabel && log.subscriptionNumber === undefined) {
      const inferredPlan = suggest?.(log)
      if (inferredPlan) return { ...log, inferredPlan }
    }
    if (!timelinesForAgent) return configured
    const account = owners.length === 1 ? owners[0].account : undefined
    const title = account?.plan && mPlanTitle(account.plan)
    if (nativeMini && (!title || !log.model || !mPlanCycle(title, log.model))) return configured
    if (!account || (configured.planLabel && account.plan && configured.planLabel !== account.plan)) {
      return configured.planType ? { ...configured, subscriptionNumber: null } : configured
    }
    return { ...configured, planType: 'subscription', planLabel: configured.planLabel ?? account.plan ?? undefined,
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
