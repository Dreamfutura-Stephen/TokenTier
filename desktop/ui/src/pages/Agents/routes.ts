import type { DirectoryAgent } from '../../lib/agentDirectory'
import type { BillingConfig } from '../../lib/billingTypes'
import { relayLabel } from '../../lib/relayPlatforms.ts'
import type { useUsageLogs } from '../../lib/usage'
import { createUsagePlanResolver } from '../../lib/usagePlan.ts'
import { familyId } from './agentActivity.ts'
import { agentSubscription } from './agentSubscription.ts'

export type Route = { agent: string; plan: string; via: string }
type Usage = Pick<ReturnType<typeof useUsageLogs>, 'logs' | 'localChannels' | 'observedAt'>

// Usage can describe a previous login or gateway. Only the current snapshot
// establishes a connection. A blank transport is drawn as a dashed line.
export function relayRoutes(config: BillingConfig, zh = false): Route[] {
  const routes: Route[] = []
  for (const account of config.accounts) {
    if (account.mode !== 'api' || !account.relay) continue
    const plan = account.name || relayLabel(account.relay, zh)
    const via = relayLabel(account.relay, zh)
    const assigned = [...new Set(config.assignments
      .filter(item => item.accountId === account.id && item.agentType)
      .map(item => item.agentType))]
    if (!assigned.length) {
      routes.push({ agent: account.name || via, plan, via })
      continue
    }
    for (const agent of assigned) routes.push({ agent, plan, via })
  }
  return routes
}

export function agentRoutes(agents: DirectoryAgent[], { localChannels, observedAt }: Omit<Usage, 'logs'>, zh = false): Route[] {
  if (!localChannels) return []
  const { quota, channels } = localChannels
  const routes: Route[] = []
  for (const { key } of agents) {
    if (key === 'codex_desktop' || key === 'claudecode_desktop') continue
    const id = familyId(key)
    const channel = channels.find(c => c.agentType === id)
    const provider = channel?.provider.toLowerCase()
    const openai = id === 'codex' && provider === 'openai'
    const anthropic = id === 'claude' && provider === 'anthropic'
    if ((openai || anthropic) && channel?.planType === 'api') {
      routes.push({ agent: key, plan: openai ? 'OpenAI API' : 'Anthropic API', via: 'direct' })
      continue
    }
    const account = quota.accounts?.find(a => a.id === id && a.current)
    const device = quota.installed?.find(a => a.id === id)
    const reading = account ?? (id === 'codex' ? quota : device)
    const expiry = (account ?? device)?.expiresAt
    if ((id === 'codex' && quota.signedOut) || reading?.cached || (!account && device?.issue)
      || (expiry != null && expiry <= observedAt)) continue
    const subscription = agentSubscription(key, localChannels, observedAt)
    if (!subscription?.planKnown) continue
    if (!subscription.plan && !subscription.windows.length && !subscription.creditUsage
      && channel?.planType !== 'subscription' && !(id === 'codex' && localChannels.codexMode === 'subscription')) continue
    const gateway = provider === 'magpie' ? 'Magpie' : /^cc[_-]?switch$/.test(provider ?? '') ? 'CC Switch' : ''
    const via = (openai || anthropic) && channel?.planType === 'subscription' ? 'direct' : gateway
    const plan = subscription.plan || subscription.provider + (zh ? ' 订阅' : ' subscription')
    routes.push({ agent: key, plan, via })
  }
  return routes
}

type UsageGroup = { plan: string; via: string; calls: number; tokens: number | null }

// Desktop Grok Build can record usage before a quota reading exists. Show the
// agent on the connection map from those counters, without inventing a plan.
export function usageRoutes(logs: Usage['logs'], now = Date.now() / 1000): Route[] {
  const day = new Date(now * 1000)
  day.setHours(0, 0, 0, 0)
  const start = day.getTime() / 1000
  const agents = new Set<string>()
  for (const log of logs) {
    if (log.timestampSecs > now || log.timestampSecs < start || log.excludedReason) continue
    if (log.agentType === 'grokbuild') agents.add('grokbuild')
  }
  return [...agents].map(agent => ({ agent, plan: '', via: '' }))
}

export function usageBreakdown(logs: Usage['logs'], config: BillingConfig, zh: boolean, now = Date.now() / 1000) {
  const resolve = createUsagePlanResolver(config, zh)
  const groups = new Map<string, Map<string, UsageGroup>>()
  for (const log of logs) {
    if (log.timestampSecs > now || log.excludedReason) continue
    const agent = log.agentType === 'gemini' ? 'gemini_cli' : log.agentType
    const gateways = []
    if (log.sources?.includes('cc_switch')) gateways.push('CC Switch')
    if (log.sources?.includes('magpie')) gateways.push('Magpie')
    const via = gateways.join(' + ')
    const { id, name, kind, inferred } = resolve(log)
    // CC Switch can report the compatible API protocol in the provider field.
    const protocol = log.sources?.includes('cc_switch') && name.toLowerCase() === log.provider?.toLowerCase()
    let plan = kind === 'unknown' || protocol || /^custom$/i.test(name) ? '' : name
    if (kind === 'subscription' && plan && plan.toLowerCase() === log.provider?.toLowerCase()) {
      plan += zh ? ' 订阅' : ' subscription'
    }
    if (plan && (kind === 'official' || kind === 'api') && !/\bAPI$/i.test(plan)) plan += ' API'
    if (inferred && plan) plan += zh ? '（推定）' : ' (inferred)'
    let rows = groups.get(agent)
    if (!rows) groups.set(agent, rows = new Map())
    // Keep different owners separate even if their visible names match.
    const key = JSON.stringify([id, plan, via])
    let row = rows.get(key)
    if (!row) rows.set(key, row = { plan, via, calls: 0, tokens: null })
    row.calls++
    if (log.usageAvailable !== false) row.tokens = (row.tokens ?? 0) + log.totalTokens
  }
  return new Map(Array.from(groups, ([key, rows]) => [key, Array.from(rows.values())]))
}

export type Selection = { field: keyof Route; value: string }
export function matches(route: Route, selection: Selection) {
  return route[selection.field] === selection.value
}
