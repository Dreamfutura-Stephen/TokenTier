import { summarizeBilling } from '../../lib/billing.ts'
import type { BillingConfig } from '../../lib/billingTypes'
import type { RequestLog } from '../../lib/usageMetrics'
import { behavior } from './insights.ts'
import { brackets, sessionStats } from './projectSessionData.ts'

export type PosterOptions = {
  sessions?: boolean
  costs?: { config: BillingConfig }
}

// Only the numeric fields needed for artwork may survive into a saved snapshot.
export type PosterInsights = {
  habits?: { hours: number[]; streak: number; minutes: number }
  sessions?: Pick<ReturnType<typeof sessionStats>, 'sessions' | 'linkedCalls' | 'median' | 'p95' | 'distribution'>
  costs?: { apiCalls: number; billed: number; estimated: number; unpriced: number; listCovered: number }
}

export type PosterEvidence = {
  E2: { callsByLocalHour: number[]; longestActiveDays: number; activeMinutes: number }
  E3?: PosterInsights['sessions']
  E5?: { apiCalls: number; apiBilledCalls: number; apiEstimatedCalls: number; unpricedAPICalls: number; listPriceCoverage: number }
}

// Reports already have E2/E3/E5. For a live view, compute the same counts on
// all recorded calls. Only the token breakdown requires metered rows.
function liveEvidence(logs: RequestLog[], options: PosterOptions): PosterEvidence {
  const { hours, streak } = behavior(logs)
  const callsByLocalHour = Array<number>(24).fill(0)
  hours.forEach((calls, i) => { callsByLocalHour[i % 24] += calls })
  const activeMinutes = new Set(logs.map(row => Math.floor(row.timestampSecs / 60))).size
  const bill = options.costs && summarizeBilling(logs, options.costs.config, 12)
  return {
    E2: { callsByLocalHour, longestActiveDays: streak, activeMinutes },
    E3: options.sessions ? sessionStats(logs) : undefined,
    E5: bill && {
      apiCalls: bill.apiCount, apiBilledCalls: bill.actualCount,
      apiEstimatedCalls: bill.apiCostCount - bill.actualCount,
      unpricedAPICalls: bill.apiCount - bill.apiCostCount, listPriceCoverage: bill.officialCount,
    },
  }
}

export function posterInsights(logs: RequestLog[], options: PosterOptions | { evidence: PosterEvidence }): PosterInsights {
  const { E2, E3, E5 } = 'evidence' in options ? options.evidence : liveEvidence(logs, options)
  const result: PosterInsights = {
    habits: { hours: [...E2.callsByLocalHour], streak: E2.longestActiveDays, minutes: E2.activeMinutes },
  }
  if (E3) result.sessions = {
    sessions: E3.sessions, linkedCalls: E3.linkedCalls, median: E3.median, p95: E3.p95,
    distribution: [...E3.distribution],
  }
  if (E5) result.costs = {
    apiCalls: E5.apiCalls, billed: E5.apiBilledCalls, estimated: E5.apiEstimatedCalls,
    unpriced: E5.unpricedAPICalls, listCovered: E5.listPriceCoverage,
  }
  return result
}

export function validInsights({ habits, sessions, costs }: PosterInsights, calls: number) {
  const count = (n: number) => Number.isSafeInteger(n) && n >= 0 && n <= calls
  const bins = (values: number[], length: number, total: number) =>
    Array.isArray(values) && values.length === length && values.every(count) &&
    values.reduce((sum, n) => sum + n, 0) === total
  if (habits !== undefined && (!habits || !bins(habits.hours, 24, calls) ||
    !count(habits.streak) || !habits.streak || !count(habits.minutes) || !habits.minutes)) return false
  if (sessions !== undefined) {
    if (!sessions) return false
    const { sessions: n, linkedCalls, distribution, median, p95 } = sessions
    if (!count(n) || !count(linkedCalls) || linkedCalls < n || !bins(distribution, brackets.length, n)) return false
    if (n === 0) {
      if (linkedCalls !== 0 || median !== null || p95 !== null) return false
    } else if (p95 === null || !count(p95) || p95 > linkedCalls || typeof median !== 'number' ||
      !Number.isInteger(median * 2) || median < 1 || median > p95) return false
  }
  return costs === undefined || (!!costs &&
    [costs.apiCalls, costs.billed, costs.estimated, costs.unpriced, costs.listCovered].every(count) &&
    costs.billed + costs.estimated + costs.unpriced === costs.apiCalls)
}
