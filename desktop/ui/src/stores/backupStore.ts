import { create } from 'zustand'
import { invoke, isTauri, listen } from '../lib/tauri'
import { flushQuotaHistory, initializeQuotaHistory } from '../lib/quotaHistory'
import { loadChanges, priceHistoryKey, type PriceChange } from '../lib/pricing/history'
import { loadPrices, priceCache } from '../lib/pricing/sync'
import { useAppStore, ACCENT_PRESETS, type Theme, type Lang, type AccentKey } from './appStore'
import { usePricingStore } from './pricingStore'

const preference = 'tokentier-auto-backup-v1'
type Settings = { theme: Theme; lang: Lang; accent: AccentKey; prices: PriceChange[] }
type Action = 'auto' | 'export' | 'restore' | 'clear' | 'folder'
type State = { enabled: boolean; last?: number | null; busy?: Action; notice?: string; error?: string }
function enabled() {
  try { return localStorage.getItem(preference) !== 'off' } catch { return false }
}
export const useBackups = create<State>()(() => ({ enabled: enabled() }))
const set = useBackups.setState

function settings(): Settings {
  const { theme, lang, accent } = useAppStore.getState()
  return { theme, lang, accent, prices: usePricingStore.getState().changes }
}

function applySettings(saved: Settings) {
  const { theme, lang, accent, prices } = saved
  if (['en', 'zh', 'zh-tw', 'ja', 'ko', 'fr', 'es'].includes(lang)
    && ['dark', 'light', 'system'].includes(theme) && ACCENT_PRESETS.some(p => p.key === accent)) {
    useAppStore.setState({ theme, lang, accent })
  }
  localStorage.setItem(priceHistoryKey, JSON.stringify(loadChanges(JSON.stringify(prices))))
}

export function toggleBackups() {
  const next = !useBackups.getState().enabled
  try {
    localStorage.setItem(preference, next ? 'on' : 'off')
    set({ enabled: next, error: undefined, notice: undefined })
    if (next) void runBackupAction('auto')
  } catch { set({ error: 'failed' }) }
}

export async function runBackupAction(action: Action) {
  const { busy, enabled } = useBackups.getState()
  if (busy || (!isTauri && action !== 'clear') || (action === 'auto' && !enabled)) return
  set({ busy: action, error: undefined, notice: undefined })
  try {
    if (action === 'folder') {
      await invoke('open_backup_folder')
    } else if (action === 'clear') {
      if (usePricingStore.getState().pending) throw new Error('pending')
      if (isTauri) await invoke('clear_temporary_cache')
      priceCache(true)
      usePricingStore.setState(loadPrices())
      set({ notice: 'cleared' })
    } else {
      try { await flushQuotaHistory() } catch (e) {
        // Native restore quarantines corrupt files before replacing them.
        if (action !== 'restore' || e !== 'Invalid quota history') throw e
      }
      if (action === 'restore') {
        const restored = await invoke<Settings | null>('restore_data', { settings: settings() })
        if (!restored) return
        try { applySettings(restored) } catch { window.alert(await import('../i18n').then(m => m.default.t('backup.partial'))) }
        window.location.reload()
      } else {
        const automatic = action === 'auto'
        const done = await invoke<boolean>('backup_data', { settings: settings(), automatic })
        if (automatic) set({ last: await invoke<number | null>('backup_status') })
        else if (done) set({ notice: 'exported' })
      }
    }
  } catch (error) {
    const code = String(error)
    set({ error: ['invalid', 'recovery', 'extension'].includes(code) ? code : action === 'auto' ? 'autoFailed' : 'failed' })
  } finally { set({ busy: undefined }) }
}

export function watchBackups() {
  if (!isTauri) return
  void initializeQuotaHistory().catch(() => set({ error: 'failed' }))
  void invoke<number | null>('backup_status').then(last => set({ last })).catch(() => set({ error: 'failed' }))
  // Delay the first attempt so a clean installation can finish its initial scan.
  // The native clock and existing archives deduplicate restarts and wake-ups.
  const check = () => { void runBackupAction('auto') }
  const initial = window.setTimeout(check, 10_000)
  const ticks = listen('backup-tick', check).catch(() => undefined)
  const wake = () => {
    if (Date.now() / 1000 - (useBackups.getState().last ?? 0) >= 86400) check()
  }
  window.addEventListener('focus', wake)
  return () => {
    window.clearTimeout(initial)
    void ticks.then(dispose => dispose?.())
    window.removeEventListener('focus', wake)
  }
}
