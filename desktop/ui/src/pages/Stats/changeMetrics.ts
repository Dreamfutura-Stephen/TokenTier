import { linkedSessionKey } from '../Logs/groups.ts'
import { usageAgent, type RequestLog } from '../../lib/usageMetrics.ts'

export type ChangeDimension = 'project' | 'model' | 'agent' | 'session'
type Contribution = {id:string; label:string; current:number; prior:number; delta:number; calls:number}

export function changeMetrics(logs:RequestLog[], previous:RequestLog[], dimension:ChangeDimension = 'project') {
  const groups = new Map<string,Contribution>()
  function total(rows:RequestLog[], period:'current'|'prior') {
    let tokens = 0, calls = 0
    for (const log of rows) {
      if (log.usageAvailable === false) continue
      const id = dimension === 'session' ? linkedSessionKey(log) : dimension === 'project' ? log.projectId ?? ''
        : dimension === 'agent' ? usageAgent(log) : log.model || '—'
      let group = groups.get(id)
      if (!group) {
        const label = dimension === 'session' ? (id ? '#'+(groups.size+1)+' · '+(log.projectName||usageAgent(log)) : '') : dimension === 'project' ? id && (log.projectName || id.slice(-6)) : id
        group = {id,label,current:0,prior:0,delta:0,calls:0}
        groups.set(id, group)
      }
      group[period] += log.totalTokens
      if (period === 'current') group.calls++
      tokens += log.totalTokens
      calls++
    }
    return {tokens,calls}
  }
  const now = total(logs,'current')
  const before = total(previous,'prior')
  if (!now.calls || !before.calls) return null
  const delta = now.tokens - before.tokens
  // Keep the displayed whole-token effects additive, even for fractional means.
  const volumeEffect = Math.round((now.calls-before.calls)*before.tokens/before.calls)
  const rows = [...groups.values()]
  const duplicates = new Map<string,number>()
  for (const row of rows) {
    row.delta = row.current - row.prior
    if (dimension === 'project' && row.label) {
      const n = (duplicates.get(row.label) ?? 0) + 1
      duplicates.set(row.label,n)
    }
  }
  for (const row of rows) if ((duplicates.get(row.label) ?? 0)>1) row.label += ' · '+row.id.slice(-6)
  rows.sort((a,b)=>Math.abs(b.delta)-Math.abs(a.delta))
  return {delta,volumeEffect,sizeEffect:delta-volumeEffect,rows,currentCalls:now.calls,priorCalls:before.calls}
}

export function comparisonRows(rows:Contribution[],unknown:string,other:string) {
  const named=rows.filter(r=>r.id)
  const top=[...named.slice(0,10),...rows.filter(r=>!r.id)]
  const result=top.map(r=>({name:r.label||unknown,prior:r.prior,tokens:r.current,delta:r.delta}))
  if (named.length>10) {
    const rest={name:other,prior:0,tokens:0,delta:0}
    for (const row of named.slice(10)) {
      rest.prior+=row.prior
      rest.tokens+=row.current
      rest.delta+=row.delta
    }
    result.push(rest)
  }
  return result
}

export function contributionBars(rows:Contribution[]) {
  const positive = rows.filter(row=>row.id && row.delta>0).slice(0,3)
  const negative = rows.filter(row=>row.id && row.delta<0).slice(0,3)
  const leading = [...positive,...negative,...rows.filter(row=>!row.id)]
  const rest = rows.filter(row=>row.delta && !leading.includes(row))
  const display: (Contribution & {other?:boolean})[] = [...leading]
  if (rest.length) {
    const other = {id:'',label:'',current:0,prior:0,delta:0,calls:0,other:true}
    for (const group of rest) {
      other.current += group.current
      other.prior += group.prior
      other.delta += group.delta
      other.calls += group.calls
    }
    display.push(other)
  }
  return display
}

export function agentOverlap(logs:RequestLog[]) {
  const active = new Map<number,Set<string>>()
  for (const log of logs) {
    const minute = Math.floor(log.timestampSecs/60)
    const agents = active.get(minute) ?? new Set<string>()
    const name = usageAgent(log)
    if (name !== '—') agents.add(name)
    active.set(minute,agents)
  }
  const counts = new Map<string,{agents:string[];minutes:number}>()
  let overlap = 0
  for (const set of active.values()) {
    if (set.size < 2) continue
    overlap++
    const agents = [...set].sort()
    const key = JSON.stringify(agents)
    const entry = counts.get(key) ?? {agents,minutes:0}
    entry.minutes++
    counts.set(key,entry)
  }
  const combinations = [...counts.values()].sort((a,b)=>b.minutes-a.minutes)
  return {minutes:active.size,overlap,combinations}
}
