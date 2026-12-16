import { create } from 'zustand'
import { isTauri, invoke } from '../lib/tauri'

export interface AgentStats {
  agentId: number
  agentName: string
  agentType: string
  status: 'Running' | 'Idle' | 'Offline'
  sessionTokensUsed: number
  sessionTimeSecs: number
  gatewayOk: boolean
}

interface AgentStatsState {
  stats: AgentStats[]
  totalTokens: number
  runningCount: number
  lastUpdated: number
  setStats: (stats: AgentStats[]) => void
  refresh: () => Promise<void>
  startPolling: () => () => void
}

export const useAgentStatsStore = create<AgentStatsState>((set, get) => ({
  stats: [],
  totalTokens: 0,
  runningCount: 0,
  lastUpdated: 0,

  setStats: (stats) => set({
    stats,
    totalTokens: stats.reduce((sum, s) => sum + s.sessionTokensUsed, 0),
    runningCount: stats.filter(s => s.status === 'Running').length,
    lastUpdated: Date.now(),
  }),

  refresh: async () => {
    if (!isTauri) return
    try {
      const stats = await invoke<AgentStats[]>('get_agent_stats')
      if (stats) get().setStats(stats)
    } catch (e) {
      console.warn('[agentStats] fetch failed', e)
    }
  },

  startPolling: () => {
    const { refresh } = get()
    refresh()
    const id = setInterval(refresh, 5000)
    return () => clearInterval(id)
  },
}))
