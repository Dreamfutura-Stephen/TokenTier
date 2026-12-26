import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { invoke } from '../../lib/tauri'
import { hasTranscript, type RequestLog } from '../../lib/usageMetrics'
import { behavior, promptCategory, type Range } from './insights'
import { agentOverlap } from './changeMetrics'
import './changeMetrics.css'
import { sessionGroups } from '../Logs/groups'

type Message = {role:string; text:string; timestampSecs?:number}
function PromptSample({logs,range}:{logs:RequestLog[];range:Range}) {
  const {i18n} = useTranslation()
  const zh = i18n.language.startsWith('zh')
  const [counts,setCounts] = useState<Record<string,number>>()
  const [running,setRunning] = useState(false)
  const active = useRef(false)
  useEffect(()=>()=>{active.current=false},[])
  const labels:Record<string,string> = zh
    ? {code:'编程',language:'翻译',writing:'写作',data:'数据分析',search:'检索',other:'其他'}
    : {code:'Coding',language:'Translation',writing:'Writing',data:'Analysis',search:'Research',other:'Other'}
  async function analyze() {
    active.current=true
    setRunning(true)
    const result:Record<string,number> = {}
    const start = +new Date(range.start+'T00:00:00')
    const end = +new Date(range.end+'T23:59:59.999')
    const recent = sessionGroups([...logs].reverse().filter(r=>r.eventId && hasTranscript(r))).slice(0,20)
    for (const [row] of recent) {
      if (!active.current) return
      const transcript = await invoke<{messages:Message[]}>('get_session_messages',{eventId:row.eventId}).catch(()=>null)
      for (const message of transcript?.messages ?? []) {
        if (message.role!=='user'||!message.timestampSecs||message.timestampSecs*1000<start||message.timestampSecs*1000>end) continue
        const key = promptCategory(message.text)
        result[key]=(result[key]??0)+1
      }
    }
    if (active.current) { setRunning(false);setCounts(result) }
  }
  const total = Object.values(counts??{}).reduce((sum,n)=>sum+n,0)
  return <details className="prompt-sample">
    <summary>{zh?'提示词类型 · 可选本机分析':'Prompt categories · Optional local analysis'}</summary>
    <p>{zh?'点击后仅在本机读取最近 20 个匹配会话，按关键词粗分期间内有时间记录的用户消息。结果为抽样消息数，不计入 AI 报告。':'On demand only. Classifies dated user messages locally by keyword in up to 20 recent matching sessions. Sample counts stay out of AI reports.'}</p>
    {!counts ? <button className="report-control" disabled={running} onClick={()=>void analyze()}>{running?'…':(zh?'在本机分析':'Analyze locally')}</button>
      : total ? <div>{Object.entries(counts).sort((a,b)=>b[1]-a[1]).map(([k,v])=><span key={k}>{labels[k]} {v} · {Math.round(v*100/total)}%</span>)}</div>
      : <p>{zh?'没有可分析的本机消息。':'No dated user messages available.'}</p>}
  </details>
}

export default function Behavior({logs,range,local}:{logs:RequestLog[];range:Range;local:boolean}) {
  const {t,i18n}=useTranslation()
  const zh=i18n.language.startsWith('zh')
  const {hours,streak} = useMemo(()=>behavior(logs),[logs])
  const {minutes,overlap,combinations} = useMemo(()=>agentOverlap(logs),[logs])
  const max = Math.max(...hours)
  const label = (hour:number)=>String(hour).padStart(2,'0')+':00'
  const peak = hours.indexOf(max)
  const weekdays = Array.from({length:7},(_,i)=>new Date(2024,0,1+i).toLocaleDateString(i18n.language,{weekday:'short'}))
  return <>
    <div className="report-charts">
      <div className="report-line"><h2>{zh?'每周调用时段':'Calls by weekday and hour'}</h2>
        <span>{zh?'最长连续活跃':'Longest streak'} · {streak} {zh?'天':'days'}</span></div>
      <div className="hour-grid usage-calendar">
        {weekdays.map((day,i)=><span key={i} style={{gridArea:(i+1)+' / 1'}}>{day}</span>)}
        {hours.map((n,i)=><i key={i} data-level={n?Math.ceil(4*n/max):0}
          style={{gridArea:(1+Math.floor(i/24))+' / '+(2+i%24)}} title={weekdays[Math.floor(i/24)]+' '+label(i%24)+' · '+n+' '+t('stats.calls')}/>)}
        {[0,3,6,9,12,15,18,21].map(n=><span key={n} style={{gridArea:'8 / '+(n+2)+' / 9 / span 3'}}>{label(n)}</span>)}
      </div>
      <p>{zh?'调用最集中的时段':'Peak hour'} · {weekdays[Math.floor(peak/24)]} {label(peak%24)} · {max.toLocaleString()} {zh?'次调用':'calls'}</p>
    </div>
    <div className="report-charts agent-overlap">
      <div className="report-line">
        <h2>{zh?'多智能体同分钟活跃':'Multiple agents in the same minute'}</h2>
        <b>{minutes ? (100*overlap/minutes).toFixed(1)+'%' : '—'}</b>
      </div>
      <p>{overlap.toLocaleString()} / {minutes.toLocaleString()} {zh?'个活跃分钟内有多个智能体发起调用，不代表实际并行时长。':'active minutes had calls from multiple agents. This does not measure concurrent runtime.'}</p>
      {combinations.slice(0,5).map(({agents,minutes:n})=><div key={JSON.stringify(agents)}>
        <span>{agents.join(' + ')}</span>
        <progress value={n} max={overlap}/>
        <b>{n.toLocaleString()} {zh?'分钟':'min'}</b>
      </div>)}
    </div>
    {local && logs.some(l=>hasTranscript(l) && l.sessionId && l.eventId) && <PromptSample logs={logs} range={range}/>}
  </>
}
