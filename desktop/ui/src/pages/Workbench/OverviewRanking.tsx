import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAppStore, type LogScope } from '../../stores/appStore'
import { usePricingConfig } from '../../stores/pricingStore'
import type { UsageSeries } from '../../lib/usageSeries'
import { tokenBreakdown } from '../../lib/usageMetrics'
import { summarizeBilling } from '../../lib/billing'
import { priceText, seriesColor, type rankingData, type Dimension, type Metric } from './rankingData'
import './OverviewRanking.css'

const short = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 2 })
const count = (n: number | null) => n == null ? '—' : short.format(n)
const percent = (share: number | null) => share == null ? '—' : share > 0 && share < .1 ? '<0.1%' : share.toFixed(1) + '%'

type Props = {
  data: ReturnType<typeof rankingData>
  series: UsageSeries
  modelOrder: Map<string, number>
  dimension: Dimension
  onDimension: (next: Dimension) => void
  metric: Metric
  onMetric: (next: Metric) => void
  unit: string
  range: Pick<LogScope, 'start' | 'end'>
}

export default function OverviewRanking({ series, data, modelOrder, dimension, onDimension, metric, onMetric, unit, range }: Props) {
  const { t } = useTranslation()
  const setPage = useAppStore(s => s.setPage)
  const openLogs = useAppStore(s => s.openLogs)
  const config = usePricingConfig()
  const [expanded, setExpanded] = useState(false)
  const dimensions = { model: t('workbench.model'), provider: t('workbench.configProviders'), agent: t('workbench.configAgents'), project: t('stats.project') }
  const metrics = { tokens: 'Token', calls: t('stats.calls'), equivalent: t('fees.equivalent'), actual: t('fees.actual') }
  const rows = useMemo(() => {
    const all = data.rows.map(group => ({ ...group, value: group.values[unit] }))
    const total = all.reduce((sum, r) => sum + (r.value ?? 0), 0)
    all.sort((a, b) => (b.value ?? -1) - (a.value ?? -1))
    return all.slice(0, expanded ? all.length : 5).map(({ items, id, label, value }) => {
      const tokens = tokenBreakdown(items)
      const cost = summarizeBilling(items, config, 8)
      const scope = dimension === 'project' ? { projectId: items[0].projectId ?? '' }
        : dimension === 'provider' ? { vendor: id || '—' }
        : dimension === 'agent' ? { agent: id } : series.models.get(id)
      return {
        id, label, scope, tokens, calls: items.length, cost,
        total: items.some(r => r.usageAvailable !== false) ? tokens.total : null,
        share: value == null || !total ? null : value / total * 100,
      }
    })
  }, [data, dimension, unit, config, expanded, series])

  function column(key: Metric) {
    const selected = key === metric
    return <th scope="col" aria-sort={selected ? 'descending' : undefined}>
      <button onClick={() => onMetric(key)}>{metrics[key]}{selected && <span aria-hidden="true"> ↓</span>}</button>
    </th>
  }

  return <section className="overview-ranking">
    <header className="rank-toolbar">
      <h2>{t('dashboard.breakdown')}</h2>
      <div className="rank-options" role="group" aria-label={t('dashboard.breakdown')}>
        {(Object.keys(dimensions) as Dimension[]).map(key =>
          <button key={key} aria-pressed={dimension === key} onClick={() => { setExpanded(false); onDimension(key) }}>{dimensions[key]}</button>)}
      </div>
      <button className="rank-more" onClick={() => setPage('stats')}>{t('nav.stats')} ↗</button>
    </header>
    <div className="rank-scroll">
      <table aria-label={t('dashboard.breakdown')}>
        <thead><tr>
          <th scope="col">{dimensions[dimension]}</th>
          <th scope="col">{metrics[metric]} · {t('dashboard.share')}{unit && ' (' + unit + ')'}</th>
          {column('tokens')}{column('calls')}
          <th scope="col">{t('dashboard.cacheRate')}</th>
          {column('equivalent')}{column('actual')}
          <th aria-label={t('fees.details')} />
        </tr></thead>
        <tbody>{rows.map(({ id, label, tokens, total, cost, calls, share, scope }, index) => {
          const model = dimension === 'model' && series.models.get(id)
          const name = label || (dimension === 'project' ? t('logs.unknownProject') : t('fees.unknown'))
          const view = () => openLogs({ source: 'local', ...range, ...scope })
          const color = seriesColor(dimension === 'model' ? modelOrder.get(id) ?? index : index)
          return <tr key={id} onClick={view}>
            <th scope="row"><button title={name} aria-label={name + ' · ' + t('fees.details')}>
              <i style={{ background: color }} /><span>{model
                ? <>{model.model}<small>{series.plans.get(model.plan)}</small></>
                : name}</span>
            </button></th>
            <td><div className="rank-share">
              <div><i style={{ width: (share ?? 0) + '%', background: color }} /></div>{percent(share)}
            </div></td>
            <td title={total?.toLocaleString()}>{count(total)}</td>
            <td>{calls.toLocaleString()}</td>
            <td title={t('usage.cacheRead') + ' ' + count(tokens.cache)}>{percent(tokens.share)}</td>
            <td title={t('fees.equivalentHint')}>{priceText(cost.equivalentAmounts)}
              {cost.equivalentCount > 0 && cost.equivalentCount < calls && <small>{cost.equivalentCount}/{calls}</small>}</td>
            <td title={t('fees.actualHint')}>{priceText(cost.actualAmounts)}
              {cost.actualCount > 0 && cost.actualCount < cost.apiCount && <small>{cost.actualCount}/{cost.apiCount}</small>}</td>
            <td><span className="material-symbols-outlined" aria-hidden="true">chevron_right</span></td>
          </tr>
        })}</tbody>
      </table>
    </div>
    {data.rows.length > 5 && <button className="rank-expand" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
      {expanded ? t('dashboard.less') : t('workbench.viewAll') + ' (' + data.rows.length + ')'}
    </button>}
  </section>
}
