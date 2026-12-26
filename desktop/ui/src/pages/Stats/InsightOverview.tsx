import ChangeTable from './ChangeTable'
import { linkedSessionKey } from '../Logs/groups'
import { CallDetail } from './ProjectSessions'
import type { UsageSeries } from '../../lib/usageSeries'
import { changeMetrics, comparisonRows, contributionBars, type ChangeDimension } from './changeMetrics'
import './changeMetrics.css'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { RequestLog } from '../../lib/usageMetrics'
import type { BillingConfig } from '../../lib/billingTypes'
import { useAppStore, type LogScope } from '../../stores/appStore'
import { priceText, rankingData, topRanked } from '../Workbench/rankingData'
import OverviewTrend from '../Workbench/OverviewTrend'
import UsageCalendar from '../../components/UsageCalendar'
import { reportCopy } from './copy'
import { coverage } from './coverage'
import { CoverageSummary } from './CoverageSummary'
import { aggregate, agentOf, attribution, behavior, daysIn, previousRange, spike, trendBuckets, type Range } from './insights'

const compact = new Intl.NumberFormat('en',{notation:'compact',maximumFractionDigits:2}).format
const pct = (value:number)=> (value*100).toFixed(1)+'%'
const count = (value:number|null)=>value == null ? '—' : compact(value)
type Summary = ReturnType<typeof aggregate>
const metrics = ['tokens','calls','equivalent','actualAPI','days','sessions'] as const
type Key = typeof metrics[number]
function metric(group:Summary,key:Key) {
  if (key === 'equivalent' || key === 'actualAPI') {
    const prices = group.prices![key]
    const codes = Object.keys(prices)
    const complete = key === 'equivalent' ? group.prices!.pricedCalls===group.calls : group.prices!.actualCalls===group.prices!.apiCalls
    const value = codes.length===1 && complete ? Number(prices[codes[0]]) : null
    return {value,unit:codes.join('/'),text:priceText(prices)}
  }
  return {value:group[key],unit:'',text:count(group[key])}
}

function MiniTrend({points,prior,zh}:{points:(number|null)[];prior:(number|null)[];zh:boolean}) {
  const max = Math.max(...[...points,...prior].map(p=>p??0))
  if (!max || points.filter(p=>p!==null).length<2) return null
  const path = (series:typeof points)=>series.map((p,i)=>p===null ? '' :
    ((i && series[i-1]!==null ? 'L':'M') + (i*80/(series.length-1)) + ',' + (21-p*18/max))).join(' ')
  return <svg viewBox="0 0 80 24" preserveAspectRatio="none" role="img">
    <title>{zh?'实线为本期，虚线为上期':'Current (solid) and previous (dashed)'}</title>
    <path strokeDasharray="3 2" stroke="var(--color-text-dim)" d={path(prior)}/>
    <path d={path(points)}/>
  </svg>
}

function MetricStrip({logs,previous,config,range}: Pick<Props,'logs'|'previous'|'config'|'range'>) {
  const {t,i18n} = useTranslation()
  const copy = reportCopy(i18n.language)
  const zh = i18n.language.startsWith('zh')
  const labels = [t('stats.totalToken'),t('stats.calls'),t('fees.equivalent'),t('fees.actual'),copy('days'),t('logs.sessions')]
  const current = useMemo(()=>aggregate(logs,config),[logs,config])
  const before = useMemo(()=>aggregate(previous,config),[previous,config])
  const trend = useMemo(()=>trendBuckets(logs,range).map(bin=>bin.length ? aggregate(bin,config) : null),[logs,range,config])
  const prior = useMemo(()=>{
    if (!previous.length) return []
    return trendBuckets(previous,previousRange(range))
      .map(bin=>bin.length ? aggregate(bin,config) : null)
  },[previous,range,config])
  return <dl className="insight-summary">{metrics.map((key,i)=>{
    const {value,unit,text} = metric(current,key)
    const last = metric(before,key)
    const delta = previous.length && last.value!=null && value!=null && unit===last.unit ? value-last.value : null
    const change = delta!=null && last.value ? delta/last.value : null
    const price = current.prices!
    const coverage = key==='actualAPI' && price.actualCalls<price.apiCalls ? [price.actualCalls,price.apiCalls]
      : key==='equivalent' && price.pricedCalls<current.calls ? [price.pricedCalls,current.calls]
      : key==='tokens' && current.measured<current.calls ? [current.measured,current.calls] : null
    const values = (bin:Summary|null)=>{
      if (!bin) return null
      const next = metric(bin,key)
      return next.unit===unit ? next.value : null
    }
    return <div key={key}><dt>{labels[i]}{value!=null && !coverage && <MiniTrend points={trend.map(values)} prior={prior.map(values)} zh={zh}/>}</dt><dd title={value?.toLocaleString()}>{text.split(' · ').map(s=><div key={s}>{s}</div>)}</dd>
      <small>{coverage ? (zh?'覆盖 ':'Coverage ')+coverage.join('/') :
        delta!=null && (current.days!==before.days || last.value===0) ? (zh?'已记录差值 ':'Recorded Δ ')+signed(delta) :
        change===null ? (zh?'暂无可比数据':'No comparison') :
        (zh?'较上期 ':'vs prior ')+(change>0?'+':'')+pct(change)}</small>
    </div>
  })}</dl>
}

type Props = {asOf:Date;onProject?:(projectId:string)=>void;series:UsageSeries;logs:RequestLog[];previous:RequestLog[];context:LogScope;config:BillingConfig;range:Range}

export default function InsightOverview({asOf,onProject,series,logs,previous,context,config,range}:Props) {
  const comparison=useMemo(()=>coverage(logs,previous,range,asOf),[logs,previous,range,asOf])
  const {t,i18n} = useTranslation()
  const zh = i18n.language.startsWith('zh')
  const open = useAppStore(s=>s.openLogs)
  const {models,agents,change,peak,signal} = useMemo(()=>({
    models:topRanked(rankingData(logs,'model','tokens',config,series),''),
    agents:topRanked(rankingData(logs,'agent','tokens',config),''),
    change:attribution(logs,previous),
    peak:behavior(logs).peak,signal:spike(logs,previous),
  }),[logs,config,previous,series])
  const top = models[0]
  const canOpenChange = change && logs.some(r=>agentOf(r)===change.agent)
  const list = (dimension:'model'|'agent',rows:typeof models)=><section className="insight-ranking">
    <h2>{dimension==='model' ? (zh?'模型消耗排行':'Top models') : (zh?'智能体消耗排行':'Top agents')}</h2>
    {!rows.length && <p>{zh?'没有可计量的 Token':'No metered tokens'}</p>}
    {rows.map(row=><button key={row.id} disabled={!row.id} onClick={()=>open({...context,...(dimension === 'model' ? series.models.get(row.id) : {agent:row.id})})}>
      <span title={row.label ?? undefined}>{row.label || t('fees.unknown')}</span>
      <progress value={row.share??0} max={1}/><b>{compact(row.value)}</b><small>{row.share===null?'—':pct(row.share)}</small>
    </button>)}
  </section>
  return <>
    <MetricStrip logs={logs} previous={previous} config={config} range={range}/>
    <CoverageSummary data={comparison} zh={zh}/>
    {signal && <button className="insight-alert" onClick={()=>open({...context,start:signal.date,end:signal.date})}>
      <span className="material-symbols-outlined">trending_up</span>
      {zh?`${signal.date} 的 Token 消耗达到此前 7 天活跃日中位数的 ${signal.ratio.toFixed(1)} 倍`:`${signal.date} · ${signal.ratio.toFixed(1)}× the median active day in the prior week`} →
    </button>}
    <div className="report-charts"><OverviewTrend breakdown={series} logs={logs} range={range} logContext={context} analysis /></div>
    <ChangePanel logs={logs} previous={previous} context={context} onProject={onProject}/>
    <div className="insight-split">{list('model',models)}{list('agent',agents)}</div>
    <div className={'insight-findings'+(daysIn(range)<60?' short':'')}>
      <UsageCalendar logs={logs} {...range} context={context} />
      <section><h2>{zh?'关键洞察':'Highlights'}</h2>
        {change && <button disabled={!canOpenChange} onClick={()=>open({...context,agent:change.agent})}>{zh?`${change.agent} 对本期${change.change>0?'增长':'下降'}贡献最大，较上期${change.change>0?'多':'少'}用 ${compact(Math.abs(change.change))} Token。`:`Largest contributor to the net change · ${change.agent} ${change.change>0?'+':''}${compact(change.change)} tokens.`}{canOpenChange && ' →'}</button>}
        {top?.share!=null && top.id && <button onClick={()=>open({...context,...series.models.get(top.id)})}>{zh?`${top.label} 占已计量 Token 的 ${pct(top.share)}，占调用次数的 ${pct(logs.filter(r=>series.modelKey(r)===top.id).length/logs.length)}。`:`${top.label} accounted for ${pct(top.share)} of metered tokens and ${pct(logs.filter(r=>series.modelKey(r)===top.id).length/logs.length)} of calls.`} →</button>}
        {peak && <button onClick={()=>open({...context,start:peak[0],end:peak[0]})}>{zh?`调用最多的一天为 ${peak[0]}，共 ${peak[1].toLocaleString()} 次`:`Busiest day · ${peak[0]} · ${peak[1].toLocaleString()} calls`} →</button>}
      </section>
    </div>
  </>
}

const signed = (n:number)=>(n>0?'+':'')+compact(n)
function ChangePanel({logs,previous,context,onProject}:Pick<Props,'logs'|'previous'|'context'|'onProject'>) {
  const {i18n,t}=useTranslation()
  const zh=i18n.language.startsWith('zh')
  const open=useAppStore(s=>s.openLogs)
  const [dimension,setDimension]=useState<ChangeDimension>('project')
  const [session,setSession]=useState('')
  const data=useMemo(()=>changeMetrics(logs,previous,dimension),[logs,previous,dimension])
  const detailRows=useMemo(()=>{
    if (!session || dimension!=='session') return []
    const source=data?.rows.find(r=>r.id===session)?.calls?logs:previous
    return source.filter(r=>linkedSessionKey(r)===session).sort((a,b)=>a.timestampSecs-b.timestampSecs)
  },[logs,previous,data,session,dimension])
  const title=zh?'Token 变化来源':'Token changes vs prior period'
  if (!data) return <div className="report-charts"><h2>{title}</h2>
    <p>{zh?'本期或上期缺少可计量的记录，暂不拆分变化。':'Both periods need metered calls to compare changes.'}</p></div>
  const rows=contributionBars(data.rows)
  const max=Math.max(1,...rows.map(r=>Math.abs(r.delta)))
  const detail=zh?'查看本期记录':'View current records'
  return <div className="report-charts">
    <div className="report-line"><h2>{title}</h2>
      <select aria-label={zh?'变化分组':'Group changes by'} value={dimension} onChange={e=>{setSession('');setDimension(e.target.value as ChangeDimension)}}>
        <option value="project">{t('stats.project')}</option>
        <option value="model">{t('workbench.model')}</option>
        <option value="agent">{t('workbench.configAgents')}</option>
        <option value="session">{t('logs.sessions')}</option>
      </select>
    </div>
    <div className="change-grid">
      <section>
        <span>{zh?'较上期净变化':'Net change'}</span>
        <strong title={data.delta.toLocaleString()}>{signed(data.delta)}</strong>
        <div>{zh?'调用次数变化':'Call volume'} <b title={data.volumeEffect.toLocaleString()}>{signed(data.volumeEffect)}</b></div>
        <div>{zh?'单次用量变化':'Tokens per call'} <b title={data.sizeEffect.toLocaleString()}>{signed(data.sizeEffect)}</b></div>
        <p>{zh?'计量调用 · 上期 → 本期':'Metered calls · prior → current'}<br/>{data.priorCalls.toLocaleString()} → {data.currentCalls.toLocaleString()}</p>
      </section>
      <section>
        {!rows.length && <p>{zh?'各组用量不变':'No changes across groups'}</p>}
        {rows.map(row=>{
          const enabled=!row.other && (dimension==='session'?!!row.id:!!row.calls)
          const label=row.other ? (zh?'其他':'Others') : row.label || (dimension==='session'?(zh?'未关联':'Unlinked'):t('logs.unknownProject'))
          const focus=()=>{
            if (dimension==='session') return setSession(session===row.id?'':row.id)
            if (dimension==='project' && row.id && onProject) return onProject(row.id)
            open({...context,[dimension==='project'?'projectId':dimension]:row.id})
          }
          const hint=label+' · '+row.prior.toLocaleString()+' → '+row.current.toLocaleString()+(enabled && row.calls ? ' · '+detail : '')
          return <button key={row.other?'other':'row-'+row.id} title={hint} disabled={!enabled} onClick={focus}>
            <span>{label}</span>
            <i><i style={{width:Math.abs(row.delta)/max*50+'%'}} className={row.delta<0?'negative':''}/></i>
            <b>{signed(row.delta)}</b>
          </button>
        })}
      </section>
    </div>
    {detailRows.length>0 && <CallDetail key={session+context.start+context.end} rows={detailRows} zh={zh}/>}
    <details><summary>{zh?'两期明细 · 按变化幅度排序':'Period comparison · by absolute change'}</summary>
      <ChangeTable zh={zh} list={comparisonRows(data.rows,zh?'未归类':'Unassigned',zh?'其他':'Other')}/>
    </details>
  </div>
}
