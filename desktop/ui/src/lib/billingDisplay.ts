import { summarizeBilling } from './billing.ts'
import type { BillingConfig } from './billingTypes'
import type { RequestLog } from './usageMetrics'

export function amountsText(amounts: Record<string, string>) {
  return Object.entries(amounts).map(([currency, value]) => currency + ' ' + value).join(' · ') || '—'
}

export function billingDisplay(logs: RequestLog[], config: BillingConfig, minimumDigits = 0) {
  const result = summarizeBilling(logs, config, minimumDigits)
  const basis = result.estimated ? 'estimate' : result.converted ? 'converted' : result.billed ? 'bill' : 'api'
  return {
    ...result, basis, text: amountsText(result.amounts),
    equivalentText: amountsText(result.equivalentAmounts),
    actualText: amountsText(result.actualAmounts),
    coverage: result.apiCount ? result.priced + '/' + result.apiCount : '—',
  }
}
