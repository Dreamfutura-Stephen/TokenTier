import type { AgentToolAdapter } from '../../stores/agentStrategyStore'
import { legacyAgentKeys } from '../../lib/agentDirectory.ts'
import { chatModel, isManualGateway, localApiKey, supportsChatEndpoint } from '../../lib/gatewaySetup.ts'
import type { Channel } from '../../stores/gatewayStore'

function inheritsLegacyAccess(channel: Channel) {
  return !channel.explicitAgentSelection && !channel.agentTypes?.length
}

export function hasAgentAccess(channel: Channel, key: string) {
  return inheritsLegacyAccess(channel) ? !isManualGateway(key) : !!channel.agentTypes?.includes(key)
}

function compatible(channel: Channel, adapter: AgentToolAdapter) {
  if (channel.vendorType === 'Local' || channel.planType === 'local'
    || !channel.models?.length || channel.models.some(model => !model.trim())) return false
  let endpoint: URL
  try { endpoint = new URL(channel.baseUrl ?? '') } catch { return false }
  if (!['https:', 'http:'].includes(endpoint.protocol) || !endpoint.hostname) return false
  const path = endpoint.pathname.toLowerCase().replace(/\/+$/, '')
  if (channel.vendorType === 'Anthropic' || path.split('/').includes('anthropic')) {
    return adapter.protocols.includes('anthropic')
  }
  const openAI = channel.vendorType === 'OpenAI' || (channel.vendorType === 'Google' && path.endsWith('/openai'))
  return openAI && adapter.protocols.some(p => p === 'openai-compatible' || p === 'openai-compatible-via-proxy')
}

export function channelsForAgent(channels: Channel[], key: string, adapter?: AgentToolAdapter) {
  const linked: Channel[] = []
  const available: Channel[] = []
  const manual = isManualGateway(key)
  if (manual && (adapter?.agentType !== key || adapter.writeMode !== 'manual')) return { linked, available }
  for (const channel of channels) {
    // The bundled OpenAI placeholder has a model but no credentials or endpoint.
    if (channel.status !== 'ACTIVE' || !channel.name.trim() || !channel.apiKey?.trim() || !channel.baseUrl?.trim()) continue
    if (manual) {
      if (channel.planType === 'local' || channel.apiKey.trim() === localApiKey
        || !supportsChatEndpoint(channel.vendorType, channel.baseUrl)
        || !channel.models?.length || channel.models.some(model => !model.trim())
        || channels.some(other => other !== channel &&
          (other.id === channel.id || other.name.trim() === channel.name.trim()))) continue
      const models = channel.models.filter(chatModel)
      if (models.length) (hasAgentAccess(channel, key) ? linked : available).push({ ...channel, models })
    } else if (hasAgentAccess(channel, key)) {
      linked.push(channel)
    } else if (adapter?.agentType === key && compatible(channel, adapter)) {
      // The runtime resolves by name and the link command resolves by ID.
      if (channels.some(other => other !== channel &&
        (other.id === channel.id || other.name.trim() === channel.name.trim()))) continue
      available.push(channel)
    }
  }
  return { linked, available }
}

export function grantAgentAccess(channels: Channel[], key: string, ids: number[]) {
  return channels.map(ch => {
    if (!ids.includes(ch.id) || hasAgentAccess(ch, key)) return ch
    const current = inheritsLegacyAccess(ch) ? legacyAgentKeys : ch.agentTypes ?? []
    return { ...ch, agentTypes: [...current, key] }
  })
}
