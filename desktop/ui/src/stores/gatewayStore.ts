import { create } from 'zustand'
import { isTauri, invoke } from '../lib/tauri'

export type VendorType = 'OpenAI' | 'Anthropic' | 'Google' | 'Local' | 'Grok Build' | 'Windsurf' | 'Cline'
export type ChannelStatus = 'ACTIVE' | 'ERROR' | 'INACTIVE'

export interface Channel {
  id: number
  name: string
  vendorType: VendorType
  providerId?: string
  weight: number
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
  loadCustomProviders: () => Promise<void>
}

async function persistChannels(channels: Channel[]) {
  if (isTauri && await invoke<boolean>('save_channels', { channels }) === false) {
    throw new Error('Failed to save providers')
  }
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
      console.warn('[providers] load channels failed', e)
    } finally {
      set({ isLoading: false })
    }
  },

  loadCustomProviders: async () => {
    if (!isTauri) return
    try {
      const providers = await invoke<CustomProvider[]>('get_custom_providers')
      if (providers) set({ customProviders: providers })
    } catch (e) {
      console.warn('[providers] load custom providers failed', e)
    }
  },

  addCustomProvider: async (provider) => {
    const providers = [...get().customProviders, provider]
    if (isTauri) await invoke('save_custom_providers', { providers })
    set({ customProviders: providers })
  },

  addOrUpdateChannel: async (ch) => {
    const existing = get().channels
    const channels = existing.some(c => c.id === ch.id)
      ? existing.map(c => c.id === ch.id ? ch : c)
      : [...existing, ch]
    await persistChannels(channels)
    set({ channels })
  },

  deleteChannel: async (id) => {
    const channels = get().channels.filter(c => c.id !== id)
    await persistChannels(channels)
    set({ channels })
  },
}))
