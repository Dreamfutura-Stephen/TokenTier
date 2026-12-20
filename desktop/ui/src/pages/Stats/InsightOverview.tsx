import type { UsageSeries } from '../../lib/usageSeries'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import type { RequestLog } from '../../lib/usageMetrics'
import type { BillingConfig } from '../../lib/billingTypes'
import { useAppStore, type LogScope } from '../../stores/appStore'
import { priceText, rankingData, topRanked } from '../Workbench/rankingData'
import OverviewTrend from '../Workbench/OverviewTrend'
import UsageCalendar from '../../components/UsageCalendar'
import { reportCopy } from './copy'
import { aggregate, attribution, behavior, daysIn, spike, trendBuckets, type Range } from './insights'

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

function MiniTrend({points}:{points:(number|null)[]}) {
  const max = Math.max(...points.map(p=>p??0))
  if (!max || points.length<2 || points.filter(p=>p!==null).length<2) return null
  const path = points.map((p,i)=>p===null ? '' : ((i && points[i-1]!==null ? 'L':'M') + (i*80/(points.length-1)) + ',' + (21-p*18/max))).join(' ')
  return <svg viewBox="0 0 80 24" preserveAspectRatio="none" aria-hidden="true"><path d={path}/></svg>
}

function MetricStrip({logs,previous,config,range}: Pick<Props,'logs'|'previous'|'config'|'range'>) {
  const {t,i18n} = useTranslation()
  const copy = reportCopy(i18n.language)
  const zh = i18n.language.startsWith('zh')
  const labels = [t('stats.totalToken'),t('stats.calls'),t('fees.equivalent'),t('fees.actual'),copy('days'),t('logs.sessions')]
  const current = useMemo(()=>aggregate(logs,config),[logs,config])
  const before = useMemo(()=>aggregate(previous,config),[previous,config])
  const trend = useMemo(()=>trendBuckets(logs,range).map(bin=>bin.length ? aggregate(bin,config) : null),[logs,range,config])
  return <dl className="insight-summary">{metrics.map((key,i)=>{
    const {value,unit,text} = metric(current,key)
    const last = metric(before,key)
    const change = previous.length && last.value && value!=null && unit===last.unit ? value/last.value-1 : null
    const price = current.prices!
    const coverage = key==='actualAPI' && price.actualCalls<price.apiCalls ? [price.actualCalls,price.apiCalls]
      : key==='equivalent' && price.pricedCalls<current.calls ? [price.pricedCalls,current.calls]
      : key==='tokens' && current.measured<current.calls ? [current.measured,current.calls] : null
    const values = trend.map(bin=>{
      if (!bin) return 0
      const next = metric(bin,key)
      return next.unit===unit ? next.value : null
    })
    return <div key={key}><dt>{labels[i]}{value!=null && !coverage && <MiniTrend points={values}/>}</dt><dd title={value?.toLocaleString()}>{text.split(' · ').map(s=><div key={s}>{s}</div>)}</dd>
      <small>{coverage ? (zh?'覆盖 ':'Coverage ')+coverage.join('/') :
        change===null ? (zh?'暂无可比数据':'No comparison') :
        (zh?'较上期 ':'vs prior ')+(change>0?'+':'')+pct(change)}</small>
    </div>
  })}</dl>
}

type Props = {series:UsageSeries;logs:RequestLog[];previous:RequestLog[];context:LogScope;config:BillingConfig;range:Range}

export default function InsightOverview({series,logs,previous,context,config,range}:Props) {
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
    {signal && <button className="insight-alert" onClick={()=>open({...context,start:signal.date,end:signal.date})}>
      <span className="material-symbols-outlined">trending_up</span>
      {zh?`${signal.date} 的 Token 消耗达到此前 7 天活跃日中位数的 ${signal.ratio.toFixed(1)} 倍`:`${signal.date} · ${signal.ratio.toFixed(1)}× the median active day in the prior week`} →
    </button>}
    <div className="report-charts"><OverviewTrend breakdown={series} logs={logs} range={range} logContext={context} analysis /></div>
    <div className="insight-split">{list('model',models)}{list('agent',agents)}</div>
    <div className={'insight-findings'+(daysIn(range)<60?' short':'')}>
      <UsageCalendar logs={logs} {...range} context={context} />
      <section><h2>{zh?'关键洞察':'Highlights'}</h2>
        {change && <p>{zh?`${change.agent} 对本期${change.change>0?'增长':'下降'}贡献最大，较上期${change.change>0?'多':'少'}用 ${compact(Math.abs(change.change))} Token。`:`Largest contributor to the net change · ${change.agent} ${change.change>0?'+':''}${compact(change.change)} tokens.`}</p>}
        {top?.share!=null && top.id && <p>{zh?`${top.label} 占已计量 Token 的 ${pct(top.share)}，占调用次数的 ${pct(logs.filter(r=>series.modelKey(r)===top.id).length/logs.length)}。`:`${top.label} accounted for ${pct(top.share)} of metered tokens and ${pct(logs.filter(r=>series.modelKey(r)===top.id).length/logs.length)} of calls.`}</p>}
        {peak && <button onClick={()=>open({...context,start:peak[0],end:peak[0]})}>{zh?`调用最多的一天为 ${peak[0]}，共 ${peak[1].toLocaleString()} 次`:`Busiest day · ${peak[0]} · ${peak[1].toLocaleString()} calls`} →</button>}
      </section>
    </div>
  </>
}
