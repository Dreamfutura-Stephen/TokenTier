import { coverageNote, type Coverage } from './coverage'

const average = new Intl.NumberFormat(undefined,{maximumFractionDigits:1}).format
const percent = new Intl.NumberFormat(undefined,{style:'percent',maximumFractionDigits:2}).format
const show = (value:number|null,format=average)=>value===null?'—':format(value)

export function CoverageSummary({data,zh}:{data:Coverage;zh:boolean}) {
  const periods=[data.current,data.previous]
  const {current,previous}=data
  const growth=current.tokens!==null && previous.tokens ? current.tokens/previous.tokens-1 : null
  return <section className="insight-coverage">
    <div className="coverage-periods">{periods.map((p,i)=>
      <div key={i}>
        <b>{(zh?['本期','上期']:['Current','Prior'])[i]}</b> {p.start} – {p.end} · {p.cutoff}
        <div>{zh?'有记录':'Recorded days'} <b>{p.recordedDays}</b> · {zh?'计量天数':'Metered days'} <b>{p.meteredDays}</b></div>
        <div>{zh?'每计量日':'Per metered day'} <b>{show(p.tokensPerMeteredDay)}</b> · {zh?'每计量调用':'Per metered call'} <b>{show(p.tokensPerMeteredCall)}</b> Token</div>
      </div>)}</div>
    <div className="coverage-note">{coverageNote(data,zh)}</div>
    <details>
      <summary>{zh?'已记录总量变化与缓存口径':'Recorded token change and cache metrics'}</summary>
      <div>{zh?'已记录 Token 总量变化':'Recorded token change'} · {show(growth,percent)}</div>
      <div className="coverage-periods">{periods.map((p,i)=>
        <div key={i}>
          <b>{(zh?['本期','上期']:['Current','Prior'])[i]}</b> · {zh?'有缓存读数的调用':'Calls reporting cache reads'} {p.cacheReadReportedCalls} / {p.calls}
          <div>{zh?'缓存读取 / 全部 Token':'Cache reads / all tokens'} · {show(p.cacheReadOfTotal,percent)}</div>
          <div>{zh?'缓存读取 / 输入':'Cache reads / input'} · {show(p.cacheReadOfInput,percent)}</div>
          <div>{zh?'正缓存读取调用 / 全部调用':'Positive cache reads / all calls'} · {show(p.positiveCacheReadsOfCalls,percent)}</div>
        </div>)}</div>
    </details>
  </section>
}
