import type { AgentStrategy, AgentStrategyEntry, AgentToolAdapter } from '../../stores/agentStrategyStore'
import type { Channel } from '../../stores/gatewayStore'
import { hasAgentAccess } from './agentProviders.ts'

function safeToolModelFor(adapter: AgentToolAdapter | undefined, upstreamModel: string) {
  if (!adapter?.defaultToolModel) return upstreamModel
  if (adapter.supportsModelConfig && adapter.connectionMode !== 'proxy') return upstreamModel
  return adapter.defaultToolModel
}

function renumber(entries: AgentStrategyEntry[]) {
  return entries.map((entry, index) =>
    entry.priority === index + 1 ? entry : { ...entry, priority: index + 1 },
  )
}

export function mergeStrategyWithChannels(
  strategy: AgentStrategy | undefined,
  channels: Channel[],
  engineKey: string,
  adapter?: AgentToolAdapter,
): AgentStrategy {
  const available = new Map<string, AgentStrategyEntry>()
  for (const channel of channels) {
    if (channel.status !== 'ACTIVE') continue
    if (!hasAgentAccess(channel, engineKey)) continue
    for (const model of channel.models?.length ? channel.models : ['*']) {
      available.set(`${channel.id}:${model}`, {
        channelId: channel.id,
        channelName: channel.name,
        model,
        toolModel: safeToolModelFor(adapter, model),
        upstreamModel: model,
        enabled: true,
        priority: 0,
        weight: Math.max(1, channel.weight || 1),
      })
    }
  }

  // Stable sorting keeps the saved order for legacy ties. Add new routes last.
  const entries: AgentStrategyEntry[] = []
  for (const saved of strategy?.entries ?? []) {
    const key = `${saved.channelId}:${saved.model}`
    const defaults = available.get(key)
    if (!defaults) continue
    entries.push({ ...defaults, ...saved })
    available.delete(key)
  }
  entries.sort((a, b) => a.priority - b.priority)
  return {
    agentType: engineKey,
    mode: strategy?.mode || 'sequential',
    entries: renumber([...entries, ...available.values()]),
    updatedAt: strategy?.updatedAt || '',
  }
}

export function updateRoute(
  entries: AgentStrategyEntry[],
  entry: AgentStrategyEntry,
  patch: Partial<AgentStrategyEntry>,
): AgentStrategyEntry[] {
  const index = entries.findIndex(item => item.channelId === entry.channelId && item.model === entry.model)
  if (index < 0) return entries
  const next = entries.slice()
  const [current] = next.splice(index, 1)
  const target = patch.priority == null ? index : Math.max(0, patch.priority - 1)
  next.splice(target, 0, { ...current, ...patch })
  return renumber(next)
}
