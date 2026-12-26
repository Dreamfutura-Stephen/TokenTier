import { tokenBreakdown, usageAgent, type RequestLog } from '../../lib/usageMetrics.ts'
import { sessionGroups } from '../Logs/groups.ts'
import { dayOf } from './insights.ts'

export const brackets = ['1', '2–5', '6–20', '21–100', '101–500', '501+']
const bounds = [1, 5, 20, 100, 500, Infinity]
export function bracket(size: number) {
  return bounds.findIndex(max => size <= max)
}

function measuredTotal(rows: RequestLog[]) {
  return rows.some(row => row.usageAvailable !== false) ? tokenBreakdown(rows).total : null
}

export function sessionStats(logs: RequestLog[], groups = sessionGroups(logs)) {
  const counts = groups.map(rows => rows.length).sort((a,b) => a-b)
  const distribution = brackets.map(() => 0)
  for (const n of counts) distribution[bracket(n)]++
  const n = counts.length
  const measured = groups.map(measuredTotal).filter(t => t !== null).sort((a,b) => b-a)
  const topCount = Math.min(5, measured.length)
  const topTokens = topCount ? measured.slice(0,topCount).reduce((a,b)=>a+b,0) : null
  const total = measuredTotal(logs)
  const linkedTokens = measured.length ? measured.reduce((a,b)=>a+b,0) : null
  return {
    sessions: n, linkedCalls: counts.reduce((a,b)=>a+b,0),
    linkedTokens, topShareOfLinked: linkedTokens && topTokens!==null ? topTokens/linkedTokens : null,
    topCount, topTokens, topShare: total && topTokens !== null ? topTokens / total : null,
    median: n ? (counts[Math.floor((n-1)/2)] + counts[Math.floor(n/2)])/2 : null,
    p95: n ? counts[Math.ceil(n*.95)-1] : null, distribution,
  }
}

function byProject(rows: RequestLog[]) {
  const map = new Map<string,RequestLog[]>()
  for (const row of rows) {
    const id = row.projectId ?? ''
    const list = map.get(id)
    if (list) list.push(row)
    else map.set(id,[row])
  }
  return map
}

function mostFrequent(rows: RequestLog[], getName:(r: RequestLog)=>string) {
  const counts = new Map<string,number>()
  for (const row of rows) {
    const name = getName(row)
    if (name) counts.set(name,(counts.get(name) ?? 0)+1)
  }
  return [...counts].sort((a,b)=>b[1]-a[1])[0]?.[0] || '—'
}

function summary(rows: RequestLog[]) {
  const breakdown = tokenBreakdown(rows)
  return {
    rows, calls: rows.length, ...breakdown,
    tokens: rows.some(r=>r.usageAvailable !== false) ? breakdown.total : null,
    agent: mostFrequent(rows, usageAgent), model: mostFrequent(rows, r=>r.model),
  }
}

export function projectRows(logs:RequestLog[], previous:RequestLog[]) {
  const current = byProject(logs)
  const before = byProject(previous)
  const names = new Map<string,number>()
  for (const [id,rows] of current) {
    const name = rows[0].projectName
    if (id && name) names.set(name,(names.get(name) ?? 0)+1)
  }
  return Array.from(current, ([id,rows]) => {
    const data = summary(rows)
    const name = id ? rows[0].projectName || id.slice(-6) : ''
    const last = before.get(id)
    const prior = last ? measuredTotal(last) : null
    return {
      id, ...data, name: (names.get(name) ?? 0)>1 ? name+' · '+id.slice(-6) : name,
      delta: previous.length && data.tokens !== null && prior !== null ? data.tokens-prior : null,
      sessions: sessionGroups(rows).length, days: new Set(rows.map(dayOf)).size,
      minutes: new Set(rows.map(r=>Math.floor(r.timestampSecs/60))).size,
    }
  })
}

export function sessionRows(groups:RequestLog[][]) {
  return groups.map((group,index) => {
    // Logs are newest first. Order the detail by call, without changing shared logs.
    const rows = [...group].reverse().sort((a,b)=>a.timestampSecs-b.timestampSecs)
    return { ...summary(rows), index }
  })
}

export function callSeries(rows:RequestLog[], start=0, end=rows.length) {
  const stride = Math.max(1,Math.ceil((end-start)/200))
  let peak = -1
  let maxInput: number | null = null
  let maxOutput: number | null = null
  const bins = []
  for (let i=start; i<end; i+=stride) {
    let inputs=0, outputs=0, inputSum=0, outputSum=0
    let inputPeak:number|null=null, outputPeak:number|null=null
    const until = Math.min(i+stride,end)
    for (let j=i;j<until;j++) {
      const {input,output} = tokenBreakdown([rows[j]])
      if (input !== null) {
        inputs++
        inputSum+=input
        inputPeak=Math.max(inputPeak ?? 0,input)
        if (maxInput===null || input>maxInput) { peak=j; maxInput=input }
      }
      if (output !== null) {
        outputs++
        outputSum+=output
        outputPeak=Math.max(outputPeak ?? 0,output)
        maxOutput=Math.max(maxOutput ?? 0,output)
      }
    }
    bins.push({start:i,end:until,input:inputs ? inputSum/inputs : null,output:outputs ? outputSum/outputs : null,inputPeak,outputPeak})
  }
  return {bins,peak,maxInput,maxOutput}
}
