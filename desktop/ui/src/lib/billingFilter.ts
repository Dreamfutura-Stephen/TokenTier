import { resolveBilling } from './billing.ts'
import type { BillingConfig, BillingMode } from './billingTypes'
import type { RequestLog } from './usageMetrics'

export type Filter = { mode: BillingMode | 'all'; account: string }
export const allBilling: Filter = { mode: 'all', account: '' }

export function filterBilling(logs: RequestLog[], config: BillingConfig, filter: Filter) {
  if (filter.mode === 'all' && !filter.account) return logs
  return logs.filter(log => {
    const { mode, account } = resolveBilling(log, config)
    return (filter.mode === 'all' || filter.mode === mode) && (!filter.account || account?.id === filter.account)
  })
}
