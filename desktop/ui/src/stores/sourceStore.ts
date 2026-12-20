import { create } from 'zustand'
import { invoke, isTauri } from '../lib/tauri'
import { relayPlatforms, type RelayPlatform } from '../lib/relayPlatforms.ts'

export const relayKeys = Object.keys(relayPlatforms) as RelayPlatform[]
export type Preferences = {
  local: boolean; quota: boolean; magpie: boolean; cc_switch: boolean
  relays: Record<RelayPlatform, boolean>
}
type Source = { detected: boolean; enabled: boolean }
export type Sources = {
  onboarded: boolean
  local: Source
  quota: Source
  magpie: Source
  ccSwitch: Source
  relays: Partial<Record<RelayPlatform, Source>>
  legacyAgents: string[]
  legacyEnabled: boolean
}

// Detection seeds the first draft only. The store always reflects confirmed access.
export function sourcePreferences(data?: Sources, onboarding = false): Preferences {
  const first = !!data && onboarding && !data.onboarded
  const selected = (source?: Source) => first ? !!source?.detected : !!(data?.onboarded && source?.enabled)
  const quota = first || selected(data?.quota)
  return {
    local: first || selected(data?.local), quota,
    magpie: selected(data?.magpie), cc_switch: selected(data?.ccSwitch),
    relays: Object.fromEntries(relayKeys.map(id => [id, quota && selected(data?.relays?.[id])])) as Preferences['relays'],
  }
}

export function selectGateways(prefs: Preferences, selected: boolean): Preferences {
  return {
    ...prefs, magpie: selected, cc_switch: selected,
    relays: Object.fromEntries(relayKeys.map(id => [id, prefs.quota && selected])) as Preferences['relays'],
  }
}

export function canQueryRelay(data: Sources | undefined, id: RelayPlatform) {
  return !!(data?.onboarded && data.quota.enabled && data.relays?.[id]?.enabled)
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
    relays: Object.fromEntries(relayKeys.map(id => [id, {
      detected: false, enabled: !!values?.quota && (values.relays === undefined || !!values.relays[id]),
    }])),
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
