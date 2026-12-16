import { create } from 'zustand'
import { invoke, isTauri } from '../lib/tauri'
import type { BillingConfig } from '../lib/billingTypes'

type BillingStore = {
  config: BillingConfig
  ready: boolean
  error: string | null
  load: () => Promise<void>
  save: (config: BillingConfig) => Promise<void>
}

const key = 'tokentier-billing-v1'
const empty: BillingConfig = { accounts: [], assignments: [] }
let pending = false
export const useBillingStore = create<BillingStore>((set, get) => ({
  config: empty, ready: false, error: null,
  async load() {
    if (pending || get().ready) return
    pending = true
    try {
      const config: BillingConfig = isTauri
        ? await invoke('load_billing_config')
        : JSON.parse(localStorage.getItem(key) ?? 'null') ?? empty
      if (!Array.isArray(config.accounts) || !Array.isArray(config.assignments)) throw new Error('billing')
      set({ config, ready: true, error: null })
    } catch {
      set({ error: 'read_error' })
    } finally {
      pending = false
    }
  },
  async save(config) {
    if (pending || !get().ready) throw new Error('billing unavailable')
    pending = true
    try {
      if (isTauri) await invoke('save_billing_config', { config })
      else localStorage.setItem(key, JSON.stringify(config))
      set({ config, error: null })
    } catch (error) {
      set({ error: 'save_error' })
      throw error
    } finally {
      pending = false
    }
  },
}))
