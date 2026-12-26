import type { LogScope } from '../../stores/appStore'
import type { BillingConfig } from '../../lib/billingTypes'
import { filterBilling, allBilling } from '../../lib/billingFilter.ts'
import { createUsagePlanResolver } from '../../lib/usagePlan.ts'
import { logsForRange, usageAgent, type RequestLog } from '../../lib/usageMetrics.ts'
import { aggregate, localDay } from './insights.ts'
import type { SavedReport } from './reportJobs'

// Reapply the frozen Stats filters to authorized, deduplicated logs. Never drop a
// filter that this view cannot reproduce. Date cutoffs depend on the caller.
export function scopedLogs(logs:RequestLog[], scope:LogScope, config:BillingConfig) {
  if (scope.vendor || scope.bucket != null || (scope.source && scope.source !== 'local')) return []
  const plan = scope.plan ? createUsagePlanResolver(config) : null
  return filterBilling(logs.filter(r =>
    (!scope.agent || usageAgent(r) === scope.agent) &&
    (!scope.model || (r.model || '—') === scope.model) &&
    (!plan || plan(r).id === scope.plan) &&
    (scope.projectId === undefined || (r.projectId ?? '') === scope.projectId)
  ), config, scope.billing ?? allBilling)
}

export type Metric = 'perCall' | 'callsPerDay'
function sample(data:SavedReport['evidence']['E1']['current'], metric:Metric) {
  const {calls,days,measured,tokens,prices} = data
  const value = metric === 'perCall'
    ? measured && tokens != null ? tokens / measured : null
    : days ? calls / days : null
  return {calls,days,measured,value,priced:prices?.pricedCalls}
}

export function makeGoal(entry:SavedReport, index:number, metric:Metric, now:Date) {
  const next = new Date(now)
  next.setDate(next.getDate()+1)
  const start = localDay(next)
  next.setDate(next.getDate()+6)
  return {
    version:1, metric, suggestion:entry.result.recommendations[index] ?? '',
    scope:entry.scope, access:entry.access, asOf:entry.asOf,
    zone:Intl.DateTimeFormat().resolvedOptions().timeZone,
    baseline:sample(entry.evidence.E1.current,metric), start, end:localDay(next),
  }
}
export type Goal = ReturnType<typeof makeGoal>

export function followUp(goal:Goal, logs:RequestLog[], config:BillingConfig, access:string, now:Date) {
  if (!access || goal.access !== access || goal.version !== 1 ||
    goal.zone !== Intl.DateTimeFormat().resolvedOptions().timeZone) return null
  const today = localDay(now)
  if (today < goal.start) return {status:'waiting'} as const
  const dated = logsForRange(logs,new Date(goal.start+'T00:00'),new Date(goal.end+'T00:00'))
    .filter(r => r.timestampSecs <= now.getTime()/1000)
  const rows = scopedLogs(dated,goal.scope,config)
  const current = sample(aggregate(rows,config,goal.baseline.priced != null),goal.metric)
  const complete = today > goal.end
  const delta = complete && goal.baseline.value != null && current.value != null
    ? current.value - goal.baseline.value : null
  return {status:complete ? 'complete' : 'partial', current, delta} as const
}
