import { usageAgent, tokenBreakdown, type RequestLog } from '../../lib/usageMetrics.ts'
import { sessionGroups } from '../Logs/groups.ts'
import { summarizeBilling } from '../../lib/billing.ts'
import type { BillingConfig } from '../../lib/billingTypes'
import { mediaTotals } from '../../lib/mediaUsage.ts'

export type Range = {start: string; end: string}
export const localDay = (d: Date) => [d.getFullYear(), String(d.getMonth()+1).padStart(2,'0'), String(d.getDate()).padStart(2,'0')].join('-')
export const dayOf = (log: RequestLog) => localDay(new Date(log.timestampSecs*1000))
export const agentOf = usageAgent
export const daysIn = ({start,end}: Range) => 1 + (Date.parse(end)-Date.parse(start))/86400000

export function previousRange(range:Range) {
  const start = new Date(range.start+'T00:00:00')
  const end = new Date(start)
  start.setDate(start.getDate()-daysIn(range))
  end.setDate(end.getDate()-1)
  return {start:localDay(start),end:localDay(end)}
}

export function comparisonLogs(logs: RequestLog[], range: Range, now = new Date()) {
  const prior = previousRange(range)
  const from = new Date(prior.start+'T00:00:00')
  const until = new Date(prior.end+'T23:59:59.999')
  // Compare both in-progress days through the same local wall-clock second.
  if (range.end === localDay(now)) {
    until.setHours(now.getHours(),now.getMinutes(),now.getSeconds(),now.getMilliseconds())
  }
  return logs.filter(r => r.timestampSecs >= +from/1000 && r.timestampSecs <= +until/1000)
}

export function aggregate(logs: RequestLog[], config: BillingConfig, prices = true) {
  const tokens = tokenBreakdown(logs)
  const measured = logs.filter(l=>l.usageAvailable !== false).length
  const costs = prices ? summarizeBilling(logs,config,6) : undefined
  return {
    calls: logs.length, measured, days: new Set(logs.map(dayOf)).size,
    sessions: sessionGroups(logs).length || null, tokens: measured ? tokens.total : null,
    uncachedInput: tokens.fresh, output: tokens.output, cacheRead: tokens.cache, cacheWrite: tokens.write,
    media: mediaTotals(logs),
    prices: costs && {
      equivalent:costs.equivalentAmounts, pricedCalls:costs.equivalentCount,
      actualAPI:costs.actualAmounts, actualCalls:costs.actualCount, apiCalls:costs.apiCount,
    },
  }
}

export function attribution(logs: RequestLog[], previous: RequestLog[]) {
  const changes = new Map<string,number>()
  if (![logs, previous].every(rows=>rows.some(r=>r.usageAvailable !== false))) return null
  let total = 0
  for (const rows of [logs,previous]) {
    for (const row of rows) {
      if (row.usageAvailable === false) continue
      const value = rows === logs ? row.totalTokens : -row.totalTokens
      const name = agentOf(row)
      total += value
      changes.set(name,(changes.get(name) ?? 0)+value)
    }
  }
  if (!total) return null
  const [agent,change] = [...changes].sort((a,b)=>Math.sign(total)*(b[1]-a[1]))[0]
  return {agent,change}
}

export function behavior(logs: RequestLog[]) {
  const hours = Array<number>(168).fill(0)
  const days = new Map<string,number>()
  for (const row of logs) {
    const time = new Date(row.timestampSecs*1000)
    hours[(time.getDay()+6)%7*24+time.getHours()]++
    const day = localDay(time)
    days.set(day,(days.get(day) ?? 0)+1)
  }
  let streak = 0, run = 0, last = -1
  for (const day of [...days.keys()].sort()) {
    const n = Date.parse(day)/86400000
    run = n === last+1 ? run+1 : 1
    streak = Math.max(streak,run)
    last = n
  }
  const peak = [...days.entries()].sort((a,b)=>b[1]-a[1])[0]
  return {hours,streak,peak}
}

export function promptCategory(text: string) {
  if (/翻译|翻譯|translate|translation/i.test(text)) return 'language'
  if (/代码|修复|接口|报错|重构|编程|编译|程式|\b(code|debug|refactor|test|bug|fix|implement|API|SQL)\b/i.test(text)) return 'code'
  if (/查找|搜索|调研|检索|搜尋|\b(search|research|find)\b/i.test(text)) return 'search'
  if (/写作|撰写|文案|润色|总结|寫作|\b(write|draft|rewrite|summari[sz]e)\b/i.test(text)) return 'writing'
  if (/数据|分析|统计|圖表|\b(data|analy[sz]e|analytics|chart)\b/i.test(text)) return 'data'
  return 'other'
}

export function trendBuckets(logs:RequestLog[], range:Range) {
  const days=daysIn(range)
  const count=days===1?24:Math.min(62,days)
  const bins=Array.from({length:count},()=>[] as RequestLog[])
  const first=Date.parse(range.start)
  for (const row of logs) {
    const slot=days===1 ? new Date(row.timestampSecs*1000).getHours()
      : Math.floor((Date.parse(dayOf(row))-first)/86400000*count/days)
    bins[slot]?.push(row)
  }
  return bins
}

// Only flag the last observed day when it exceeds twice the median of at least
// three metered active days in the preceding week. Never count missing days as zero.
export function spike(current:RequestLog[],previous:RequestLog[]) {
  const date = current.length && dayOf(current[current.length-1])
  if (!date) return null
  const last = Date.parse(date)
  const values = new Map<string,number>()
  for (const rows of [previous,current]) for (const row of rows) {
    if (row.usageAvailable===false) continue
    const day=dayOf(row)
    if (last-Date.parse(day)<=7*86400000) values.set(day,(values.get(day)??0)+row.totalTokens)
  }
  const value=values.get(date)
  values.delete(date)
  const prior=[...values.values()].filter(v=>v>0).sort((a,b)=>a-b)
  if (!value || prior.length<3) return null
  const median=(prior[Math.floor(prior.length/2)]+prior[Math.floor((prior.length-1)/2)])/2
  return value>2*median ? {date,ratio:value/median} : null
}
