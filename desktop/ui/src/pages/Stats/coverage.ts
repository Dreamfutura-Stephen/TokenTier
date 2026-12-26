import { tokenBreakdown, type RequestLog } from '../../lib/usageMetrics.ts'
import { dayOf, localDay, previousRange, type Range } from './insights.ts'

function observed(rows: RequestLog[], {start,end}: Range, cutoff: string) {
  const dates = new Set<string>()
  const measuredDates = new Set<string>()
  let meteredCalls = 0, positive = 0, reported = 0
  for (const row of rows) {
    const date = dayOf(row)
    dates.add(date)
    if (row.usageAvailable === false) continue
    measuredDates.add(date)
    meteredCalls++
    if (row.cacheReadTokens != null) {
      reported++
      if (row.cacheReadTokens > 0) positive++
    }
  }
  const {total,cache,input} = tokenBreakdown(rows)
  return {
    start,end,cutoff,recordedDays:dates.size,meteredDays:measuredDates.size,
    calls:rows.length,meteredCalls,tokens:meteredCalls ? total : null,
    tokensPerMeteredDay:measuredDates.size ? total/measuredDates.size : null,
    tokensPerMeteredCall:meteredCalls ? total/meteredCalls : null,
    cacheReadOfTotal:total && cache!=null ? cache/total : null,
    cacheReadOfInput:input && cache!=null ? cache/input : null,
    cacheReadReportedCalls:reported,
    positiveCacheReadsOfCalls:reported ? positive/rows.length : null,
  }
}

// Both arrays are already scoped. Never copy extra scope fields into the outbound report.
export function coverage(rows:RequestLog[], previous:RequestLog[], range:Range, now:Date) {
  const cutoff = range.end===localDay(now) ? now.toTimeString().slice(0,8) : '23:59:59'
  const current = observed(rows,range,cutoff)
  const prior = observed(previous,previousRange(range),cutoff)
  return {current,previous:prior,unequalDays:current.recordedDays!==prior.recordedDays,sourceCoverage:'unknown' as const}
}

export type Coverage = ReturnType<typeof coverage>

export function coverageNote(data:Coverage, zh:boolean) {
  const warning=data.unequalDays ? (zh?'两期有记录天数不同，总量差异不代表使用强度变化。':'Recorded days differ. Total changes do not measure usage intensity. ') : ''
  return warning + (zh?'来源覆盖未知，无记录日不等于零用量。':'Source coverage unknown. Days without records do not imply zero usage.')
}

export function coverageExport(data:Coverage, zh:boolean) {
  const headers = zh
    ? ['周期','开始','结束','本地截止时间','有记录天数','计量天数','调用','计量调用','Token','每计量日 Token','每计量调用 Token','缓存读取 / 全部 Token','缓存读取 / 输入','有缓存读数的调用','正缓存读取调用 / 全部调用']
    : ['Period','Start','End','Local cutoff','Recorded days','Metered days','Calls','Metered calls','Tokens','Tokens / metered day','Tokens / metered call','Cache reads / all tokens','Cache reads / input','Calls reporting cache reads','Positive cache reads / all calls']
  return [headers,...[data.current,data.previous].map((p,i)=>[
    (zh?['本期','上期']:['Current','Previous'])[i],p.start,p.end,p.cutoff,p.recordedDays,p.meteredDays,p.calls,p.meteredCalls,
    p.tokens,p.tokensPerMeteredDay,p.tokensPerMeteredCall,p.cacheReadOfTotal,p.cacheReadOfInput,p.cacheReadReportedCalls,p.positiveCacheReadsOfCalls,
  ].map(value=>String(value??''))),[coverageNote(data,zh)]]
}
