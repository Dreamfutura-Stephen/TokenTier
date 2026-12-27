import { summarizeBilling } from '../../lib/billing.ts'
import type { BillingConfig } from '../../lib/billingTypes'
import type { RequestLog } from '../../lib/usageMetrics'
import { converted, type Data } from './costView.ts'
import { daysIn, localDay, type Range } from './insights.ts'

export type PosterTrend = {
  unit: 'hour' | 'day' | 'month'
  currency: string
  points: { date: string; cost: number | null; equivalent: number | null }[]
}

const pad = (n: number) => String(n).padStart(2, '0')

// Calendar labels remain stable when an old report is opened in another time zone.
export function trendCalendar(range: Range): { unit: PosterTrend['unit']; dates: string[] } | undefined {
  const days = daysIn(range)
  if (!Number.isInteger(days) || days < 1) return
  const from = new Date(range.start), until = new Date(range.end)
  if (from.toISOString().slice(0, 10) !== range.start || until.toISOString().slice(0, 10) !== range.end) return
  if (days === 1) return { unit: 'hour', dates: Array.from({ length: 24 }, (_, i) => range.start + 'T' + pad(i)) }
  if (days <= 62) return {
    unit: 'day', dates: Array.from({ length: days }, (_, i) => new Date(+from + i * 86400000).toISOString().slice(0, 10)),
  }
  const months = (until.getUTCFullYear() - from.getUTCFullYear()) * 12 + until.getUTCMonth() - from.getUTCMonth() + 1
  if (months > 120) return
  from.setUTCDate(1)
  const dates = Array.from({ length: months }, () => {
    const month = from.toISOString().slice(0, 7)
    from.setUTCMonth(from.getUTCMonth() + 1)
    return month
  })
  return { unit: 'month', dates }
}

function planCharges(costs: Data, unit: PosterTrend['unit'], currency: string, rate: number, start: string) {
  const charges = new Map<string, number>()
  if (costs.filtered) return charges
  const add = (date: string, amount: number) => charges.set(date, (charges.get(date) ?? 0) + amount)
  for (const span of costs.planSpans) {
    const daily = Number(converted({ [span.currency]: span.daily }, rate)[currency])
    if (unit === 'month') {
      add(span.month, daily * (span.end - span.start + 1))
    } else if (unit === 'day') {
      for (let i = span.start; i <= span.end; i++) add(span.month + '-' + pad(i), daily)
    } else {
      // A local date can have 23 or 25 elapsed hours. Repeated hours share one label.
      const midnight = new Date(start + 'T00:00:00')
      const day = new Date(midnight).setHours(24) - +midnight
      for (let i = 0; i < 24; i++) {
        const duration = new Date(midnight).setHours(i + 1) - new Date(midnight).setHours(i)
        if (duration > 0) add(start + 'T' + pad(i), daily * (duration / day))
      }
    }
  }
  return charges
}

export function posterTrend(logs: RequestLog[], range: Range, config: BillingConfig, costs: Data, rate: number): PosterTrend | undefined {
  if (!logs.length || logs.length !== costs.calls || !Number.isFinite(rate) || rate <= 0) return
  const calendar = trendCalendar(range)
  if (!calendar) return
  const { unit, dates } = calendar
  const fees = costs.filtered ? costs.bill.apiCostAmounts : costs.total
  const currencies = Object.keys({ ...converted(fees, rate), ...converted(costs.bill.officialAmounts, rate) })
  if (currencies.length !== 1) return
  const [currency] = currencies
  const buckets = new Map(dates.map(date => [date, [] as RequestLog[]]))
  for (const row of logs) {
    const time = new Date(row.timestampSecs * 1000)
    const day = localDay(time)
    const date = unit === 'hour' ? day + 'T' + pad(time.getHours()) : unit === 'day' ? day : day.slice(0, 7)
    const bucket = buckets.get(date)
    if (!bucket || day < range.start || day > range.end) return
    bucket.push(row)
  }
  const charges = planCharges(costs, unit, currency, rate, range.start)
  const points = dates.map(date => {
    const rows = buckets.get(date)!
    const plan = charges.get(date)
    if (!rows.length) return { date, cost: plan ?? null, equivalent: null }
    const bill = summarizeBilling(rows, config, 16)
    const api = converted(bill.apiCostAmounts, rate)[currency]
    const list = converted(bill.officialAmounts, rate)[currency]
    // A missing amount is a gap. A priced zero is a real observation.
    const cost = api == null ? plan ?? null : (plan ?? 0) + Number(api)
    return { date, cost, equivalent: list == null ? null : Number(list) }
  })
  return { unit, currency, points }
}
