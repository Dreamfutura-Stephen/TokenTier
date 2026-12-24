import { addMedia, type MediaTotals } from './mediaUsage.ts'
import { resolveBilling, type ApiDeductions } from './billing.ts'
import type { BillingConfig, BillingMode } from './billingTypes'
import { currentWindows, labelAccountRows, type AccountHint, type CreditReading, type LocalChannels, type QuotaIssue, type SubscriptionAccount } from './localChannels.ts'
import { localUsageAgents, type RequestLog } from './usageMetrics.ts'
import type { RelayPlatform } from './relayPlatforms'
import type { Channel } from '../stores/gatewayStore'

export function canQueryBalance(ch: Channel, channels: Channel[]) {
  const endpoint = ch.baseUrl?.trim().replace(/\/$/, '')
  return ch.status === 'ACTIVE' && ch.planType === 'api' && /^[!-~]+$/.test(ch.apiKey?.trim() ?? '')
    && !!endpoint && /^https:\/\/api\.deepseek\.com(?:\/(?:v1|beta|anthropic))?$/.test(endpoint)
    && channels.filter(item => item.id === ch.id).length === 1
}

export function channelQuota(ch: Channel, now: number) {
  const expires = Date.parse(ch.expiresAt ?? '')
  const expired = Number.isFinite(expires) && expires <= now * 1000
  const unit = ch.quotaUnit ?? (ch.balance != null ? 'balance' : ch.usedPercent != null ? 'percent' : undefined)
  const limit = unit === 'percent' ? 100 : unit === 'balance' ? ch.balanceLimit ?? ch.quotaLimit : ch.quotaLimit
  const used = unit === 'percent' ? ch.usedPercent ?? ch.quotaUsed : ch.quotaUsed
  const left = unit === 'balance' && ch.balance != null ? ch.balance
    : used != null && used >= 0 && limit != null && limit > 0 ? Math.max(0, limit - used) : undefined
  const remaining = !expired && Number.isFinite(left) ? left : undefined
  const percent = remaining != null && limit != null && limit > 0
    ? Math.min(100, Math.max(0, remaining / limit * 100)) : undefined
  return { unit, remaining, percent, limit, expired }
}

export type CreditUsage = CreditReading & {
  kind: 'account' | 'key' | 'billing' | 'reported'
  accountUsed?: number
  platform?: RelayPlatform
}

function credits(value: number | undefined) {
  return value != null && Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER ? value : undefined
}

export function creditProgress({ week, balance, used, limit }: CreditReading) {
  if (!week || week.estimated !== false || !Array.isArray(week.daily) || week.daily.length !== 7
    || week.daily.some(n => credits(n) == null)) return
  const total = week.daily.reduce((sum, n) => sum + n, 0)
  if (!(total > 0) || credits(total) == null) return
  const remaining = balance ?? (used != null && limit != null ? Math.max(0, limit - used) : undefined)
  return { total, ratio: remaining == null ? undefined : total / (total + remaining) }
}

function finiteAmount(value: number | undefined) {
  return value != null && Number.isFinite(value) && value >= 0 ? value : undefined
}

function meter(remaining: number | undefined, limit: number | undefined) {
  const percent = remaining != null && limit != null && limit > 0
    ? Math.max(0, Math.min(100, 100 * remaining / limit)) : undefined
  return { remaining, limit, percent }
}

// Unlimited keys have no cap. Account remaining and used can still form a bar
// when both readings share the displayed unit.
export function relayMeter(relay: NonNullable<QuotaRow['relay']>, now: number) {
  const expired = relay.expiresAt != null && relay.expiresAt <= now
  if (expired) return { remaining: undefined, limit: undefined, percent: undefined, expired: true }
  if (!relay.unlimited) {
    return { ...meter(relay.remaining ?? undefined, relay.limit ?? undefined), expired: false }
  }
  const remaining = finiteAmount(relay.accountRemaining)
  const used = finiteAmount(relay.accountUsed)
    ?? (relay.unit === 'credits' && Number.isSafeInteger(relay.accountUsedCredits) ? relay.accountUsedCredits : undefined)
  const limit = remaining != null && used != null && remaining + used > 0 ? remaining + used : undefined
  return { ...meter(remaining, limit), expired: false }
}

function relayCredits(relay: NonNullable<QuotaRow['relay']>): CreditUsage | undefined {
  const platform = relay.platform
  const key = platform === 'new-api'
  if (!key && !['one-api', 'one-hub', 'done-hub'].includes(platform)) return
  const used = Number.isSafeInteger(relay.usedCredits) ? credits(relay.usedCredits) : undefined
  const accountUsed = key && Number.isSafeInteger(relay.accountUsedCredits) ? credits(relay.accountUsedCredits) : undefined
  if (used != null || accountUsed != null) return { kind: key ? 'key' : 'billing', used, accountUsed, platform }
}

// A wallet balance is independent of the spending counter and its reset time.
// Neither value can be derived from subscription percentages or token totals.
export function subscriptionCredits(snapshot: LocalChannels | undefined, now: number, id: string, account?: SubscriptionAccount): CreditUsage | undefined {
  if (!snapshot || !Number.isFinite(now) || (id !== 'codex' && id !== 'minimax')) return
  const q = snapshot.quota
  if (id === 'codex' && (q.signedOut || snapshot.codexMode === 'api')) return
  if (account ? account.id !== id : q.accounts?.some(a => a.id === id)) return
  const device = id === 'minimax' ? q.installed?.find(a => a.id === id) : undefined
  if (device?.issue === 'login') return
  const source = account ?? (id === 'codex' ? q : device)
  const reading = source?.creditUsage
  if (!reading || !source) return
  const week = creditProgress(reading) ? reading.week : undefined
  // MiniMax may refresh the wallet while quota windows are still cached.
  const walletAt = id === 'minimax' && (!account || account.current) ? reading.checkedAt : undefined
  const cached = source.cached && walletAt == null
  const checked = walletAt ?? account?.checked ?? (id === 'codex' ? q.codexChecked : device?.checked) ?? q.checked
  if (!Number.isFinite(checked) || checked <= 0 || now < checked) return
  if (cached) {
    if (!account || !(account.number > 0)) return
  } else if ((account && !account.current) || now - checked > 240) return
  const { resetsAt } = reading
  const active = resetsAt == null ? !cached : (Number.isSafeInteger(resetsAt) && resetsAt > now && resetsAt <= 253402300799)
  const balance = cached ? undefined : credits(reading.balance)
  const used = active ? credits(reading.used) : undefined
  const limit = used != null ? credits(reading.limit) : undefined
  if (balance == null && used == null && !(week && (account?.plan || account?.windows.length))) return
  return { kind: 'account', ...(week && { week }), ...(balance != null && { balance }),
    ...(used != null && { used }),
    ...(limit != null && { limit }), ...(resetsAt != null && (used != null || limit != null) && { resetsAt }) }
}

export type QuotaRow = {
  creditUsage?: CreditUsage
  id: string
  name: string
  detail?: string
  mode: BillingMode
  windows?: ReturnType<typeof currentWindows>
  tokens?: number
  media?: MediaTotals
  channel?: Channel
  quota?: ReturnType<typeof channelQuota>
  query?: boolean
  accountId?: string
  maskedName?: string
  accountNumber?: number | null
  manualUnit?: string
  relay?: BillingConfig['accounts'][number]['relay']
  cachedAt?: number
  device?: string
  deviceTokens?: number
  issue?: QuotaIssue | 'loading' | 'expired'
}

export function quotaRows(snapshot: LocalChannels | undefined, channels: Channel[], logs: RequestLog[], config: BillingConfig, now: number, deductions?: ApiDeductions) {
  const rows = new Map<string, QuotaRow>()
  const linked = new Map<string, QuotaRow>()
  function link(row: QuotaRow, account: BillingConfig['accounts'][number]) {
    row.accountId = account.id
    linked.set(account.id, row)
    // A site balance already includes the debits seen in local proxy logs.
    if (account.mode === 'api' && account.relay) {
      const relay = account.relay
      const { remaining, limit, percent, expired } = relayMeter(relay, now)
      row.relay = relay
      row.creditUsage = expired ? undefined : relayCredits(relay)
      row.query = false
      row.manualUnit = relay.unit
      row.quota = { unit: relay.unit === 'credits' ? 'credits' : 'balance', remaining, limit, expired, percent }
      return
    }
    const manual = account.apiQuota
    if (account.mode !== 'api' || !manual) return
    const { limit, unit } = manual
    const debit = deductions?.get(account.id)
    const remaining = debit?.remaining ?? manual.remaining
    // A manual balance or a local deduction cannot confirm provider spending.
    row.creditUsage = undefined
    row.manualUnit = unit
    row.quota = {
      unit: unit === 'credits' || unit === 'requests' || unit === 'tokens' ? unit : 'balance',
      remaining, limit, expired: false, percent: limit ? 100 * remaining / limit : undefined,
    }
  }
  const active = channels.filter(ch => ch.status === 'ACTIVE' && ch.vendorType !== 'Local' && ch.planType !== 'local')

  for (const [index, ch] of active.entries()) {
    const quota = channelQuota(ch, now)
    const account = ch.billingAccountId ? config.accounts.find(a => a.id === ch.billingAccountId)
      : config.accounts.find(a => a.channelId === ch.id && a.mode === 'api')
    const mode = ch.planType === 'codingplan' ? 'subscription' : ch.planType ?? account?.mode ?? 'unknown'
    // Skip bundled placeholder channels, which have neither a plan nor a measured quota.
    if (mode === 'unknown' && !quota.unit) continue
    const row: QuotaRow = {
      id: 'channel-' + index, name: ch.name, detail: ch.planLabel, mode,
      channel: ch, quota, query: canQueryBalance(ch, channels),
    }
    if (quota.unit === 'credits' && !quota.expired && credits(ch.quotaUsed) != null) {
      row.creditUsage = { kind: 'reported', used: ch.quotaUsed }
    }
    rows.set(row.id, row)
    // Never repeat account-wide usage on every channel sharing the same account.
    if (account && account.mode === mode && active.filter(c => c.billingAccountId ? c.billingAccountId === account.id : c.id === account.channelId).length === 1) {
      link(row, account)
      if (account.name !== ch.name) row.detail = account.name
    }
  }
  for (const account of config.accounts) {
    if (account.mode === 'local' || linked.has(account.id)) continue
    const row = { id: 'account-' + account.id, name: account.name, mode: account.mode, detail: account.plan }
    rows.set(row.id, row)
    link(row, account)
  }

  const accounts = snapshot?.quota.accounts ?? []
  const accountRows = new Map<QuotaRow, AccountHint>()
  const byAgent = new Map<string, QuotaRow[]>()
  function local(agent: string, provider: string, mode: BillingMode, plan?: string, number?: number | null) {
    const tier = mode === 'subscription' ? plan : undefined
    const id = JSON.stringify([agent, provider.toLowerCase(), mode, tier, number])
    let row = rows.get(id)
    if (!row) {
      row = { id, name: localUsageAgents[agent as keyof typeof localUsageAgents] ?? agent, detail: tier || provider, mode }
      rows.set(id, row)
      if (number != null) {
        const account = accounts.find(a => a.id === agent && a.number === number)
        accountRows.set(row, account ?? { id: agent, number })
      }
      const group = byAgent.get(agent)
      if (group) group.push(row)
      else byAgent.set(agent, [row])
    }
    if (number === null) row.accountNumber = null
    return row
  }
  const identified = new Set(accounts.map(a => a.id))
  const byAccount = new Map<string, QuotaRow>()
  for (const account of accounts) {
    const cached = account.cached || !account.current
    const windows = currentWindows(snapshot, now, account.windows, account.checked, cached)
    const reading = subscriptionCredits(snapshot, now, account.id, account)
    if (!windows.length && !reading && (!account.current || (account.creditUsage && !account.plan))) continue
    const row = local(account.id, account.id === 'codex' ? 'OpenAI' : 'MiniMax', 'subscription', account.plan ?? undefined, account.number)
    row.windows = windows
    row.creditUsage = reading
    row.name = snapshot?.quota.installed?.find(a => a.id === account.id)?.name ?? row.name
    if (cached && (windows.length || reading)) row.cachedAt = account.checked
    byAccount.set(account.id + ':' + account.number, row)
  }
  const cachedAt = snapshot?.quota.cached ? snapshot.quota.codexChecked : undefined
  const windows = snapshot?.codexMode === 'api' ? [] : currentWindows(snapshot, now, snapshot?.quota.windows,
    snapshot?.quota.codexChecked ?? snapshot?.quota.checked, !!cachedAt)
  const codex = snapshot?.channels.find(c => c.agentType === 'codex' && c.provider.toLowerCase() === 'openai')
  const mode = snapshot?.codexMode ?? codex?.planType
  const creditUsage = subscriptionCredits(snapshot, now, 'codex')
  if ((!identified.has('codex') && (windows.length || creditUsage || mode === 'subscription')) || mode === 'api') {
    const row = local('codex', 'OpenAI', mode ?? 'subscription', snapshot?.quota.plan)
    row.windows = windows
    if (mode !== 'api') row.creditUsage = creditUsage
    if (cachedAt && windows.length) row.cachedAt = cachedAt
  }
  for (const ch of snapshot?.channels ?? []) {
    if (ch !== codex && ((ch.planType === 'subscription' && !identified.has(ch.agentType)) || ch.planType === 'api')) {
      local(ch.agentType, ch.provider, ch.planType, ch.planLabel)
    }
  }
  let onlyMiniMaxDeviceUsage = true
  for (const log of logs) {
    const measured = log.usageAvailable !== false && Number.isFinite(log.totalTokens)
    if (!measured && !log.media) continue
    const { account, mode, conflict } = resolveBilling(log, config)
    if (log.agentType === 'minimax' && (account || conflict || mode !== 'unknown' || log.channelId != null
      || log.provider !== 'minimax' || !log.eventId?.startsWith('minimax:') || log.media)) {
      onlyMiniMaxDeviceUsage = false
    }
    if (conflict || mode === 'local') continue
    const number = mode === 'subscription' ? log.subscriptionNumber : undefined
    const row = account ? linked.get(account.id)
      : log.channelId != null ? Array.from(rows.values()).find(r => r.channel?.id === log.channelId)
      : byAccount.get(log.agentType + ':' + number)
        ?? local(log.agentType, log.provider?.toLowerCase() === 'unknown' ? '' : log.provider || '', mode, log.planLabel, number)
    if (row && measured) row.tokens = (row.tokens ?? 0) + log.totalTokens
    if (row && log.media) row.media = addMedia(row.media ?? {}, log)
  }
  // An installation says nothing about billing or which account paid for past calls.
  // In particular, the mmx CLI and MiniMax Code may have different logins.
  for (const tool of snapshot?.quota.installed ?? []) {
    if (identified.has(tool.id)) continue
    const existing = byAgent.get(tool.id) ?? []
    const id = 'device-' + tool.id
    if (rows.get(id)?.windows?.length || existing.some(r => r.windows?.length)) continue
    const limits = currentWindows(snapshot, now, tool.windows ?? [], tool.checked, tool.cached)
    const reading = subscriptionCredits(snapshot, now, tool.id)
    if (tool.creditUsage && !reading && !limits.length && !tool.plan && !tool.issue) continue
    const tracked = tool.id === 'minimax' || tool.id === 'grokbuild'
    const issue = !tracked || limits.length || reading ? undefined
      : !snapshot?.quota.checked ? 'loading' : tool.windows?.length ? 'expired' : tool.issue ?? 'failed'
    if (!limits.length && !reading && existing.length) {
      const unknown = existing.find(r => r.mode === 'unknown')
      if (unknown) {
        unknown.device = tool.id
        unknown.issue = issue
        continue
      }
      if (!issue) continue
    }
    // Only a unique local subscription can share a row with the device's live limit.
    const subscriptions = existing.filter(r => r.mode === 'subscription')
    const row: QuotaRow = subscriptions.length === 1 ? subscriptions[0]
      : { id, name: tool.name, mode: limits.length || reading ? 'subscription' : 'unknown' }
    row.name = tool.name
    row.device = tool.id
    row.issue = issue
    if (limits.length || reading) {
      row.windows = limits
      row.creditUsage = reading
      if (tool.plan) row.detail = tool.plan
      if (tool.cached) row.cachedAt = tool.checked
    }
    // The desktop counter is not a subscription debit. Keep API or ambiguous sources separate.
    if (tool.id === 'minimax' && onlyMiniMaxDeviceUsage && limits.length && existing.length === 1
        && existing[0].mode === 'unknown' && existing[0].tokens != null) {
      row.deviceTokens = existing[0].tokens
      rows.delete(existing[0].id)
    }
    rows.set(row.id, row)
  }
  labelAccountRows(accountRows)
  return Array.from(rows.values())
}
