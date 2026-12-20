import { useId, useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { UsageSeries } from '../../lib/usageSeries'
import { resolveBilling } from '../../lib/billing'
import { billingDisplay } from '../../lib/billingDisplay'
import { monthlyUsage, tokenBreakdown, type RequestLog } from '../../lib/usageMetrics'
import { useAppStore, type LogScope } from '../../stores/appStore'
import { usePricingConfig } from '../../stores/pricingStore'
import { modelColorOrder, modelStack, priceText, rankingData, seriesColor, topRanked, type Dimension, type Metric } from './rankingData'
import OverviewRanking from './OverviewRanking'
import { areaLayers } from './areaLayers'
import './overview-trend.css'

type Period = 'hour' | 'day' | 'month'
type Range = Pick<LogScope, 'start' | 'end'>
type Props = {
  breakdown: UsageSeries
  logs: RequestLog[]
  range: Range
  calendar?: ReactNode
  costsOnly?: boolean
  analysis?: boolean
  logContext?: Pick<LogScope, 'source' | 'model' | 'billing' | 'agent' | 'plan'>
}

const titles = {
  zh: '用量趋势', 'zh-tw': '用量趨勢', en: 'Usage trend', es: 'Tendencia de uso',
  fr: 'Évolution de l’usage', ja: '使用量の推移', ko: '사용량 추이',
}
const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumSignificantDigits: 3 })
const percent = (share: number | null) => share == null ? '—'
  : share > 0 && share < .001 ? '<0.1%' : (100 * share).toFixed(1) + '%'
const pad = (n: number) => String(n).padStart(2, '0')
const dayKey = (d: Date) => [d.getFullYear(), pad(d.getMonth() + 1), pad(d.getDate())].join('-')

function buckets(logs: RequestLog[], start: string, end: string, period: Period) {
  const first = new Date(start + 'T00:00:00')
  const last = new Date(end + 'T00:00:00')
  if (period === 'month') {
    return monthlyUsage(logs, first, last).map(({ date, logs }) => {
      const from = dayKey(date)
      const to = dayKey(new Date(date.getFullYear(), date.getMonth() + 1, 0))
      return { label: from.slice(0, 7), logs, scope: { start: from < start ? start : from, end: to > end ? end : to } }
    })
  }
  if (period === 'hour') {
    const hours: RequestLog[][] = Array.from({ length: 24 }, () => [])
    for (const row of logs) hours[new Date(row.timestampSecs * 1000).getHours()].push(row)
    return hours.map((logs, hour) => ({
      label: pad(hour) + ':00', logs, scope: { start, end, bucket: logs[0]?.timestampSecs },
    }))
  }
  const days = new Map<string, RequestLog[]>()
  for (const d = first; d <= last; d.setDate(d.getDate() + 1)) days.set(dayKey(d), [])
  for (const row of logs) days.get(dayKey(new Date(row.timestampSecs * 1000)))?.push(row)
  return Array.from(days, ([day, logs]) => ({
    label: day.slice(5).replace('-', '/'), logs, scope: { start: day, end: day },
  }))
}

// Dock to the edge of the hovered slot so the pointer can reach a scrollable
// model list without passing through another time bucket.
function tooltipPosition(index: number, count: number) {
  const left = index + .5 >= count * .45
  const distance = left ? count - index - 1 : index
  const inset = `calc(${(distance + .5) * 100 / count}% + min(22px, ${50 / count}%))`
  const available = `calc(100% - ${inset} + ${left ? 56 : 12}px)`
  return { [left ? 'right' : 'left']: inset, width: `clamp(238px, ${available}, 438px)` }
}

function scaleTop(max: number, money: boolean) {
  const order = 10 ** Math.floor(Math.log10(max / 4 || 1))
  const step = ([1, 2, 2.5, 5, 10].find(n => n * order >= max / 4) ?? 10) * order
  return 4 * (money ? step : Math.ceil(step))
}

export default function OverviewTrend({ breakdown, logs: sourceLogs, range: { start, end }, calendar, costsOnly, analysis, logContext }: Props) {
  const { t } = useTranslation()
  const lang = useAppStore(s => s.lang)
  const openLogs = useAppStore(s => s.openLogs)
  const config = usePricingConfig()
  const [metric, setMetric] = useState<Metric>(costsOnly ? 'equivalent' : 'tokens')
  const measure = costsOnly ? (metric === 'actual' ? 'apiCost' : 'official') : metric
  const logs = useMemo(() => measure === 'apiCost'
    ? sourceLogs.filter(log => resolveBilling(log, config).mode === 'api') : sourceLogs, [sourceLogs, measure, config])
  const [currency, setCurrency] = useState('')
  const [monthly, setMonthly] = useState(false)
  const [hover, setHover] = useState<number | null>(null)
  const days = (Date.parse(end) - Date.parse(start)) / 86400000 + 1
  const period = days === 1 ? 'hour' : monthly || days > 60 ? 'month' : 'day'
  const points = useMemo(() => buckets(logs, start, end, period), [logs, start, end, period])
  const money = metric === 'actual' || metric === 'equivalent'
  const [dimension, setDimension] = useState<Dimension>('model')
  const tooltipId = useId()
  const modelOrder = useMemo(() => modelColorOrder(sourceLogs, breakdown.modelKey), [sourceLogs, breakdown])
  const models = useMemo(() => rankingData(logs, 'model', measure, config, breakdown), [logs, measure, config, breakdown])
  const groups = useMemo(() => dimension === 'model' ? models : rankingData(logs, dimension, measure, config),
    [models, logs, dimension, measure, config])
  const { covered, currencies } = models
  const unit = currencies.includes(currency) ? currency : currencies[0] ?? ''
  const legend = useMemo(() => topRanked(models, unit, models.rows.length), [models, unit])
  const series = useMemo(() => points.map(p =>
    modelStack(rankingData(p.logs, 'model', measure, config, breakdown), modelOrder, unit)
  ), [points, measure, config, modelOrder, unit, breakdown])
  const max = Math.max(...series.map(s => s.total ?? 0))
  const top = scaleTop(max, money)
  const [share,setShare] = useState(false)
  const layers = useMemo(()=>analysis ? areaLayers(series,top,share) : [],[analysis,series,top,share])
  const zh = lang.startsWith('zh')
  const labels = { tokens: 'Token', calls: t('stats.calls'),
    actual: costsOnly ? (zh ? 'API 调用费用' : 'API call cost') : t('fees.actual'),
    equivalent: costsOnly ? (zh ? 'API 等效官价' : 'API list value') : t('fees.equivalent') }
  const metrics: Metric[] = costsOnly ? ['equivalent', 'actual'] : ['tokens', 'calls', 'actual', 'equivalent']
  const title = costsOnly ? (zh ? '调用费用趋势' : 'Call cost trend') : titles[lang] ?? titles.en
  const active = hover == null ? null : points[hover]
  const detail = useMemo(() => {
    if (!active?.logs.length || hover == null) return null
    const rows = [...series[hover].rows].sort((a,b) => (b.value ?? -1) - (a.value ?? -1))
    const total = active.logs.some(log => log.usageAvailable !== false) ? tokenBreakdown(active.logs).total : null
    return { total, cost: billingDisplay(active.logs, config, 6), rows }
  }, [active, config, hover, series])

  const chart = <section className="overview-trend">
    <div className="overview-trend-head">
      <h2>{title}</h2>
      {money && unit && covered < logs.length && <span>{t('fees.priced')} {covered}/{logs.length}</span>}
      <div className="trend-choices">
        {metrics.map(m => <button key={m} aria-pressed={metric === m} onClick={() => setMetric(m)}>{labels[m]}</button>)}
      </div>
      {analysis && <select aria-label={lang.startsWith('zh') ? '趋势展示' : 'Trend display'}
        value={share ? 'share' : 'value'} onChange={e=>setShare(e.target.value==='share')}>
        <option value="value">{lang.startsWith('zh') ? '用量' : 'Amount'}</option>
        <option value="share">{lang.startsWith('zh') ? '占比' : 'Share'}</option>
      </select>}
      {currencies.length > 1 && <select aria-label={labels[metric]} value={unit} onChange={e => setCurrency(e.target.value)}>
        {currencies.map(c => <option key={c}>{c}</option>)}
      </select>}
      {days > 1 && days <= 60 ? <select aria-label={t('workbench.interval')} value={period} onChange={e => setMonthly(e.target.value === 'month')}>
        <option value="day">{t('workbench.byDay')}</option><option value="month">{t('workbench.byMonth')}</option>
      </select> : <span>{t(days === 1 ? 'workbench.byHour' : 'workbench.byMonth')}</span>}
    </div>
    {!logs.length || (money && !unit) ? <div className="trend-empty">
      {logs.length ? t('fees.unpriced') : t('workbench.emptyUsageTitle')}
    </div> : <>
      <div className="trend-plot">
        <div className="trend-scale">
          {[1, .75, .5, .25, 0].map((v,i) => <span key={i}>{share ? v*100+'%' : compact.format(top * v)}{!share && !i && currencies.length === 1 && ' ' + unit}</span>)}
        </div>
        <div className="trend-bars" onMouseLeave={() => setHover(null)}>
          {analysis && <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="trend-area" aria-hidden="true">
            {layers.map(layer=><polygon key={layer.index} points={layer.points} fill={seriesColor(layer.index)} />)}
          </svg>}
          {points.map((p,i) => {
            const { total: value, rows } = series[i]
            return <button key={p.label} className="trend-slot" aria-disabled={!p.logs.length}
              aria-describedby={i === hover && detail ? tooltipId : undefined}
              aria-label={[p.label, labels[metric], value ?? '—', unit].join(' ')}
              tabIndex={p.logs.length ? 0 : -1} onMouseMove={() => { if (i !== hover) setHover(i) }} onFocus={() => setHover(i)}
              onBlur={() => setHover(null)} onKeyDown={e => { if (e.key === 'Escape') setHover(null) }}
              onClick={() => { if (p.logs.length) openLogs({ source: 'local', ...logContext, ...p.scope,
                ...(measure === 'apiCost' && { billing: { account: logContext?.billing?.account ?? '', mode: 'api' } }) }) }}>
              {!analysis && value != null && value > 0 && <i className="trend-stack" style={{ height: value / top * 100 + '%' }}>
                {rows.map(row => row.share != null && row.share > 0 && <i key={row.id}
                  style={{ flexGrow: row.share * 100, background: seriesColor(row.index) }} />)}
              </i>}
              {i % Math.ceil(points.length / (period === 'month' ? 6 : 8)) === 0 && <span>{p.label}</span>}
            </button>
          })}
          {active && detail && hover != null && <div key={active.label} id={tooltipId} role="tooltip"
            className="trend-detail" style={tooltipPosition(hover, points.length)}>
            <header><strong>{active.label}</strong><span>{labels.calls} · {active.logs.length.toLocaleString()}</span></header>
            <div className="trend-models" data-metric={metric}>
              <div className="trend-row">
                <span>{t('workbench.model')}</span>
                {metric !== 'calls' && <span>{labels.calls}</span>}
                <span>{labels[metric]}{unit && ' · ' + unit}</span>
                <span>{t('dashboard.share')}</span>
              </div>
              {detail.rows.map(row => <div key={row.id} className="trend-row">
                <span><i style={{ background: seriesColor(row.index) }} />{breakdown.models.get(row.id)!.model}
                  <small>{breakdown.detail(row.id, true)}</small>
                </span>
                {metric !== 'calls' && <span>{row.calls.toLocaleString()}</span>}
                <b>{row.value == null ? '—' : money ? compact.format(row.value) : row.value.toLocaleString()}</b>
                <span>{percent(row.share)}</span>
              </div>)}
            </div>
            <footer>
              <div>{t('stats.totalToken')} <b>{detail.total?.toLocaleString() ?? '—'}</b></div>
              {(costsOnly ? detail.cost.officialCount : detail.cost.equivalentCount) > 0 && <div>{labels.equivalent} <b>{priceText(costsOnly ? detail.cost.officialAmounts : detail.cost.equivalentAmounts)}</b></div>}
              {(costsOnly ? detail.cost.apiCostCount : detail.cost.actualCount) > 0 && <div>{labels.actual} <b>{priceText(costsOnly ? detail.cost.apiCostAmounts : detail.cost.actualAmounts)}</b></div>}
            </footer>
          </div>}
        </div>
      </div>
      {legend.length > 0 && <div className="trend-legend">
        {legend.map(row => <span key={row.id} title={breakdown.label(row.id)}>
          <i style={{ background: seriesColor(modelOrder.get(row.id) ?? 5) }} />{breakdown.caption(row.id)}
        </span>)}
      </div>}
    </>}
  </section>

  if (costsOnly || analysis) return chart
  return <>
    <div className="overview-charts">{chart}{calendar}</div>
    {logs.length > 0 && <OverviewRanking series={breakdown} data={groups} modelOrder={modelOrder} dimension={dimension} onDimension={setDimension}
      metric={metric} onMetric={setMetric} unit={unit} range={{ start, end }} />}
  </>
}
