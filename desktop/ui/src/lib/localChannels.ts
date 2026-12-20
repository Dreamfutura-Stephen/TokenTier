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
type DetectedAgent = { cached?: boolean; checked?: number; id: string; name: string; plan?: string; region?: 'cn' | 'en'; windows?: QuotaWindow[]; issue?: QuotaIssue }

export type LocalChannels = {
  channels: LocalChannel[]
  codexMode?: BillingMode | null
  quota: { checked: number; codexChecked?: number; signedOut?: boolean; cached?: boolean; plan?: string; windows: QuotaWindow[]; installed?: DetectedAgent[] }
}

function providerOf(log: RequestLog) {
  return log.provider && log.provider.toLowerCase() !== 'unknown' ? log.provider.toLowerCase() : ''
}

// A present-day login alone is not evidence for past usage.
export function applyLocalConfig(logs: RequestLog[], snapshot?: LocalChannels) {
  if (!snapshot?.channels.length) return logs
  return logs.map(log => {
    if (log.routeAccount || (log.sources && !log.sources.includes('local')) || log.planType || log.billingAccountId || log.channelId != null) return log
    const channel = snapshot.channels.find(c => c.agentType === log.agentType)
    if (!channel?.since || log.timestampSecs < channel.since) return log
    const provider = providerOf(log)
    if (provider && channel.provider.toLowerCase() !== provider) return log
    return { ...log, provider: provider ? log.provider : channel.provider, planType: channel.planType ?? undefined }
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
