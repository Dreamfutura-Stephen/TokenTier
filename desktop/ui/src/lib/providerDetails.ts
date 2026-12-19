import type { BillingConfig } from './billingTypes'
import type { LocalChannels } from './localChannels'

// Addresses are labels for local costing only. Never store pasted query credentials.
export function cleanApiAddress(input?: string) {
  const text = input?.trim()
  if (!text || !/^https?:\/\//i.test(text) || /[\s?#\\]/.test(text)) return
  try {
    const url = new URL(text)
    if (url.username || url.password || !url.hostname) return
    return url.href.replace(/\/$/, '')
  } catch { return }
}

export function unlinkedApis(snapshot: LocalChannels | undefined, config: BillingConfig, now: number) {
  if (!snapshot) return []
  const rows = snapshot.channels.filter(ch => ch.planType === 'api')
  if (snapshot.codexMode === 'api' && !rows.some(ch => ch.agentType === 'codex')) {
    rows.push({ agentType: 'codex', provider: 'openai', planType: 'api' })
  }
  return rows.filter(ch => !config.assignments.some(a =>
    !a.eventId && a.from <= now && (a.until == null || a.until > now) && (!a.agentType || a.agentType === ch.agentType)
    && (!a.provider || a.provider === ch.provider) && config.accounts.some(acc => acc.mode === 'api' && acc.id === a.accountId)))
}
