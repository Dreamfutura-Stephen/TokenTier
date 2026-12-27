import type { prepareReport } from './aiReport'
import type { BillingConfig } from '../../lib/billingTypes'
import type { RequestLog } from '../../lib/usageMetrics'
import type { Range } from './insights'
import { converted, costFormat, type Data } from './costView.ts'
import { posterTrend, trendCalendar, type PosterTrend } from './posterTrend.ts'

type Amounts = Record<string, number>
type Evidence = NonNullable<ReturnType<typeof prepareReport>['evidence']['E5']>

// Kept separate from PosterData so ordinary snapshots never carry amounts.
export type PosterValue = {
  trend?: PosterTrend
  total: Amounts | undefined
  plans: Amounts | undefined
  apiCost: Amounts
  billed: Amounts
  estimated: Amounts
  equivalent: Amounts
  excluded: number
  listCovered: number
  apiBilledCalls: number
  apiEstimatedCalls: number
  filtered: boolean
  cnyPerUsd: number
}

// Billing stores fixed-point decimals as strings. Never print arbitrary keys or
// coerce a blank, missing or invalid value to a zero charge.
function amounts(raw: Record<string, string | number> | undefined, rate: number): Amounts | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return
  const result: Amounts = {}
  for (const [currency, amount] of Object.entries(raw)) {
    if (!/^[A-Z]{3}$/.test(currency)) return
    if (typeof amount !== 'number' && !(typeof amount === 'string' && /^\d+(\.\d+)?$/.test(amount))) return
    if (!Number.isFinite(Number(amount)) || Number(amount) < 0) return
    result[currency] = Number(amount)
  }
  const values = converted(result, rate) as Amounts
  if (Object.values(values).every(Number.isFinite)) return values
}

type PriceFields = Pick<Evidence, 'cnyPerUsd' | 'excludedCalls' | 'listPriceCoverage' |
  'apiCalls' | 'apiBilledCalls' | 'apiEstimatedCalls' | 'unpricedAPICalls' |
  'estimatedCost' | 'proratedPlans' | 'actualAPI' | 'estimatedAPI' | 'apiCost' | 'allCallsAtListPrice'>

function project(data: PriceFields, filtered: boolean, calls: number): PosterValue | undefined {
  const { cnyPerUsd: rate, excludedCalls: excluded, listPriceCoverage: listCovered,
    apiCalls, apiBilledCalls, apiEstimatedCalls, unpricedAPICalls } = data
  if (!Number.isFinite(rate) || rate <= 0 || !Number.isSafeInteger(calls) || calls <= 0) return
  if (![excluded, listCovered, apiCalls, apiBilledCalls, apiEstimatedCalls, unpricedAPICalls]
    .every(n => Number.isSafeInteger(n) && n >= 0 && n <= calls)) return
  if (apiBilledCalls + apiEstimatedCalls + unpricedAPICalls !== apiCalls || unpricedAPICalls > excluded) return
  const apiCost = amounts(data.apiCost, rate)
  const billed = amounts(data.actualAPI, rate)
  const estimated = amounts(data.estimatedAPI, rate)
  const equivalent = amounts(data.allCallsAtListPrice, rate)
  const total = filtered ? undefined : amounts(data.estimatedCost, rate)
  const plans = filtered ? undefined : amounts(data.proratedPlans, rate)
  if (!apiCost || !billed || !estimated || !equivalent || (!filtered && (!total || !plans))) return
  const matches = (values: Amounts, n: number) => Boolean(Object.keys(values).length) === Boolean(n)
  if (!matches(apiCost, apiBilledCalls + apiEstimatedCalls) || !matches(billed, apiBilledCalls) ||
    !matches(estimated, apiEstimatedCalls) || !matches(equivalent, listCovered)) return
  // Filtered posters show API charges only. Even priced subscription calls
  // are outside this amount, but still count toward list price coverage.
  const omitted = filtered ? calls - apiBilledCalls - apiEstimatedCalls : excluded
  return { total, plans, apiCost, billed, estimated, equivalent, excluded: omitted, listCovered,
    apiBilledCalls, apiEstimatedCalls, filtered, cnyPerUsd: rate }
}

// A saved report may predate time series, or contain invalid local data.
// Keep valid headline amounts even if the breakdown cannot be reconciled.
function withTrend(value: PosterValue | undefined, range: Range, trend?: PosterTrend) {
  if (!value || !trend) return value
  const calendar = trendCalendar(range)
  const { currency, points } = trend
  if (!calendar || calendar.unit !== trend.unit || !Array.isArray(points) ||
    points.length !== calendar.dates.length || !calendar.dates.every((date,i) => points[i]?.date === date)) return value
  function matches(key:'cost'|'equivalent', amounts: Amounts) {
    const entries = Object.entries(amounts)
    if (entries.length > 1 || (entries.length && entries[0][0] !== currency)) return false
    let sum = 0, known = false
    for (const point of points) {
      const amount = point[key]
      if (amount === null) continue
      if (!Number.isFinite(amount) || amount < 0) return false
      sum += amount
      known = true
    }
    if (!known) return !entries.length
    return entries.length === 1 && Math.abs(sum - entries[0][1]) <= 1e-10 * Math.max(1, entries[0][1])
  }
  const fee = value.filtered ? value.apiCost : value.total!
  if (!matches('cost',fee) || !matches('equivalent',value.equivalent) ||
    !points.some(p => p.cost !== null || p.equivalent !== null)) return value
  return { ...value, trend }
}

export function valueFromEvidence(e5: Evidence | undefined, filtered: boolean, calls: number,
  saved?: {scope: Range; posterTrend?: PosterTrend}) {
  if (!e5 || !Array.isArray(e5.scopeTypes) || Boolean(e5.scopeTypes.length) !== filtered ||
    e5.planTreatment !== (filtered ? 'context_only_do_not_sum_across_filters' : 'included_once')) return
  // Frozen E5 amounts already use the report's own rate, not today's settings.
  const value = project(e5, filtered, calls)
  return saved ? withTrend(value, saved.scope, saved.posterTrend) : value
}

export function livePosterValue(costs: Data, rate: number, source?: {logs: RequestLog[]; range: Range; config: BillingConfig}) {
  const { bill, apiCount } = costs
  const value = project({
    cnyPerUsd: rate, excludedCalls: costs.excluded, listPriceCoverage: bill.officialCount,
    apiCalls: apiCount, apiBilledCalls: bill.actualCount, apiEstimatedCalls: bill.apiCostCount - bill.actualCount,
    unpricedAPICalls: apiCount - bill.apiCostCount, estimatedCost: costs.total, proratedPlans: costs.planAmounts,
    actualAPI: bill.actualAmounts, estimatedAPI: bill.estimatedAmounts, apiCost: bill.apiCostAmounts,
    allCallsAtListPrice: bill.officialAmounts,
  }, costs.filtered, costs.calls)
  return source && value ? withTrend(value, source.range,
    posterTrend(source.logs, source.range, source.config, costs, rate)) : value
}

export function valueAmount(values: Amounts | undefined, locale = 'en') {
  const { money } = costFormat(locale)
  return Object.entries(values ?? {}).map(([currency, amount]) => money(currency, amount)).join(' · ') || '—'
}
