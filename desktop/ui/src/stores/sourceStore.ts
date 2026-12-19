import { create } from 'zustand'
import { invoke, isTauri } from '../lib/tauri'

export type Preferences = { local: boolean; quota: boolean; magpie: boolean; cc_switch: boolean }
type Source = { detected: boolean; enabled: boolean }
export type Sources = {
  onboarded: boolean
  local: Source
  quota: Source
  magpie: Source
  ccSwitch: Source
  legacyAgents: string[]
  legacyEnabled: boolean
}

type State = {
  data?: Sources
  error: boolean
  reload: () => Promise<void>
  save: (preferences: Preferences) => Promise<void>
}

// Browser previews have no native collectors. Never use browser storage as
// authorization in Tauri, where the backend enforces all permissions.
function preview(prefs?: Preferences): Sources {
  const key = 'tokentier.preview.sources'
  if (prefs) localStorage.setItem(key, JSON.stringify(prefs))
  const values: Preferences | null = prefs ?? JSON.parse(localStorage.getItem(key) ?? 'null')
  return {
    onboarded: !!values, legacyAgents: [], legacyEnabled: false,
    local: { detected: true, enabled: !!values?.local },
    quota: { detected: true, enabled: !!values?.quota },
    magpie: { detected: false, enabled: !!values?.magpie },
    ccSwitch: { detected: false, enabled: !!values?.cc_switch },
  }
}

export const useSources = create<State>((set) => {
  let revision = 0
  return {
    error: false,
    reload: async () => {
      const request = ++revision
      try {
        const data = isTauri ? await invoke<Sources>('get_usage_sources') : preview()
        if (request === revision) set({ data, error: false })
      } catch {
        if (request === revision) set({ error: true })
      }
    },
    save: async preferences => {
      const data = isTauri ? await invoke<Sources>('set_usage_sources', { preferences }) : preview(preferences)
      ++revision
      set({ data, error: false })
      window.dispatchEvent(new Event('tokentier-usage-sources'))
    },
  }
})
