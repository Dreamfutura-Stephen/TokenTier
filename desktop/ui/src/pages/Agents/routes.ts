import type { DirectoryAgent } from '../../lib/agentDirectory'
import type { BillingConfig } from '../../lib/billingTypes'
import type { useUsageLogs } from '../../lib/usage'
import { createUsagePlanResolver } from '../../lib/usagePlan.ts'
import { familyId } from './agentActivity.ts'
import { agentSubscription } from './agentSubscription.ts'

export type Route = { agent: string; plan: string; via: string }
type Usage = Pick<ReturnType<typeof useUsageLogs>, 'logs' | 'localChannels' | 'observedAt'>

export function agentRoutes(agents: DirectoryAgent[], usage: Usage,
  config: BillingConfig = { accounts: [], assignments: [] }, zh = false): Route[] {
  const { logs, localChannels, observedAt } = usage
  const now = Date.now() / 1000
  const resolve = createUsagePlanResolver(config, zh)
  const routes = new Map<string, Route>()
  const add = (agent: string, plan: string, via: string) => {
    routes.set(JSON.stringify([agent, plan, via]), { agent, plan, via })
  }
  const keys = new Map<string, string>()
  const direct = new Map<string, { provider: string; since: number; mode: string }>()
  for (const { key } of agents) {
    // Shared quota windows don't identify a desktop application's route.
    if (key === 'codex_desktop' || key === 'claudecode_desktop') continue
    const id = familyId(key)
    keys.set(id, key)
    const channel = localChannels?.channels.find(c => c.agentType === id)
    const subscription = agentSubscription(key, localChannels, observedAt)
    const provider = channel?.provider.toLowerCase()
    const native = (id === 'codex' && provider === 'openai' && channel?.planType === 'subscription')
      || (id === 'claude' && provider === 'anthropic' && !!channel?.planType)
    if (native && channel?.since && channel.planType) direct.set(id, { provider, since: channel.since, mode: channel.planType })
    if (subscription?.planKnown) {
      add(key, subscription.plan || subscription.provider + (zh ? ' 订阅' : ' subscription'), native ? 'direct' : '')
    } else if (channel?.planType === 'api' && provider === 'anthropic' && native) {
      add(key, 'Anthropic API', 'direct')
    }
  }
  for (const log of logs) {
    const agent = keys.get(log.agentType === 'gemini' ? 'gemini_cli' : log.agentType)
    if (!agent || log.timestampSecs > now || log.excludedReason) continue
    const gateways = []
    if (log.sources?.includes('cc_switch')) gateways.push('CC Switch')
    if (log.sources?.includes('magpie')) gateways.push('Magpie')
    const channel = direct.get(log.agentType)
    const native = channel && log.planType === channel.mode && log.timestampSecs >= channel.since && channel.provider === log.provider?.toLowerCase()
      && !log.routeAccount && !log.billingAccountId && log.channelId == null
    const via = gateways.join(' + ') || (native ? 'direct' : '')
    const { name, kind, inferred } = resolve(log)
    // CC Switch can report the compatible API protocol in the provider field.
    const protocol = log.sources?.includes('cc_switch') && name.toLowerCase() === log.provider?.toLowerCase()
    let plan = inferred || kind === 'unknown' || protocol || /^custom$/i.test(name) ? '' : name
    if (kind === 'subscription' && plan && plan.toLowerCase() === log.provider?.toLowerCase()) {
      plan += zh ? ' 订阅' : ' subscription'
    }
    if (plan && (kind === 'official' || kind === 'api') && !/\bAPI$/i.test(plan)) plan += ' API'
    add(agent, plan, via)
  }
  return Array.from(routes.values())
}
export type Selection = { field: keyof Route; value: string }
export function matches(route: Route, selection: Selection) {
  return route[selection.field] === selection.value
}
