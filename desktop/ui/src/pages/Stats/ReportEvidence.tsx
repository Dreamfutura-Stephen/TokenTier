import { useEffect, useMemo, useState } from 'react'
import type { RequestLog } from '../../lib/usageMetrics'
import type { BillingConfig } from '../../lib/billingTypes'
import { sessionGroups } from '../Logs/groups'
import { sessionRows } from './projectSessionData'
import { CallDetail } from './ProjectSessions'
import ChangeTable from './ChangeTable'
import { projectComparison } from './reportGroups'
import { scopedLogs } from './followUpData'
import { frozenRows, traceKey } from './reportTrace'
import { sourceAccess, type SavedReport } from './reportJobs'
import { costFormat } from './costView'
import type { Evidence } from './aiReport'

type Props={entry:SavedReport;logs:RequestLog[];config:BillingConfig;zh:boolean;id:Evidence}
const num=(n?:number|null)=>n?.toLocaleString()??'—'
const pct=(n?:number|null)=>n==null?'—':(n*100).toFixed(2)+'%'
function Trace({entry,logs,config,zh,id}:Props) {
  const [project,setProject]=useState<string>()
  const [chosen,setChosen]=useState<number>()
  const periods=useMemo(()=>frozenRows(scopedLogs(logs,entry.scope,config),entry.scope,new Date(entry.asOf)),[logs,entry,config])
  const [verified,setVerified]=useState<{periods:typeof periods;ok:boolean}>()
  useEffect(()=>{
    let live=true
    const done=(ok:boolean)=>{if(live)setVerified({periods,ok})}
    traceKey(periods).then(key=>done(key===entry.trace)).catch(()=>done(false))
    return ()=>{live=false}
  },[entry.trace,periods])
  const ready=verified?.periods===periods && verified.ok && sourceAccess()===entry.access
  const selected=useMemo(()=>{
    if(!ready || (id==='E4' && project===undefined)) return
    const key=project && projectComparison(periods.rows,periods.previous).keys.get(project)
    if(project && key===undefined) return
    const matches=(r:RequestLog)=>key===undefined || (r.projectId??'')===key
    const current=periods.rows.filter(matches)
    const rows=current.length?current:periods.previous.filter(matches)
    const sessions=sessionRows(sessionGroups(rows)).filter(s=>s.tokens!=null)
      .sort((a,b)=>b.total-a.total).slice(0,5)
    return {sessions,current:!!current.length,rows}
  },[ready,id,periods,project])
  return <>
    {id==='E4' && <ChangeTable anonymous list={entry.evidence.E4} zh={zh} open={ready?name=>{setProject(name);setChosen(undefined)}:undefined}/>}
    {!ready && <small>{verified?.periods!==periods?(zh?'正在核对本机记录…':'Checking local records…'):
      (zh?'本机记录已变化或不可用，仅显示快照。':'Local records changed or unavailable. Snapshot only.')}</small>}
    {selected && <div className="ps-detail">
      <small>{zh?'本机记录 · 按会话 Token 排序':'Local records · sessions by tokens'} · {selected.current?(zh?'本期':'Current'):(zh?'上期':'Prior')}
        {project && ' · '+(selected.rows[0]?.projectName||project)} · {num(selected.rows.length)} {zh?'次调用':'calls'}</small>
      <div className="ai-row">{selected.sessions.map((s,i)=><button key={i} className="report-control" aria-pressed={chosen===i}
        onClick={()=>setChosen(chosen===i?undefined:i)}>#{i+1} · {num(s.tokens)} Token ↘</button>)}</div>
      {chosen!=null && selected.sessions[chosen] && <CallDetail key={chosen} rows={selected.sessions[chosen].rows} zh={zh}/>}
      {!selected.sessions.length && selected.rows.length>0 && <CallDetail rows={[...selected.rows].reverse()} zh={zh}/>}
    </div>}
  </>
}

export default function ReportEvidence(props:Props) {
  const {entry,id,zh}=props
  const {E1,E2,E3,E4,E5,E6}=entry.evidence
  const amounts=costFormat(zh?'zh-CN':'en',E5?.cnyPerUsd).amounts
  switch(id) {
    case 'E1':return <>
      <p>{zh?'上期 → 本期':'Prior → current'} · {num(E1.previous?.tokens)} → {num(E1.current.tokens)} Token<br/>
        {zh?'调用量影响':'Volume effect'} {num(E1.change?.volumeEffect)} · {zh?'单次用量影响':'Size effect'} {num(E1.change?.sizeEffect)}</p>
      <ChangeTable anonymous zh={zh} list={E1.topAgents}/><ChangeTable anonymous zh={zh} list={E1.topModels}/>
    </>
    case 'E2':return <p>{zh?'活跃分钟':'Active minutes'} {num(E2.activeMinutes)} · {zh?'最长连续活跃天数':'Longest streak in days'} {num(E2.longestActiveDays)}</p>
    case 'E3':return E3 && <>
      <p>{zh?'高用量会话':'Top sessions'} · {E3.topCount} / {E3.sessions} · {num(E3.topTokens)} Token<br/>
        {zh?'占全部 Token':'Of all tokens'} {pct(E3.topShare)} · {zh?'占关联 Token':'Of linked tokens'} {pct(E3.topShareOfLinked)}</p>
      {entry.trace && <Trace {...props}/>}
    </>
    case 'E4':return entry.trace?<Trace {...props}/>:<ChangeTable anonymous list={E4} zh={zh}/>
    case 'E5':return E5 && <p>{zh?'API 实付':'Billed API'} {amounts(E5.actualAPI??{})} · {zh?'API 估算':'Estimated API'} {amounts(E5.estimatedAPI??{})}
      <br/>{zh?'未定价 API 调用':'Unpriced API calls'} {num(E5.unpricedAPICalls)}
      <br/>{zh?'套餐折算（不可跨筛选相加）':'Prorated plans (do not sum across filters)'} {amounts(E5.proratedPlans)}</p>
    case 'E6':return E6?.windows.map((w,i)=><p key={i}>{w.minutes} min · {zh?'剩余':'Remaining'} {w.remaining}%</p>)
  }
}
