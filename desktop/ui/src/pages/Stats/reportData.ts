import { projectComparison, reportGroups } from './reportGroups.ts'
import { comparison, converted, savedRate } from './costView.ts'
import { localUsageAgents, tokenBreakdown, type RequestLog } from '../../lib/usageMetrics.ts'
import { costInsights } from './costMetrics.ts'
import { posterTrend } from './posterTrend.ts'
import { bundled } from '../../lib/pricing/bundled.ts'
import type { LocalChannels } from '../../lib/localChannels'
import type { LogScope } from '../../stores/appStore'
import type { BillingConfig } from '../../lib/billingTypes'
import { aggregate, behavior, dayOf, daysIn, localDay, type Range } from './insights.ts'

export type ReportPeriod = 'current' | 'week' | 'month' | 'year'
export type Fields = {prices:boolean; groups:boolean; projects:boolean}
export function reportRange(period:ReportPeriod, current:Range, now:Date): Range {
  if (period === 'current') return current
  const start = new Date(now)
  if (period === 'week') start.setDate(start.getDate()-6)
  else if (period === 'month') start.setDate(1)
  else start.setMonth(0,1)
  return {start:localDay(start),end:localDay(now)}
}

// Only ship known public names. Custom model IDs and directory names can be sensitive.
const publicModels = new Set(Object.values(bundled).flatMap(sheet=>Object.keys(sheet)))
function breakdown(logs:RequestLog[], key:(r:RequestLog)=>string, label:(key:string,index:number)=>string) {
  const groups = new Map<string,RequestLog[]>()
  for (const row of logs) {
    const id = key(row)
    const rows = groups.get(id)
    if (rows) rows.push(row)
    else groups.set(id,[row])
  }
  return [...groups].map(([id,rows])=>({
    id, calls:rows.length, tokens:rows.some(r=>r.usageAvailable!==false) ? tokenBreakdown(rows).total : null,
  })).sort((a,b)=>(b.tokens??0)-(a.tokens??0)||b.calls-a.calls)
    .slice(0,10).map(({id,...row},i)=>({name:label(id,i+1),...row}))
}

// Deliberately construct the entire outbound schema. Never serialize a log, account or channel.
export function reportData(logs:RequestLog[], previous:RequestLog[], config:BillingConfig, range:Range, fields:Fields, snapshot?:LocalChannels, now = new Date(), scope?:LogScope) {
  const {streak,peak,hours} = behavior(logs)
  const rate = savedRate()
  // Only the filter dimensions are public. Account and project identifiers stay local.
  const scopeTypes = [
    scope?.projectId !== undefined && 'project', scope?.model && 'model', scope?.agent && 'agent',
    scope?.plan && 'plan', scope?.billing?.account && 'account',
    scope?.billing && scope.billing.mode !== 'all' && 'billingMode',
  ].filter((key): key is string => !!key)
  const costs = fields.prices ? costInsights(logs,range,config,now,snapshot,scopeTypes.length > 0) : null
  return {
    range:{start:range.start,end:range.end}, calendarDays:daysIn(range), current:aggregate(logs,config,fields.prices),
    previous:previous.length ? aggregate(previous,config,fields.prices) : null,
    longestActiveDays:streak, peakCallDay:peak,
    callsByLocalHour:Array.from({length:24},(_,h)=>hours.reduce((n,v,i)=>i%24===h?n+v:n,0)),
    // Local only. Keep the series outside costAnalysis, which becomes AI evidence.
    posterTrend:costs ? posterTrend(logs,range,config,costs,rate) : undefined,
    costAnalysis:costs ? {
      perMillionTextTokens:costs.perMillion, perLinkedSession:costs.perSession,
      projectedMonthlyAPI:costs.forecast, estimatedCacheReadSavings:costs.savings,
      scopeTypes, planTreatment:costs.filtered ? 'context_only_do_not_sum_across_filters' : 'included_once',
      cnyPerUsd:rate, estimatedCost:costs.filtered ? undefined : converted(costs.total,rate),
      excludedCalls:costs.excluded, proratedPlans:converted(costs.planAmounts,rate),
      actualAPI:converted(costs.bill.actualAmounts,rate), estimatedAPI:converted(costs.bill.estimatedAmounts,rate),
      apiRuleEstimateCalls:costs.bill.estimated, apiListEstimateCalls:costs.bill.apiFallbackCount,
      unpricedAPICalls:costs.apiCount-costs.bill.apiCostCount,
      apiCost:converted(costs.bill.apiCostAmounts,rate), apiCalls:costs.apiCount, apiBilledCalls:costs.bill.actualCount,
      apiEstimatedCalls:costs.bill.apiCostCount-costs.bill.actualCount,
      allCallsAtListPrice:converted(costs.bill.officialAmounts,rate), listPriceCoverage:costs.bill.officialCount,
      subscriptions:costs.subscriptions.slice(0,10).map(row=>({
        monthly:row.monthly, currency:row.currency, basis:row.basis, referenceOnly:row.reference,
        proratedFee:row.period, multiple:costs.filtered ? null : comparison(row,rate).multiple, inferredCalls:row.inferredCalls, equivalentCount:row.equivalentCount,
        calls:row.calls, equivalentAmounts:row.equivalentAmounts,
      })),
    }:undefined,
    topDays:breakdown(logs,dayOf,day=>day),
    topModels:fields.groups ? reportGroups(logs,previous,r=>r.model,(id,i)=>publicModels.has(id) ? id : 'Model '+i) : undefined,
    topAgents:fields.groups ? reportGroups(logs,previous,r=>r.agentType,(id,i)=>Object.hasOwn(localUsageAgents,id)
      ? localUsageAgents[id as keyof typeof localUsageAgents] : 'Agent '+i) : undefined,
    topProjects:fields.projects ? projectComparison(logs,previous).list : undefined,
  }
}
