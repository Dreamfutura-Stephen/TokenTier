import { accountDisplay, currentWindows, type LocalChannels } from '../../lib/localChannels.ts'
import { subscriptionCredits, type CreditUsage } from '../../lib/quota.ts'
import { familyId } from './agentActivity.ts'
import type { BillingMode } from '../../lib/billingTypes'

export type AgentSubscription = {
  provider: string
  source: string
  shared: boolean
  evidence: 'quota' | 'account' | 'config'
  planKnown: boolean
  maskedName?: string
  accountNumber?: number
  cachedAt?: number
  creditUsage?: CreditUsage
  plan?: string
  windows: ReturnType<typeof currentWindows>
}

function excludesSubscription(mode?: BillingMode | null) {
  return mode === 'api' || mode === 'trial' || mode === 'local'
}

// A desktop edition can show its family's local account, not claim that it is signed in to it.
export function agentSubscription(key: string, snapshot: LocalChannels | undefined, now: number): AgentSubscription | undefined {
  if (!snapshot || !Number.isFinite(now)) return
  const shared = key === 'codex_desktop' || key === 'claudecode_desktop'
  const id = familyId(key)
  const channel = snapshot.channels.find(item => item.agentType === id)
  if (excludesSubscription(channel?.planType)) return

  const { quota } = snapshot
  const device = quota.installed?.find(item => item.id === id)
  const accounts = quota.accounts?.filter(a => a.id === id) ?? []
  const active = accounts.find(a => a.current)
  if (accounts.length && !active) return
  const cached = active?.cached ?? (id === 'codex' ? quota.cached : device?.cached)
  const checked = active?.checked ?? (id === 'codex' ? quota.codexChecked : device?.checked) ?? quota.checked
  // The plan flag comes from the same read as the windows. Expire them together.
  const fresh = Number.isSafeInteger(checked) && checked > 0 && now >= checked && (cached || now - checked <= 240)
  const mode = fresh && id === 'codex' ? snapshot.codexMode : null
  if (excludesSubscription(mode)) return

  // Omitting the third argument of currentWindows defaults to Codex. Never fall back for other tools.
  const readings = active?.windows ?? (id === 'codex' ? quota.windows : device?.windows ?? [])
  const windows = fresh ? currentWindows(snapshot, now, readings, checked, cached).filter(w =>
    Number.isSafeInteger(w.minutes) && Number.isFinite(w.remaining)
    && (w.reset == null || (Number.isSafeInteger(w.reset) && w.reset <= 8_640_000_000_000)),
  ) : []

  const provider = id === 'codex' ? 'OpenAI' : id === 'claude' ? 'Anthropic' : undefined
  const configured = !!provider && channel?.provider.toLowerCase() === provider.toLowerCase() && channel.planType === 'subscription'
  const observedPlan = fresh ? (active ? active.plan : id === 'codex' ? quota.plan : device?.plan) : undefined
  const plan = observedPlan || (!active && configured ? channel?.planLabel : undefined)
  const creditUsage = subscriptionCredits(snapshot, now, id, active)
  if (!windows.length && !creditUsage && mode !== 'subscription' && !configured && !observedPlan) return

  // Only the top-level Codex limits can arrive without an identified plan.
  const source = id === 'codex' ? 'Codex' : id === 'claude' ? 'Claude Code' : device?.name ?? id
  return {
    provider: provider ?? source,
    source,
    shared,
    ...(creditUsage && { creditUsage }),
    evidence: windows.length || creditUsage ? 'quota' : mode === 'subscription' || observedPlan ? 'account' : 'config',
    ...(plan && { plan }),
    ...(active && accountDisplay(active, accounts.filter(a => a.current
      || currentWindows(snapshot, now, a.windows, a.checked, true).length
      || subscriptionCredits(snapshot, now, id, a)))),
    ...(cached && (windows.length || creditUsage) && { cachedAt: checked }),
    planKnown: id !== 'codex' || mode === 'subscription' || configured || !!observedPlan,
    windows,
  }
}
