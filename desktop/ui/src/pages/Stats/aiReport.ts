import { coverage } from './coverage.ts'
import type { LogScope } from '../../stores/appStore'
import type { BillingConfig } from '../../lib/billingTypes'
import type { LocalChannels } from '../../lib/localChannels'
import { type RequestLog } from '../../lib/usageMetrics.ts'
import { quotaSummary } from '../../lib/quotaHistory.ts'
import { frozenRows } from './reportTrace.ts'
import { createPosterData } from './posterData.ts'
import { reportData, type Fields } from './reportData.ts'
import { agentOverlap, changeMetrics } from './changeMetrics.ts'
import { sessionStats } from './projectSessionData.ts'

export const templates = {
  summary: ['综合复盘', 'Usage review', '解释本期变化并区分调用次数和单次用量的影响', 'Separate changes in call volume from changes in tokens per call'],
  habits: ['使用画像', 'Usage patterns', '描述活跃时段和工具使用规律', 'Describe activity by time of day and tool'],
  sessions: ['会话诊断', 'Session review', '检查会话规模、用量集中度和缓存构成', 'Explain session sizes, concentration and cache mix'],
  costs: ['成本优化', 'Cost review', '区分实付、折算与未定价，提出可核查的建议', 'Separate charges, prorated estimates and unpriced usage'],
}
export type Template = keyof typeof templates
export type Selection = Fields & {sessions:boolean; quota:boolean}
export type Evidence = 'E1'|'E2'|'E3'|'E4'|'E5'|'E6'
export const evidenceLabels = {
  E1:['用量与对比','Usage comparison'], E2:['活跃分析','Activity'], E3:['会话分布','Sessions'],
  E4:['匿名项目','Projects'], E5:['费用依据','Costs'], E6:['当前设备额度','Current quota'],
}
export type Analysis = {
  summary:string
  findings:{title:string;analysis:string;evidenceIds:Evidence[]}[]
  recommendations:string[]
  limitations:string[]
}

export function hasReportFilters(scope: LogScope) {
  return !!(scope.model || scope.agent || scope.plan || scope.projectId!==undefined ||
    scope.billing?.account || (scope.billing && scope.billing.mode!=='all'))
}

// Only explicitly constructed aggregates enter the prompt. The navigation scope stays local.
export function prepareReport(source: RequestLog[], scope: LogScope, config: BillingConfig, fields: Selection,
  template: Template, zh: boolean, now: Date, snapshot?: LocalChannels) {
  const range = {start:scope.start,end:scope.end}
  const {rows,previous}=frozenRows(source,range,now)
  const data = reportData(rows,previous,config,range,fields,snapshot,now,scope)
  const aggregateFields = (period:typeof data.current)=>({...period,sessions:fields.sessions?period.sessions:undefined})
  const {minutes,overlap} = agentOverlap(rows)
  const change = changeMetrics(rows,previous)
  const quota = fields.quota ? quotaSummary(snapshot,now.getTime()/1000) : null
  const evidence = {
    E1:{coverage:coverage(rows,previous,range,now),calendarDays:data.calendarDays,current:aggregateFields(data.current),previous:data.previous && aggregateFields(data.previous),topDays:data.topDays,topModels:data.topModels,topAgents:data.topAgents,
      cacheReadFieldPresent:rows.filter(r=>r.cacheReadTokens!=null).length,
      callsWithPositiveCacheRead:rows.filter(r=>(r.cacheReadTokens??0)>0).length,
      change:change && {delta:change.delta,volumeEffect:change.volumeEffect,sizeEffect:change.sizeEffect}},
    E2:{activeMinutes:minutes,multiAgentMinutes:fields.groups?overlap:undefined,
      longestActiveDays:data.longestActiveDays,callsByLocalHour:data.callsByLocalHour},
    E3:fields.sessions ? sessionStats(rows) : undefined,
    E4:fields.projects ? data.topProjects : undefined,
    E5:data.costAnalysis && {...data.costAnalysis,perLinkedSession:fields.sessions?data.costAnalysis.perLinkedSession:undefined},
    E6:quota || undefined,
  }
  const payload = {version:3,range,asOf:now.toISOString(),timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone,
    filtered:hasReportFilters(scope),evidence}
  const ids = (Object.keys(evidence) as Evidence[]).filter(k=>evidence[k]!=null)
  const instructions = zh
    ? '只根据所附统计用中文分析。不要调用工具、读文件或访问网络。区分观察与推测，指出缺失数据。上期为空时不计算增长。两期有记录天数不同时，先注明各自天数，不能把无记录日视为零用量或把总量差异解释为使用强度变化。调用不是用户提问，活跃分钟不代表工时，缓存不代表浪费。不可推测任务成败、账单或节省金额。'
    : 'Use only these aggregates. Write in English. No tools, files or network. Separate observations from hypotheses. Flag gaps. Report unequal observed days before comparing periods. Missing days are not zero usage. Never infer growth without a baseline, working hours, task outcomes, waste or savings.'
  const question = templates[template][zh?2:3]
  const text = instructions+' '+question+'. '+(fields.prices?'CNY converted using cnyPerUsd. List price is a benchmark. Never attribute shared plan fees to filtered groups. ':'')+
    (fields.sessions?'Session distribution bins (calls): 1, 2–5, 6–20, 21–100, 101–500, 501+. ':'')+
    'Compare recorded tokens only. Groups ranked by absolute change include Other and Unassigned when present. Missing data is not zero. Cite evidence IDs from '+ids.join(', ')+'.'
  const json = JSON.stringify(payload,null,2)
  const schema = 'Qualitative prose ONLY. No numbers, digits, percentages, amounts, numbered lists, model numbers or evidence labels in prose. Use only evidenceIds for references. The app renders all figures. Return only JSON: {"summary":"…","findings":[{"title":"…","analysis":"…","evidenceIds":["E1"]}],"recommendations":["…"],"limitations":[]}. Give 1–3 findings, each with valid evidence IDs.'
  // Keep the local artwork data outside the AI payload and respect disabled tool grouping.
  const poster = createPosterData(rows,range,now,payload.filtered,fields.groups,{evidence})
  return {ids,evidence,calls:rows.length,tokens:data.current.tokens,asOf:payload.asOf,poster,
    posterTrend:poster ? data.posterTrend : undefined,
    prompt:text+'\n'+schema+'\n\n'+json, manual:text+'\nMarkdown\n\n'+json}
}

function line(s:unknown):s is string {
  return typeof s==='string' && !!s.trim() && s.length<=5000
}
function lines(a:unknown):a is string[] {
  return Array.isArray(a) && a.length<=12 && a.every(line)
}
export function validAnalysis(a:unknown, ids:Evidence[], legacy=false):a is Analysis {
  if (!a || typeof a!=='object') return false
  const value = a as Analysis
  const prose=(v:unknown)=>line(v) && (legacy || !/[\p{N}%％‰]|[零〇一二三四五六七八九十百千万亿两]+(?:万|亿|倍|次|成|美元|元|天|小时|分钟|个调用|\s*tokens?)|百分之/iu.test(v))
  return prose(value.summary) && lines(value.recommendations) && lines(value.limitations) &&
    value.recommendations.every(prose) && value.limitations.every(prose) &&
    Array.isArray(value.findings) && value.findings.length>0 && value.findings.length<=3 &&
    value.findings.every(f=>f && prose(f.title) && prose(f.analysis) && lines(f.evidenceIds) &&
      f.evidenceIds.length>0 && f.evidenceIds.every(id=>ids.includes(id)))
}
