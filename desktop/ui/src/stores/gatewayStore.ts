import { create } from 'zustand'
import { isTauri, invoke } from '../lib/tauri'

export type VendorType = 'OpenAI' | 'Anthropic' | 'Google' | 'Local' | 'Cursor' | 'Windsurf' | 'Cline'
export type ChannelStatus = 'ACTIVE' | 'ERROR' | 'INACTIVE'

export interface Channel {
  id: number
  name: string
  vendorType: VendorType
  providerId?: string
  weight: number
  qps: number
  status: ChannelStatus
  models: string[]
  agentTypes: string[]
  /** Older channels used an empty list for all built-in adapters. */
  explicitAgentSelection?: boolean
  planType?: 'api' | 'codingplan' | 'trial' | 'local'
  billingAccountId?: string
  planLabel?: string
  quotaUnit?: 'balance' | 'credits' | 'tokens' | 'requests' | 'percent'
  quotaUsed?: number
  quotaLimit?: number
  currency?: string
  balance?: number
  usedPercent?: number
  balanceLimit?: number
  endpoint?: string
  expiresAt?: string
  countdown?: string
  errorMsg?: string
  createdAt: string
  updatedAt?: string
  apiKey?: string
  baseUrl?: string
  isCustom?: boolean
  executionPolicy?: ChannelExecutionPolicy
}

export interface ChannelExecutionPolicy {
  requestJitterMs: number
  stripClientMetadata: boolean
}

export interface CustomProvider {
  id: string
  name: string
  desc: string
  type: VendorType
  baseUrl: string
  models: { name: string; category: string; context: string; price: string }[]
}

interface GatewayState {
  channels: Channel[]
  customProviders: CustomProvider[]
  isLoading: boolean
  addOrUpdateChannel: (ch: Channel) => Promise<void>
  deleteChannel: (id: number) => Promise<void>
  loadChannels: () => Promise<void>
  addCustomProvider: (provider: CustomProvider) => Promise<void>
  deleteCustomProvider: (id: string) => Promise<void>
  loadCustomProviders: () => Promise<void>
}

export const useGatewayStore = create<GatewayState>()((set, get) => ({
  channels: [],
  customProviders: [],
  isLoading: false,

  loadChannels: async () => {
    if (!isTauri) return
    set({ isLoading: true })
    try {
      const channels = await invoke<Channel[]>('get_channels')
      if (channels) set({ channels })
    } catch (e) {
      console.warn('[gateway] load channels failed', e)
    } finally {
      set({ isLoading: false })
    }
  },

  loadCustomProviders: async () => {
    if (!isTauri) return
    try {
      const providers = await invoke<CustomProvider[]>('get_custom_providers').catch(() => null)
      if (providers) set({ customProviders: providers })
    } catch (e) {
      console.warn('[gateway] load custom providers failed', e)
    }
  },

  addCustomProvider: async (provider) => {
    const newProviders = [...get().customProviders, provider]
    set({ customProviders: newProviders })
    if (!isTauri) return
    try {
      await invoke('save_custom_providers', { providers: newProviders })
    } catch (e) {
      console.error('[gateway] save custom providers failed', e)
    }
  },

  deleteCustomProvider: async (id) => {
    const newProviders = get().customProviders.filter((p) => p.id !== id)
    set({ customProviders: newProviders })
    if (!isTauri) return
    try {
      await invoke('save_custom_providers', { providers: newProviders })
    } catch (e) {
      console.error('[gateway] delete custom provider failed', e)
    }
  },

  addOrUpdateChannel: async (ch) => {
    const newChannels = get().channels.find((c) => c.id === ch.id)
      ? get().channels.map((c) => (c.id === ch.id ? ch : c))
      : [...get().channels, ch]
    if (isTauri) {
      await invoke('save_channels', { channels: newChannels })
      if (!ch.explicitAgentSelection || ch.agentTypes.length) {
        await invoke('sync_channels_to_agents', { channels: newChannels })
      }
    }
    set({ channels: newChannels })
  },

  deleteChannel: async (id) => {
    const newChannels = get().channels.filter((c) => c.id !== id)
    set({ channels: newChannels })
    if (!isTauri) return
    try {
      await invoke('save_channels', { channels: newChannels })
      await invoke('sync_channels_to_agents', { channels: newChannels })
    } catch (e) {
      console.error('[gateway] delete channel failed', e)
    }
  },
}))
