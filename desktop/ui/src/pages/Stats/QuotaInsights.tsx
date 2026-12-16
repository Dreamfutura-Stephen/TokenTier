import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { LocalChannels } from '../../lib/localChannels'
import { canQueryBalance, channelQuota } from '../../lib/quota'
import {
  balancePrefix, periodHistory, readQuotaHistory, subscriptionReadings, windowEstimate, type Point,
} from '../../lib/quotaHistory'
import { useGatewayStore, type Channel } from '../../stores/gatewayStore'
import './quotaInsights.css'

type Props = { range: { start: string; end: string }; snapshot?: LocalChannels }
type Row = {
  id: string
  name: string
  unit: string
  points: Point[]
  current?: number
  reset?: number
  expires?: number
  checked?: number
  subscription?: boolean
}

function HistoryChart({ points, percent, unit, language }: {
  points: Point[]; percent: boolean; unit: string; language: string
}) {
  const [cursor, setCursor] = useState<number>()
  const zh = language.startsWith('zh')
  const when = (time: number) => new Date(time * 1000).toLocaleString(language, {
    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
  })
  if (points.length < 2) return <p className="qi-empty">
    {points.length
      ? (zh ? '已有 1 条记录，收到下一次读数后显示趋势。' : 'One reading recorded. The trend will appear after the next reading.')
      : (zh ? '所选日期内暂无快照。' : 'No readings in this period.')}
  </p>
  const start = points[0][0]
  const end = points[points.length - 1][0]
  const low = percent ? 0 : Math.min(0, ...points.map(p => p[1]))
  const high = percent ? 100 : Math.max(0, ...points.map(p => p[1])) || (low < 0 ? 0 : 1)
  const x = (time: number) => (time - start) / (end - start || 1) * 100
  const y = (value: number) => (high - value) / (high - low) * 100
  const active = Math.min(cursor ?? points.length - 1, points.length - 1)
  const [at, value] = points[active]
  const segments = points.map(([time, v, reset], i) => {
    const gap = !i || (percent && (reset !== points[i - 1][2] || time - points[i - 1][0] > 1800))
    return (gap ? 'M' : 'L') + x(time).toFixed(2) + ' ' + y(v).toFixed(2) + (gap ? 'h0' : '')
  })
  return <div className="qi-chart">
    <div className="qi-readout" aria-live="polite">
      {when(at)} <strong>{value.toLocaleString(language, { maximumFractionDigits: 8 })} {unit}</strong>
    </div>
    <div className="qi-scale">
      <span>{high.toLocaleString(language)}</span>
      <span>{low.toLocaleString(language)}</span>
    </div>
    <div className="qi-plot" role="slider" aria-label={zh ? '剩余快照' : 'Remaining quota history'}
      tabIndex={0} aria-valuemin={1} aria-valuemax={points.length} aria-valuenow={active + 1}
      aria-valuetext={when(at) + ' ' + value + ' ' + unit}
      onPointerMove={e => {
        const bounds = e.currentTarget.getBoundingClientRect()
        const target = start + (e.clientX - bounds.left) / bounds.width * (end - start)
        setCursor(points.reduce((found, p, i) => Math.abs(p[0] - target) < Math.abs(points[found][0] - target) ? i : found, 0))
      }}
      onPointerLeave={() => setCursor(undefined)}
      onKeyDown={e => {
        if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return
        e.preventDefault()
        setCursor(Math.max(0, Math.min(points.length - 1, active + (e.key === 'ArrowRight' ? 1 : -1))))
      }}>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <path d={segments.join('')} vectorEffect="non-scaling-stroke" />
      </svg>
      <i style={{left: x(at) + '%', top: y(value) + '%'}} />
    </div>
    <div className="qi-times"><span>{when(start)}</span><span>{when(end)}</span></div>
  </div>
}

export default function QuotaInsights({ range, snapshot }: Props) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language
  const zh = locale.startsWith('zh')
  const channels = useGatewayStore(s => s.channels)
  const [selected, setSelected] = useState('')
  const [prefixes, setPrefixes] = useState(new Map<Channel, string | null>())
  useEffect(() => {
    if (!Object.keys(readQuotaHistory()).some(id => id.startsWith('balance:'))) return
    let active = true
    const checks = channels.filter(ch => canQueryBalance(ch, channels))
    void Promise.all(checks.map(async ch => [ch, await balancePrefix(ch)] as const)).then(entries => {
      if (active) setPrefixes(new Map(entries))
    })
    return () => { active = false }
  }, [channels])
  const [clock, setClock] = useState(() => Date.now() / 1000)
  useEffect(() => {
    const timer = window.setInterval(() => setClock(Date.now() / 1000), 15000)
    return () => window.clearInterval(timer)
  }, [])
  const now = Math.max(clock, snapshot?.quota.checked ?? 0)
  const history = readQuotaHistory()
  const live = new Map(subscriptionReadings(snapshot, now).map(item => [item.id, item.point]))
  const installed = snapshot?.quota.installed ?? []
  const rows: Row[] = []
  const unavailable: string[] = []
  const time = (seconds: number) => new Date(seconds * 1000).toLocaleString(locale, {
    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
  })
  const duration = (minutes: number) => {
    if (minutes === 10080) return zh ? '每周' : 'Weekly'
    if (minutes === 1440) return zh ? '每天' : 'Daily'
    return minutes % 60 ? minutes + (zh ? ' 分钟' : ' min') : minutes / 60 + (zh ? ' 小时' : ' h')
  }
  for (const id of new Set([...live.keys(), ...Object.keys(history)])) {
    if (id.startsWith('balance:')) continue
    const [agent, minutes] = id.split(':')
    const label = installed.find(a => a.id === agent)?.name ?? (agent === 'codex' ? 'Codex' : agent)
    const point = live.get(id)
    rows.push({ id, name: label + ' · ' + duration(Number(minutes)), unit: '%', points: history[id] ?? [],
      subscription: true, current: point?.[1], checked: point?.[0], reset: point?.[2] ?? undefined })
  }
  for (const tool of installed) {
    if (!rows.some(r => r.id.startsWith(tool.id + ':'))) unavailable.push(tool.name)
  }
  for (const ch of channels) {
    if (ch.status !== 'ACTIVE' || ch.vendorType === 'Local' || ch.planType === 'local') continue
    const q = channelQuota(ch, now)
    const prefix = prefixes.get(ch)
    const balances = prefix ? Object.keys(history).filter(id => id.startsWith(prefix)) : []
    for (const id of balances) {
      const latest = history[id].at(-1)!
      rows.push({ id, name: ch.name, unit: id.split(':').at(-1)!, points: history[id],
        current: q.expired ? undefined : latest[1], checked: latest[0] })
    }
    if (balances.length) continue
    if (!q.unit || q.remaining == null) {
      if (ch.planType || q.unit) unavailable.push(ch.name)
      continue
    }
    const units = { percent: '%', balance: ch.currency || t('channelCard.balanceUnit'),
      credits: t('channelCard.creditUnit'), requests: t('channelCard.requestUnit'), tokens: 'Token' }
    rows.push({ id: 'channel-' + ch.id, name: ch.name, points: [], unit: units[q.unit],
      current: q.remaining, expires: Date.parse(ch.expiresAt || '') / 1000 })
  }

  const table = rows.map(row => ({ ...row, period: periodHistory(row.points, range) }))
  const active = table.find(row => row.id === selected) ?? table.find(row => row.period.points.length) ?? table[0]
  return <div className="quota-insights">
    <p>{zh ? '本机全部渠道 · 日期仅筛选历史趋势和耗尽记录。API 余额以看板最近一次手动查询为准。'
      : 'All local channels. Dates filter trends and depletion events only. API balances reflect manual checks on the dashboard.'}</p>
    {active ? <>
      <div className="report-scroll">
        <table>
          <thead><tr>
            <th>{zh ? '渠道与窗口' : 'Channel / window'}</th>
            <th>{t('fees.left')}</th>
            <th>{zh ? '每小时消耗' : 'Hourly use'}</th>
            <th>{zh ? '预计耗尽' : 'Estimated depletion'}</th>
            <th>{zh ? '重置 / 到期' : 'Reset / expiry'}</th>
            <th>{zh ? '耗尽记录' : 'Depletions'}</th>
          </tr></thead>
          <tbody>{table.map(row => {
            const estimate = row.subscription && row.current != null && row.checked === row.points.at(-1)?.[0]
              ? windowEstimate(row.points, now) : null
            const end = row.reset || row.expires
            return <tr key={row.id}>
              <th scope="row"><button aria-pressed={active.id === row.id} onClick={() => setSelected(row.id)}>
                {row.name}
              </button>{row.checked && <small>{zh ? '更新于 ' : 'Checked '}{time(row.checked)}</small>}</th>
              <td>{row.current != null ? <>
                <strong>{row.current.toLocaleString(locale, { maximumFractionDigits: 8 })} {row.unit}</strong>
                {row.unit === '%' && <progress aria-label={row.name} max={100} value={row.current} />}
              </> : '—'}</td>
              <td>{estimate ? estimate.rate.toFixed(2) + (zh ? ' 个百分点' : ' pp') : '—'}</td>
              <td>{row.current != null && row.current <= 0 ? (zh ? '已耗尽' : 'Depleted')
                : !estimate ? '—' : estimate.depletion ? time(estimate.depletion) : (zh ? '可用至重置' : 'Until reset')}</td>
              <td>{end ? time(end) : '—'}</td>
              <td>{row.period.points.length ? row.period.exhaustions : '—'}</td>
            </tr>
          })}</tbody>
        </table>
      </div>
      <section className="report-charts">
        <div className="report-line">
          <h2>{zh ? '剩余额度趋势' : 'Remaining quota'}</h2>
          <select aria-label={zh ? '额度渠道' : 'Quota channel'} value={active.id} onChange={e => setSelected(e.target.value)}>
            {table.map(row => <option key={row.id} value={row.id}>{row.name} · {row.unit}</option>)}
          </select>
        </div>
        <HistoryChart key={active.id + range.start + range.end} points={active.period.points}
          percent={!!active.subscription} unit={active.unit} language={locale} />
      </section>
      <p>{zh ? '预测依据同一窗口最近 6 小时内的连续快照，至少需观察 30 分钟并有消耗。耗尽次数仅统计已观测到的记录。'
        : 'Forecasts require at least 30 minutes of continuous usage observations within one window over the last six hours. Only observed depletions are counted.'}</p>
    </> : <p className="qi-empty">{zh ? '暂无可读取的额度。可在看板的「额度」中查看支持的渠道或手动查询 API 余额。'
      : 'No quota readings yet. Visit Quota on the dashboard for available channels and manual balance checks.'}</p>}
    {!!unavailable.length && <details><summary>{t('fees.noQuota')} · {unavailable.length}</summary>
      <p>{unavailable.join(' · ')}</p></details>}
  </div>
}
