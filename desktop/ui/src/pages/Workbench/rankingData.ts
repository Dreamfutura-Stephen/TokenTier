import { summarizeBilling } from '../../lib/billing.ts'
import type { BillingConfig } from '../../lib/billingTypes'
import type { RequestLog } from '../../lib/usageMetrics'

export type Dimension = 'model' | 'agent' | 'project' | 'provider'
export type Metric = 'tokens' | 'calls' | 'equivalent' | 'actual'

export function rankingData(logs: RequestLog[], dimension: Dimension, metric: Metric, config: BillingConfig) {
  const groups = new Map<string, RequestLog[]>()
  for (const log of logs) {
    const id = dimension === 'project' ? log.projectId || log.projectName
      : dimension === 'provider' ? (log.provider?.toLowerCase() === 'unknown' ? '' : log.provider)
      : dimension === 'agent' ? log.agentName : log.model
    const key = id?.trim() || ''
    const items = groups.get(key)
    if (items) items.push(log)
    else groups.set(key, [log])
  }

  const currencies = new Set<string>()
  let covered = 0
  const rows = Array.from(groups, ([id, items]) => {
    const label = dimension === 'project' ? items[0].projectName : id
    const values: Record<string, number> = {}
    if (metric === 'calls') {
      covered += items.length
      values[''] = items.length
    } else if (metric === 'tokens') {
      for (const log of items) {
        if (log.usageAvailable === false) continue
        covered++
        values[''] = (values[''] ?? 0) + log.totalTokens
      }
    } else {
      const bills = summarizeBilling(items, config, 10)
      const actual = metric === 'actual'
      covered += actual ? bills.actualCount : bills.equivalentCount
      for (const [code, amount] of Object.entries(actual ? bills.actualAmounts : bills.equivalentAmounts)) {
        currencies.add(code)
        values[code] = Number(amount)
      }
    }
    return { id, label, values, items }
  })
  return { rows, currencies: [...currencies].sort(), covered }
}

// Denominator includes groups outside the top five, but never mixes currencies.
export function topRanked(data: ReturnType<typeof rankingData>, currency: string, limit = 5) {
  const rows = data.rows.filter(row => row.values[currency] != null)
    .map(({ id, label, values }) => ({ id, label, value: values[currency] }))
  const total = rows.reduce((sum, row) => sum + row.value, 0)
  return rows.sort((a, b) => b.value - a.value).slice(0, limit)
    .map(row => ({ ...row, share: total ? row.value / total : null }))
}

// Rank once across the date range so changing the metric or hovering a different
// period never reassigns the same model to another color.
export function modelColorOrder(logs: RequestLog[]) {
  const totals = new Map<string, number>()
  for (const log of logs) {
    const id = log.model?.trim() || ''
    const tokens = log.usageAvailable === false ? 0 : log.totalTokens ?? 0
    totals.set(id, (totals.get(id) ?? 0) + tokens)
  }
  return new Map([...totals].sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
    .map(([id], index) => [id, index]))
}

export function seriesColor(index: number) {
  return index < 6 ? `var(--series-${index})` : `hsl(${Math.round(index * 137.508) % 360} 55% var(--series-lightness))`
}

export function modelStack(data: ReturnType<typeof rankingData>, order: Map<string, number>, currency: string) {
  let total: number | null = null
  const segments = data.rows.map(({ id, values, items }) => {
    const value = values[currency] ?? null
    if (value != null) total = (total ?? 0) + value
    return { id, value, calls: items.length, index: order.get(id) ?? 5 }
  })
  const rows = segments.sort((a, b) => a.index - b.index).map(row => ({
    ...row, share: total && row.value != null ? row.value / total : null,
  }))
  return { rows, total }
}

export function priceText(amounts: Record<string, string>) {
  return Object.entries(amounts).map(([currency, amount]) =>
    new Intl.NumberFormat('en', {
      style: 'currency', currency, currencyDisplay: ['USD','CNY'].includes(currency) ? 'narrowSymbol' : 'code',
      maximumFractionDigits: Number(amount) < 0.01 ? 10 : 2,
    }).format(Number(amount))
  ).join(' · ') || '—'
}
