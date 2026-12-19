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
async function persist(config: BillingConfig) {
  if (isTauri) await invoke('save_billing_config', { config })
  else localStorage.setItem(key, JSON.stringify(config))
}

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
      // Earlier snapshots had no date. Anchor once on upgrade, never charge
      // history already reflected in an existing balance.
      const legacy = config.accounts.filter(a => a.mode === 'api' && a.apiQuota && a.apiQuotaFrom == null)
      if (legacy.length) {
        const from = Math.floor(Date.now() / 1000) + 1
        for (const account of legacy) account.apiQuotaFrom = from
        await persist(config)
      }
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
      await persist(config)
      set({ config, error: null })
    } catch (error) {
      set({ error: 'save_error' })
      throw error
    } finally {
      pending = false
    }
  },
}))
