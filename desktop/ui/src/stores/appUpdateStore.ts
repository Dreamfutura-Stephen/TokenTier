import { create } from 'zustand'
import { invoke, isTauri, listen, openExternalUrl } from '../lib/tauri.ts'
import { useAppStore } from './appStore.ts'

type Release = { version: string; installable: boolean; notes?: string }
type Phase = 'idle' | 'checking' | 'current' | 'available' | 'downloading' | 'installer' | 'restarting' | 'checkFailed' | 'installFailed'
type State = {
  phase: Phase
  release: Release | null
  progress: number
  error?: 'network' | 'verify' | 'install' | 'unavailable'
  check: (startup?: boolean) => Promise<void>
  install: () => Promise<void>
  openRelease: () => Promise<void>
}

export function updateBusy(phase: Phase) {
  return phase === 'checking' || phase === 'downloading' || phase === 'restarting'
}

// Auto-launch can precede Wi-Fi coming online. Retry failed checks only,
// honoring changes to the startup preference while the app was offline.
export function watchAppUpdates() {
  if (!isTauri) return
  void useAppUpdate.getState().check(true)
  const reconnect = () => {
    const { phase, check } = useAppUpdate.getState()
    if (phase === 'checkFailed' && useAppStore.getState().checkOnStartup) void check()
  }
  window.addEventListener('online', reconnect)
  return () => window.removeEventListener('online', reconnect)
}

export const useAppUpdate = create<State>((set, get) => ({
  phase: 'idle',
  release: null,
  progress: 0,
  check: async (startup = false) => {
    const { phase } = get()
    // The first effect also runs twice under React StrictMode.
    if (startup && (phase !== 'idle' || !useAppStore.getState().checkOnStartup)) return
    if (!isTauri || updateBusy(phase)) return
    set({ phase: 'checking', error: undefined })
    try {
      const release = await invoke<Release | null>('check_app_update')
      set({ release, phase: release ? 'available' : 'current' })
    } catch {
      // Keep an already offered version accessible after a failed recheck.
      set({ phase: 'checkFailed' })
    }
  },
  openRelease: async () => {
    try {
      await openExternalUrl('https://github.com/Dreamfutura-Stephen/TokenTier/releases/latest')
    } catch {
      set({ phase: get().release ? 'installFailed' : 'checkFailed', error: 'unavailable' })
    }
  },
  install: async () => {
    const { release, phase } = get()
    if (!release || updateBusy(phase)) return
    if (!release.installable) return get().openRelease()
    set({ phase: 'downloading', progress: 0, error: undefined })
    const stop = await listen<number>('app-update-progress', ({ payload }) => {
      if (get().phase === 'downloading' && payload >= 0 && payload <= 100) set({ progress: payload })
    }).catch(() => undefined)
    try {
      const result = await invoke<'installer' | 'restarting'>('install_app_update', { version: release.version })
      set({ phase: result })
    } catch (reason) {
      const error = reason === 'network' || reason === 'verify' || reason === 'unavailable' ? reason : 'install'
      set({ phase: 'installFailed', error })
    } finally {
      await stop?.()
    }
  },
}))
