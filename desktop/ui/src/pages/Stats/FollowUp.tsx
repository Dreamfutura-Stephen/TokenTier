import { useMemo, useState } from 'react'
import type { RequestLog } from '../../lib/usageMetrics'
import type { BillingConfig } from '../../lib/billingTypes'
import { useSources } from '../../stores/sourceStore'
import { sourceAccess, type SavedReport } from './reportJobs'
import { makeGoal, followUp, type Goal, type Metric } from './followUpData'

const key = 'tokentier.insight.followup.v1'
function load(): Goal | null {
  try {
    const value = JSON.parse(localStorage.getItem(key) ?? 'null')
    return value?.version === 1 && typeof value.scope?.start === 'string' && typeof value.scope.end === 'string' &&
      typeof value.start === 'string' && typeof value.end === 'string' && typeof value.asOf === 'string' &&
      Number.isFinite(value.baseline?.value) && Number.isFinite(value.baseline.calls) &&
      Number.isFinite(value.baseline.days) && Number.isFinite(value.baseline.measured) &&
      typeof value.suggestion === 'string' && ['perCall','callsPerDay'].includes(value.metric) ? value : null
  } catch { return null }
}

type Props = {entry?:SavedReport;logs:RequestLog[];config:BillingConfig;zh:boolean}
export default function FollowUp({entry,logs,config,zh}:Props) {
  const access = useSources(sourceAccess)
  const [goal,setGoal] = useState(load)
  const [error,setError] = useState(false)
  const [metric,setMetric] = useState<Metric>('perCall')
  const review = useMemo(() => goal && followUp(goal,logs,config,access,new Date()),[goal,logs,config,access])
  const labels = zh ? {perCall:'每次已计量调用的 Token',callsPerDay:'有记录日均调用次数'}
    : {perCall:'Tokens per metered call',callsPerDay:'Calls per recorded day'}
  function save(next:Goal|null) {
    if (next && (!next.access || next.access !== sourceAccess())) return
    try {
      if (next) localStorage.setItem(key,JSON.stringify(next))
      else localStorage.removeItem(key)
      setGoal(next)
      setError(false)
    } catch { setError(true) }
  }
  const number = (n:number|null) => n?.toLocaleString(undefined,{maximumFractionDigits:2}) ?? '—'
  const stats = (row:Goal['baseline']) => <span>
    <strong>{number(row.value)}</strong>
    <small>{zh ? `${row.days} 个记录日 · ${row.measured}/${row.calls} 次调用有计量`
      : `${row.days} recorded days · ${row.measured}/${row.calls} calls metered`}
      {row.priced != null && (zh ? ` · 定价覆盖 ${row.priced}/${row.calls}` : ` · Priced ${row.priced}/${row.calls}`)}</small>
  </span>
  if (!goal && (!entry || !access || access !== entry.access)) return null
  return <section className="ai-result">
    <div className="ai-row"><b>{zh?'下周复查':'Weekly follow-up'}</b>
      {goal && <button className="report-link" onClick={()=>save(null)}>{zh?'删除复查':'Delete follow-up'}</button>}</div>
    {error && <p role="alert">{zh?'无法更新本机复查，请检查存储空间。':'Could not update local follow-up. Check available storage.'}</p>}
    {goal ? review ? <>
      <small>{labels[goal.metric]} · v{goal.version} · {goal.zone}</small>
      {goal.suggestion && <p>{goal.suggestion}</p>}
      <div className="ai-row">
        <div><small>{zh?'基线':'Baseline'} · {goal.scope.start} — {goal.scope.end}</small>
          {stats(goal.baseline)}<small>{zh?'快照':'Snapshot'} · {new Date(goal.asOf).toLocaleString()}</small></div>
        <div><small>{zh?'复查':'Review'} · {goal.start} — {goal.end}</small>
          {review.status==='waiting' ? (zh?'尚未开始':'Upcoming') : stats(review.current)}</div>
      </div>
      {review.status==='partial' && <small>{zh?'复查进行中，满七天后显示差值。':'In progress. Change is shown after seven days.'}</small>}
      {review.status==='complete' && <p>{review.delta==null ? (zh?'样本不足，无法比较。':'Insufficient data for comparison.')
        : (zh?'差值 ':'Change ')+(review.delta>0?'+':'')+number(review.delta)}</p>}
      <small>{zh?'沿用原报告筛选。无记录不等于零，变化不代表建议的实际收益。':'Original report filters apply. Missing days are unknown. Changes do not establish causation.'}</small>
    </> : <p>{zh?'数据源授权或时区已变化，暂停复查。':'Source access or time zone changed. Review paused.'}</p> :
      entry && <form key={entry.id} onSubmit={e=>{
        e.preventDefault()
        const index = Number(new FormData(e.currentTarget).get('follow-up'))
        save(makeGoal(entry,index,metric,new Date()))
      }}>
        {entry.result.recommendations.map((item,i)=><div key={i} className="ai-row">
          <label><input type="radio" name="follow-up" value={i} defaultChecked={i===0}/>{item}</label></div>)}
        <small>{zh?'只在本机单独保存一项复查，沿用报告筛选，从明天起观察七天。无需调用 AI。':'One follow-up is saved separately on this device. Review the next seven days with the same filters. No AI calls.'}</small>
        <div className="ai-row">
          <select aria-label={zh?'复查指标':'Follow-up metric'} value={metric} onChange={e=>setMetric(e.target.value as Metric)}>
            <option value="perCall">{labels.perCall}</option><option value="callsPerDay">{labels.callsPerDay}</option>
          </select>
          <button className="report-control" disabled={metric==='perCall' && !entry.evidence.E1.current.measured}>{zh?'保存复查':'Save follow-up'}</button>
        </div>
      </form>}
  </section>
}
