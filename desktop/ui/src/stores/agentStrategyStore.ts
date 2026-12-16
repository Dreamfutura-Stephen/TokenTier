import { create } from 'zustand'
import { isTauri, invoke } from '../lib/tauri'

export type AgentCallMode = 'sequential' | 'fallback' | 'parallel'

export interface AgentStrategyEntry {
  channelId: number
  channelName: string
  model: string
  toolModel?: string
  upstreamModel?: string
  enabled: boolean
  priority: number
  weight: number
}

export interface AgentStrategy {
  agentType: string
  mode: AgentCallMode
  entries: AgentStrategyEntry[]
  updatedAt: string
}

export interface AgentRequiredField {
  key: string
  label: string
  secret?: boolean
}

export interface AgentToolAdapter {
  agentType: string
  displayName: string
  configPath: string
  protocols: string[]
  supportsModelConfig: boolean
  launchCommand: string
  writeMode: string
  connectionMode: 'direct' | 'proxy' | 'direct-or-proxy' | string
  requiredFields: AgentRequiredField[]
  defaultToolModel: string
  upstreamModelExamples: string[]
}

interface AgentStrategyState {
  selectedAgent?: string
  selectAgent: (agent: string) => void
  strategies: AgentStrategy[]
  adapters: AgentToolAdapter[]
  isLoading: boolean
  loadStrategies: () => Promise<void>
  loadAdapters: () => Promise<void>
  saveStrategy: (strategy: AgentStrategy) => Promise<boolean>
  restoreLatestBackup: (agentType: string) => Promise<'restored' | 'noBackup' | 'failed'>
}

const STORAGE_KEY = 'tokentier_agent_strategies'

const FALLBACK_ADAPTERS: AgentToolAdapter[] = [
  {
    agentType: 'claudecode',
    displayName: 'ClaudeCode',
    configPath: '~/.claude.json',
    protocols: ['anthropic', 'openai-compatible-via-proxy'],
    supportsModelConfig: true,
    launchCommand: 'claude',
    writeMode: 'json-merge',
    connectionMode: 'proxy',
    requiredFields: [
      { key: 'customBaseUrl', label: 'Base URL' },
      { key: 'primaryApiKey', label: 'API Key', secret: true },
    ],
    defaultToolModel: 'claude-3-5-sonnet-20241022',
    upstreamModelExamples: ['claude-3-5-sonnet', 'gpt-4o', 'deepseek-chat'],
  },
  {
    agentType: 'claudecode_desktop',
    displayName: 'ClaudeCode Desktop',
    configPath: '~/.claude.json',
    protocols: ['anthropic'],
    supportsModelConfig: false,
    launchCommand: 'open -a Claude',
    writeMode: 'json-merge',
    connectionMode: 'proxy',
    requiredFields: [
      { key: 'customBaseUrl', label: 'Base URL' },
      { key: 'primaryApiKey', label: 'API Key', secret: true },
    ],
    defaultToolModel: 'claude-3-5-sonnet-20241022',
    upstreamModelExamples: ['claude-3-5-sonnet', 'gpt-4o'],
  },
  {
    agentType: 'cursor',
    displayName: 'Cursor',
    configPath: '~/Library/Application Support/Cursor/User/settings.json',
    protocols: ['openai-compatible'],
    supportsModelConfig: true,
    launchCommand: 'cursor',
    writeMode: 'json-merge',
    connectionMode: 'direct-or-proxy',
    requiredFields: [
      { key: 'cursor.general.apiBaseUrl', label: 'Base URL' },
      { key: 'cursor.general.apiKey', label: 'API Key', secret: true },
    ],
    defaultToolModel: 'gpt-4o',
    upstreamModelExamples: ['gpt-4o', 'claude-3-5-sonnet', 'deepseek-chat'],
  },
]

export const useAgentStrategyStore = create<AgentStrategyState>()((set, get) => ({
  selectAgent: selectedAgent => set({ selectedAgent }),
  strategies: [],
  adapters: FALLBACK_ADAPTERS,
  isLoading: false,

  loadStrategies: async () => {
    set({ isLoading: true })
    try {
      if (isTauri) {
        const strategies = await invoke<AgentStrategy[]>('get_agent_strategies')
        set({ strategies: strategies || [] })
      } else {
        const raw = localStorage.getItem(STORAGE_KEY)
        set({ strategies: raw ? JSON.parse(raw) : [] })
      }
    } catch (error) {
      console.warn('[agent-strategy] load failed', error)
    } finally {
      set({ isLoading: false })
    }
  },

  loadAdapters: async () => {
    try {
      if (isTauri) {
        const adapters = await invoke<AgentToolAdapter[]>('get_agent_tool_adapters')
        set({ adapters: adapters?.length ? adapters : FALLBACK_ADAPTERS })
      } else {
        set({ adapters: FALLBACK_ADAPTERS })
      }
    } catch (error) {
      console.warn('[agent-strategy] load adapters failed', error)
      set({ adapters: FALLBACK_ADAPTERS })
    }
  },

  saveStrategy: async (strategy) => {
    const next = [
      ...get().strategies.filter((item) => item.agentType !== strategy.agentType),
      { ...strategy, updatedAt: new Date().toISOString() },
    ]
    try {
      if (isTauri) {
        if (!await invoke<boolean>('save_agent_strategies', { strategies: next })) return false
      } else {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
      }
      set({ strategies: next })
      return true
    } catch {
      return false
    }
  },

  restoreLatestBackup: async (agentType: string) => {
    if (!isTauri) return 'noBackup'
    try {
      const restored = await invoke<AgentStrategy | null>('restore_agent_config_backup', { agentType })
      const others = get().strategies.filter(item => item.agentType !== agentType)
      set({ strategies: restored ? [...others, restored] : others })
      return 'restored'
    } catch (error) {
      return error === 'no_backup' ? 'noBackup' : 'failed'
    }
  },
}))
