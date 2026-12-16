import { useMemo } from 'react'
import { create } from 'zustand'
import { invoke, isTauri } from '../lib/tauri'
import { priceSources, dueSources, loadPrices, updatePrices, type PriceSnapshot } from '../lib/pricing/sync'
import { loadChanges, recordChanges, type PriceChange } from '../lib/pricing/history'
import { useBillingStore } from './billingStore'

export const usePricingStore = create<PriceSnapshot & { pending: boolean; changes: PriceChange[] }>(() => ({
  ...loadPrices(), pending: false, changes: loadChanges(),
}))

// Keep downloaded prices out of editable account data and its save/restore path.
export function usePricingConfig() {
  const config = useBillingStore(s => s.config)
  const catalog = usePricingStore(s => s.catalog)
  return useMemo(() => ({ ...config, catalog }), [config, catalog])
}

export async function refreshPrices(force = false) {
  const snapshot = usePricingStore.getState()
  if (snapshot.pending || !isTauri) return
  const sources = force ? priceSources : dueSources(snapshot, Date.now())
  if (!sources.length) return
  usePricingStore.setState({ pending: true })
  const fresh = await updatePrices(snapshot, sources, source => invoke<string>('fetch_price_sheet', { source }))
  const changes = recordChanges(snapshot.changes, snapshot.catalog, fresh.catalog)
  usePricingStore.setState({ ...fresh, changes, pending: false })
}

export function watchPrices() {
  if (!isTauri) return
  const check = () => { void refreshPrices() }
  check()
  const timer = window.setInterval(check, 15 * 60_000)
  window.addEventListener('focus', check)
  return () => {
    window.clearInterval(timer)
    window.removeEventListener('focus', check)
  }
}
