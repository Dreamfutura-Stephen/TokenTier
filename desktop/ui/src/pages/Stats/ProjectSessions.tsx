import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { hasTranscript, tokenBreakdown, type RequestLog } from '../../lib/usageMetrics'
import type { BillingConfig } from '../../lib/billingTypes'
import { summarizeBilling } from '../../lib/billing'
import { useAppStore, type LogScope } from '../../stores/appStore'
import { priceText } from '../Workbench/rankingData'
import { sessionGroups } from '../Logs/groups'
import Conversation from '../Logs/Conversation'
import '../Logs/logs.css'
import { bracket, brackets, callSeries, projectRows, sessionRows, sessionStats } from './projectSessionData'
import './projectSessions.css'

type Props = {
  logs:RequestLog[]; previous:RequestLog[]; context:LogScope; config:BillingConfig
  initialProjectId?:string; onProjectChange?:(id?:string)=>void
}
type Sort = 'tokens'|'calls'|'fresh'|'output'|'cache'|'delta'
const compact = new Intl.NumberFormat('en',{notation:'compact',maximumFractionDigits:2}).format
const count = (n:number|null)=> n == null ? '—' : compact(n)
const pct = (share:number|null)=>share == null ? '—' : (share*100).toFixed(1)+'%'
const when = (row:RequestLog)=>new Date(row.timestampSecs*1000).toLocaleString()
const pageSize = 8
const sessionKey = (row:RequestLog)=>JSON.stringify([row.projectId,row.agentType,row.sessionId])

function Cost({rows,config}:{rows:RequestLog[];config:BillingConfig}) {
  const bill = useMemo(()=>summarizeBilling(rows,config,6),[rows,config])
  return <td>{priceText(bill.apiCostAmounts)}{bill.apiCount>0 && <small>{bill.apiCostCount}/{bill.apiCount}</small>}</td>
}

function Pages({size,page,set,zh}:{size:number;page:number;set:(n:number)=>void;zh:boolean}) {
  const pages = Math.ceil(size/pageSize)
  return pages<=1 ? null : <div className="ps-pages">
    <button disabled={!page} onClick={()=>set(page-1)}>{zh?'上一页':'Previous'}</button>
    <span>{page+1} / {pages}</span>
    <button disabled={page+1>=pages} onClick={()=>set(page+1)}>{zh?'下一页':'Next'}</button>
  </div>
}

export function CallDetail({rows,zh}:{rows:RequestLog[];zh:boolean}) {
  const {t} = useTranslation()
  const detailRef = useRef<HTMLDivElement>(null)
  useEffect(()=>{ detailRef.current?.scrollIntoView({block:'nearest'}) },[])
  const [zoom,setZoom]=useState<{start:number;end:number}>()
  const series=useMemo(()=>callSeries(rows,zoom?.start,zoom?.end),[rows,zoom])
  const [chosen,setChosen]=useState<number>()
  const [view,setView]=useState(false)
  const index=Math.min(chosen ?? Math.max(0,series.peak),rows.length-1)
  const row=rows[index]
  const detail=tokenBreakdown([row])
  return <div ref={detailRef} className="ps-detail">
    <div className="ps-head">
      <b>{zh?'逐次调用':'Calls'} #{(zoom?.start??0)+1}–{zoom?.end??rows.length}</b>
      {series.peak>=0 && <button onClick={()=>setChosen(series.peak)}>{zh?'输入峰值':'Peak input'} #{series.peak+1} · {count(series.maxInput)}</button>}
      {zoom && <button onClick={()=>setZoom(undefined)}>{zh?'显示全部':'Zoom out'}</button>}
    </div>
    {series.bins[0]?.end-series.bins[0]?.start>1 && <p>{zh?'浅色为峰值，深色为均值。选择区间放大。':'Light bars show peaks, dark bars show means. Select a range to zoom.'}</p>}
    {(['input','output'] as const).map(field=>{
      const label=field==='input' ? (zh?'输入':'Input') : (zh?'输出':'Output')
      const max=field==='input' ? series.maxInput : series.maxOutput
      return <div key={field} className={'ps-series '+field}>
        <span>{label}<small>{count(max)}</small></span>
        <div>{series.bins.map(bin=>{
          const peak=field==='input'?bin.inputPeak:bin.outputPeak
          const single=bin.start+1===bin.end
          const title=label+' #'+(bin.start+1)+(single?'':'–'+bin.end)+' · '+count(bin[field])+(single?'':' / '+count(peak))
          const height=(n:number|null)=>n && max ? Math.max(2,n/max*100)+'%' : 0
          return <button key={bin.start} aria-label={title} title={title} aria-pressed={index>=bin.start && index<bin.end}
            onClick={()=>{setChosen(bin.start); if(!single)setZoom({start:bin.start,end:bin.end})}}>
            <i style={{height:height(peak)}}/><i style={{height:height(bin[field])}}/>
          </button>
        })}</div>
      </div>
    })}
    <div className="ps-head">
      <button disabled={!index} aria-label={zh?'上次调用':'Previous call'} onClick={()=>{setChosen(index-1);if(index===zoom?.start)setZoom(undefined)}}>←</button>
      #{index+1}
      <button disabled={index===rows.length-1} aria-label={zh?'下次调用':'Next call'} onClick={()=>{setChosen(index+1);if(index+1===zoom?.end)setZoom(undefined)}}>→</button>
      {when(row)} · {row.model}
      <button onClick={()=>setView(true)}>{hasTranscript(row)?(zh?'查看原始调用':'View call log'):t('fees.details')} →</button>
    </div>
    <p>{t('usage.uncached')} {count(detail.fresh)} · {t('usage.cacheRead')} {count(detail.cache)} · {t('usage.cacheWrite')} {count(detail.write)} · {t('workbench.outputToken')} {count(detail.output)}</p>
    {view && <Conversation calls={[row]} fromSession={false} close={()=>setView(false)}/>}
  </div>
}

function Breakdown({logs,previous,config,context,initialProjectId:id,onProjectChange}:Props) {
  const {t,i18n}=useTranslation()
  const zh=i18n.language.startsWith('zh')
  const open=useAppStore(s=>s.openLogs)
  const [sort,setSort]=useState<Sort>('tokens')
  const [projectPage,setProjectPage]=useState(0)
  const [sessionPage,setSessionPage]=useState(0)
  const [filter,setFilter]=useState<number>()
  const [selected,setSelected]=useState<string>()
  const projects=useMemo(()=>projectRows(logs,previous),[logs,previous])
  const {current,scope,stats,total,sessions}=useMemo(()=>{
    const current=projects.find(p=>p.id===id)
    const scope=id===undefined ? logs : current?.rows
    const items=scope??[]
    const groups=sessionGroups(items)
    return {current,scope,stats:sessionStats(items,groups),total:tokenBreakdown(items).total,sessions:sessionRows(groups)}
  },[logs,projects,id])
  const names=new Map(projects.map(p=>[p.id,p.name|| (zh?'未归类':'Unassigned')]))
  const labels = {
    tokens:'Token',calls:t('stats.calls'),fresh:t('usage.uncached'),output:t('workbench.outputToken'),
    cache:t('usage.cacheRead'),delta:zh?'Token 增减':'Token change',
  }
  const key=sort==='delta'?'tokens':sort
  const allTokens=useMemo(()=>tokenBreakdown(logs).total,[logs])
  const orderedProjects=[...projects].sort((a,b)=>(b[sort]??-Infinity)-(a[sort]??-Infinity))
  const visible=sessions.filter(s=>filter===undefined||bracket(s.calls)===filter)
    .sort((a,b)=>(b[key]??-Infinity)-(a[key]??-Infinity))
  const page=(n:number,size:number)=>Math.min(n,Math.max(0,Math.ceil(size/pageSize)-1))
  const pp=page(projectPage,projects.length),sp=page(sessionPage,visible.length)
  const active=visible.slice(sp*pageSize,(sp+1)*pageSize).find(s=>sessionKey(s.rows[0])===selected)
  const costHeading=zh?'API 费用及覆盖':'API cost & coverage'
  const resetSessions=()=>{setSelected(undefined);setSessionPage(0)}
  return <div className="ps-panel">
    <div className="ps-head">
      <h2>{zh?'项目投入':'Project usage'} · {projects.length}</h2>
      <label>{zh?'降序排列':'Sort by'} <select value={sort} onChange={e=>{setSort(e.target.value as Sort);setProjectPage(0);setSessionPage(0)}}>
        {Object.entries(labels).map(([k,v])=><option key={k} value={k}>{v}</option>)}
      </select></label>
      {id!==undefined && <button onClick={()=>onProjectChange?.()}>{zh?'全部项目':'All projects'} ×</button>}
    </div>
    {id!==undefined && !current && <p>{zh?'此项目暂无记录':'No records for this project'}</p>}
    {scope && <>
      <div className="report-scroll">
        <table>
          <thead><tr>{[zh?'项目':'Project','Token',zh?'全项目占比':'All projects %',labels.delta,labels.calls,t('logs.sessions'),labels.fresh,labels.cache,labels.output,zh?'活跃天数':'Days',zh?'活跃分钟':'Minutes',zh?'主要工具 / 模型':'Top agent / model',costHeading].map(h=><th key={h}>{h}</th>)}</tr></thead>
          <tbody>{(current?[current]:orderedProjects.slice(pp*pageSize,(pp+1)*pageSize)).map(p=><tr key={p.id}>
            <th><button onClick={()=>current?open({...context,projectId:id}):onProjectChange?.(p.id)}>{names.get(p.id)} {current?(zh?'· 日志':'· Logs'):''} →</button></th>
            <td>{count(p.tokens)}</td><td>{pct(p.tokens!=null&&allTokens?p.tokens/allTokens:null)}</td>
            <td>{p.delta!=null&&p.delta>0?'+':''}{count(p.delta)}</td>
            <td>{p.calls}</td><td>{p.sessions}</td><td>{count(p.fresh)}</td><td>{count(p.cache)}</td><td>{count(p.output)}</td>
            <td>{p.days}</td><td>{p.minutes}</td><td>{p.agent}<small>{p.model}</small></td><Cost rows={p.rows} config={config}/>
          </tr>)}</tbody>
        </table>
      </div>
      {!current && <Pages page={pp} set={setProjectPage} size={projects.length} zh={zh}/>}
      <div className="ps-head"><h2>{zh?'所选期间的会话':'Sessions in range'}</h2>
        <span>{zh?'关联调用':'Linked calls'} {stats.linkedCalls} / {scope.length} · Token {pct(total&&stats.linkedTokens!=null?stats.linkedTokens/total:null)}</span>
      </div>
      {stats.sessions>0 ? <>
        <dl className="insight-summary">
          {[[t('logs.sessions'),stats.sessions],[zh?'调用中位数':'Median calls',stats.median],[zh?'调用 P95':'P95 calls',stats.p95],
            [stats.topCount?'Top '+stats.topCount+' / '+(zh?'全部 Token':'all tokens'):'Top Token',pct(stats.topShare)],
            [stats.topCount?'Top '+stats.topCount+' / '+(zh?'已关联 Token':'linked tokens'):(zh?'已关联占比':'Linked share'),pct(stats.topShareOfLinked)]].map(([label,value])=><div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
        </dl>
        <div className="ps-head"><h2>{zh?'按调用次数筛选会话':'Filter sessions by call count'}</h2>
          {filter!==undefined && <button onClick={()=>{setFilter(undefined);resetSessions()}}>{zh?'清除筛选':'Clear filter'} ×</button>}</div>
        <div className="ps-bars">{brackets.map((name,i)=><button key={name} aria-pressed={i===filter} disabled={!stats.distribution[i]}
          onClick={()=>{setFilter(i===filter?undefined:i);resetSessions()}}>
          <span>{name}</span><b>{stats.distribution[i]}</b>
          <progress value={stats.distribution[i]} max={Math.max(...stats.distribution)}/>
        </button>)}</div>
        <div className="ps-head"><h2>{zh?'会话明细':'Session details'} · {visible.length}</h2><span>{labels[key]} ↓</span></div>
        <div className="report-scroll">
          <table>
            <thead><tr>{[zh?'会话 / 项目':'Session / project',labels.tokens,labels.calls,labels.fresh,labels.cache,zh?'缓存读取 / 输入':'Cache reads / input',labels.output,zh?'首末调用':'First / last call',zh?'工具 / 主要模型':'Agent / top model',costHeading].map(h=><th key={h}>{h}</th>)}</tr></thead>
            <tbody>{visible.slice(sp*pageSize,(sp+1)*pageSize).map(s=>{
              const first=s.rows[0],sid=sessionKey(first)
              return <tr key={sid}><th><button aria-pressed={selected===sid} onClick={()=>setSelected(selected===sid?undefined:sid)}>#{s.index+1} · {names.get(first.projectId??'')} {selected===sid?'−':'+'}</button></th>
                <td>{count(s.tokens)}</td><td>{s.calls}</td><td>{count(s.fresh)}</td><td>{count(s.cache)}</td>
                <td>{pct(s.share===null?null:s.share/100)}</td><td>{count(s.output)}</td>
                <td>{when(first)}<small>{when(s.rows[s.calls-1])}</small></td>
                <td>{s.agent}<small>{s.model}</small></td><Cost rows={s.rows} config={config}/></tr>
            })}</tbody>
          </table>
        </div>
        <Pages page={sp} size={visible.length} set={setSessionPage} zh={zh}/>
        {active && <section><h2>{zh?'会话':'Session'} #{active.index+1} · {active.agent}</h2>
          <CallDetail key={selected} rows={active.rows} zh={zh}/></section>}
      </> : <p>{zh?'此范围内没有可关联的本机会话。':'No linked local sessions in this selection.'}</p>}
    </>}
  </div>
}

export default function ProjectSessions(props:Props) {
  return <Breakdown key={JSON.stringify([props.context,props.initialProjectId])} {...props}/>
}
