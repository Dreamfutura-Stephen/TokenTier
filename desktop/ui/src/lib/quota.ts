import { addMedia, type MediaTotals } from './mediaUsage.ts'
import { resolveBilling, type ApiDeductions } from './billing.ts'
import type { BillingConfig, BillingMode } from './billingTypes'
import { currentWindows, type LocalChannels, type QuotaIssue } from './localChannels.ts'
import { localUsageAgents, type RequestLog } from './usageMetrics.ts'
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

export type QuotaRow = {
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
      const expired = relay.expiresAt != null && relay.expiresAt <= now
      const remaining = expired || relay.unlimited ? undefined : relay.remaining ?? undefined
      const limit = relay.limit ?? undefined
      row.relay = relay
      row.query = false
      row.manualUnit = relay.unit
      row.quota = { unit: relay.unit === 'credits' ? 'credits' : 'balance', remaining, limit, expired,
        percent: remaining != null && limit && limit > 0 ? Math.max(0, Math.min(100, 100 * remaining / limit)) : undefined }
      return
    }
    const manual = account.apiQuota
    if (account.mode !== 'api' || !manual) return
    const { limit, unit } = manual
    const remaining = deductions?.get(account.id)?.remaining ?? manual.remaining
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

  const byAgent = new Map<string, QuotaRow[]>()
  function local(agent: string, provider: string, mode: BillingMode) {
    const id = JSON.stringify([agent, provider.toLowerCase(), mode])
    let row = rows.get(id)
    if (!row) {
      row = { id, name: localUsageAgents[agent as keyof typeof localUsageAgents] ?? agent, detail: provider, mode }
      rows.set(id, row)
      const group = byAgent.get(agent)
      if (group) group.push(row)
      else byAgent.set(agent, [row])
    }
    return row
  }
  const cachedAt = snapshot?.quota.cached ? snapshot.quota.codexChecked : undefined
  const windows = snapshot?.codexMode === 'api' ? [] : currentWindows(snapshot, now, snapshot?.quota.windows,
    snapshot?.quota.codexChecked ?? snapshot?.quota.checked, !!cachedAt)
  const codex = snapshot?.channels.find(c => c.agentType === 'codex' && c.provider.toLowerCase() === 'openai')
  const mode = snapshot?.codexMode ?? codex?.planType
  if (windows.length || mode === 'subscription' || mode === 'api') {
    const row = local('codex', 'OpenAI', mode ?? (windows.length ? 'subscription' : 'unknown'))
    row.windows = windows
    if (cachedAt && windows.length) row.cachedAt = cachedAt
  }
  for (const ch of snapshot?.channels ?? []) {
    if (ch !== codex && (ch.planType === 'subscription' || ch.planType === 'api')) {
      local(ch.agentType, ch.provider, ch.planType)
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
    const row = account ? linked.get(account.id)
      : log.channelId != null ? Array.from(rows.values()).find(r => r.channel?.id === log.channelId)
      : local(log.agentType, log.provider?.toLowerCase() === 'unknown' ? '' : log.provider || '', mode)
    if (row && measured) row.tokens = (row.tokens ?? 0) + log.totalTokens
    if (row && log.media) row.media = addMedia(row.media ?? {}, log)
  }
  // An installation says nothing about billing or which account paid for past calls.
  // In particular, the mmx CLI and MiniMax Code may have different logins.
  for (const tool of snapshot?.quota.installed ?? []) {
    const existing = byAgent.get(tool.id) ?? []
    const id = 'device-' + tool.id
    if (rows.get(id)?.windows?.length || existing.some(r => r.windows?.length)) continue
    const limits = currentWindows(snapshot, now, tool.windows ?? [], tool.checked, tool.cached)
    const issue = tool.id !== 'minimax' || limits.length ? undefined
      : !snapshot?.quota.checked ? 'loading' : tool.windows?.length ? 'expired' : tool.issue ?? 'failed'
    if (!limits.length && existing.length) {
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
      : { id, name: tool.name, mode: limits.length ? 'subscription' : 'unknown' }
    row.name = tool.name
    row.device = tool.id
    row.issue = issue
    if (limits.length) {
      row.windows = limits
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
  return Array.from(rows.values())
}
