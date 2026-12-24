import CreditUsageDetails from '../../components/CreditUsageDetails'
import { relayScope, unlimitedLabel } from '../../lib/relayPlatforms'
import { apiDeductions } from '../../lib/billing'
import type { RequestLog } from '../../lib/usageMetrics'
import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'
import { quotaIssueText } from '../../components/quotaSourceCopy'
import type { BillingConfig } from '../../lib/billingTypes'
import { accountLabel, type LocalChannels } from '../../lib/localChannels'
import { canQueryBalance } from '../../lib/quota'
import { balancePrefix, periodHistory, readQuotaHistory } from '../../lib/quotaHistory'
import { isTauri } from '../../lib/tauri'
import { useGatewayStore, type Channel } from '../../stores/gatewayStore'
import { seriesColor } from '../Workbench/rankingData'
import { cycle, quotaData } from './quotaData'
import QuotaTrend from './QuotaTrend'
import './quotaInsights.css'

type Props = {
  allLogs: RequestLog[]
  range: { start: string; end: string }
  config: BillingConfig
  snapshot?: LocalChannels
  observedAt: number
  failed?: boolean
  refresh: () => Promise<void>
}
type Row = ReturnType<typeof quotaData>['rows'][number]

function countdown(seconds: number, zh: boolean) {
  const minutes = Math.ceil(seconds / 60)
  if (minutes < 1) return zh ? '即将耗尽' : 'Almost depleted'
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  const duration = [h && h + (zh ? ' 小时' : 'h'), m && m + (zh ? ' 分钟' : 'm')].filter(Boolean).join(' ')
  return zh ? '约剩 ' + duration : 'About ' + duration + ' left'
}

function forecastText(row: Row, now: number, time: (s: number) => string, locale: string) {
  const zh = locale.startsWith('zh')
  const f = row.forecast
  if (!row.subscription || (!row.minutes && row.creditUsage)) return [zh ? '不适用' : 'Not applicable']
  if (row.status === 'expired') return [row.reset ? (zh ? '已到重置时间' : 'Reset time passed') : (zh ? '已到期' : 'Expired')]
  if (row.status === 'last' || row.status === 'missing') {
    const issue = row.issue === 'network' && zh ? '网络异常，请稍后刷新' : row.issue && quotaIssueText(locale, row.issue, row.device)
    return [zh ? '等待新读数' : 'Awaiting update', issue]
  }
  if (f?.state === 'exhausted' || row.current === 0) return [zh ? '已耗尽' : 'Depleted']
  if (!f || f.state === 'unknownReset') return [zh ? '缺少重置时间' : 'Reset time unavailable']
  if (f.state === 'insufficient') {
    const minutes = Math.floor(f.observedSeconds / 60)
    return [zh ? '采集中' : 'Collecting data', minutes < 30
      ? (zh ? '已观察 ' + minutes + ' / 30 分钟' : minutes + ' / 30 min observed')
      : (zh ? '还需一次读数' : 'One more reading needed')]
  }
  if (f.state === 'idle') return [zh ? '近期无消耗' : 'No recent use']
  if (f.state === 'untilReset') return [zh ? '预计可用至重置' : 'Should last until reset']
  if (f.depletion) return [time(f.depletion), countdown(f.depletion - now, zh)]
  return [zh ? '等待新读数' : 'Awaiting update']
}

export default function QuotaInsights({ allLogs, range, config, snapshot, observedAt, failed, refresh }: Props) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language
  const zh = locale.startsWith('zh')
  const channels = useGatewayStore(s => s.channels)
  const [selected, setSelected] = useState('')
  const [prefixes, setPrefixes] = useState(new Map<Channel, string | null>())
  const [pending, setPending] = useState(false)
  const [failedAt, setFailedAt] = useState<number>()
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
  const now = Math.max(clock, observedAt || 0)
  const time = (seconds: number) => new Date(seconds * 1000).toLocaleString(locale, {
    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
  })
  const { rows, unavailable } = useMemo(() => quotaData(snapshot, readQuotaHistory(), now, channels, config, prefixes, apiDeductions(allLogs, config, now)),
    [snapshot, now, channels, config, prefixes, allLogs])
  const table = useMemo(() => {
    const units: Record<string,string> = { percent: '%', balance: t('channelCard.balanceUnit'),
      credits: t('channelCard.creditUnit'), requests: t('channelCard.requestUnit'), tokens: 'Token' }
    return rows.map((row, index) => ({
      ...row, label: accountLabel(row.name, row.accountNumber, zh, row.maskedName) + (row.minutes ? ' · ' + cycle(row.minutes, zh) : ''),
      color: seriesColor(index), unit: units[row.unit] ?? row.unit, period: periodHistory(row.points, range),
    }))
  }, [rows, range, t, zh])
  const { available, hasSubscriptions, active, plotted } = useMemo(() => {
    const available = table.filter(row => row.points.length)
    const subscriptions = available.filter(row => row.subscription)
    const hasSubscriptions = !!subscriptions.length
    const active = available.find(row => row.id === selected) ?? (hasSubscriptions ? undefined : available[0])
    return { available, hasSubscriptions, active, plotted: active ? [active] : subscriptions }
  }, [table, selected])
  const earliest = table.flatMap(({ label, forecast }) => forecast?.depletion ? [{label, at: forecast.depletion}] : [])
    .sort((a,b) => a.at - b.at)[0]
  const loading = isTauri && !failed && !snapshot?.quota.checked
  const error = failed || (failedAt != null && (snapshot?.quota.checked ?? 0) <= failedAt)
  async function reload() {
    setPending(true)
    try {
      await refresh()
      setFailedAt(undefined)
    } catch {
      setFailedAt(snapshot?.quota.checked ?? 0)
    } finally {
      setPending(false)
    }
  }
  return <div className="quota-insights">
    <div className="report-line qi-head">
      <h2>{zh ? '剩余额度' : 'Remaining quota'}</h2>
      <p role="status">{pending || loading ? (zh ? '正在获取订阅额度…' : 'Checking subscriptions…')
        : error ? (zh ? '刷新失败，请稍后重试' : 'Refresh failed. Try again shortly.')
        : earliest ? (zh ? earliest.label + ' 预计最早于 ' + time(earliest.at) + ' 耗尽'
          : earliest.label + ' may run out first, around ' + time(earliest.at)) : ''}</p>
      {isTauri && <button className="report-control" disabled={pending || loading} onClick={reload}>
        <span className={'material-symbols-outlined' + (pending || loading ? ' animate-spin' : '')} aria-hidden="true">refresh</span>
        {zh ? '刷新额度' : 'Refresh quota'}
      </button>}
    </div>
    {table.length ? <>
      <div className="report-scroll">
        <table>
          <thead><tr>
            <th>{zh ? '账号 / 周期' : 'Account / cycle'}</th>
            <th>{t('fees.left')}</th>
            <th>{zh ? '每小时消耗' : 'Hourly use'}</th>
            <th>{zh ? '预计耗尽' : 'Estimated depletion'}</th>
            <th>{zh ? '重置 / 到期' : 'Reset / expiry'}</th>
            <th>{zh ? '耗尽次数' : 'Depletions'}</th>
          </tr></thead>
          <tbody>{table.map(row => {
            const creditsOnly = row.subscription && !row.minutes && row.current == null && !!row.creditUsage
            const end = row.reset || row.expires || (creditsOnly && row.creditUsage?.resetsAt)
            const [prediction, note] = forecastText(row, now, time, locale)
            const rate = row.forecast?.rate
            const previous = row.status === 'last' || row.status === 'expired' || row.status === 'missing'
            return <tr key={row.id} style={{'--qi-color':row.color} as CSSProperties}>
              <th scope="row">{row.points.length ? <button aria-pressed={active?.id === row.id}
                onClick={() => setSelected(active?.id === row.id && hasSubscriptions ? '' : row.id)}>
                <i className="qi-key"/>{row.label}
              </button> : row.label}
                {!!row.plan && <small>{[row.plan, relayScope(row.relayScope, zh)].filter(Boolean).join(' · ')}</small>}
                {row.subscription && !creditsOnly && <CreditUsageDetails usage={row.creditUsage} />}
              </th>
              <td className={previous ? 'qi-old' : ''}>{creditsOnly ? <CreditUsageDetails usage={row.creditUsage} /> : row.unlimited && row.current == null ? unlimitedLabel(row.relayScope, zh) : row.current != null ? <>
                <strong>{row.current.toLocaleString(locale, {maximumFractionDigits:8})} {row.unit}</strong>
                {row.percent != null && <progress aria-label={row.label} max={100} value={row.percent}/>}
                {row.unlimited && <small>{unlimitedLabel(row.relayScope, zh)}</small>}
              </> : row.status === 'expired' ? (zh ? '已过期' : 'Expired') : (zh ? '暂未获取' : 'Unavailable')}
                {!row.subscription && <CreditUsageDetails usage={row.creditUsage} />}
                {row.checked && <small>{previous ? (zh ? '上次读取 ' : 'Last seen ') : row.status === 'manual'
                  ? (zh ? '手动查询 ' : 'Manual ') : (zh ? '更新于 ' : 'Checked ')}{time(row.checked)}</small>}
              </td>
              <td>{rate == null ? '—' : rate.toFixed(2) + (zh ? ' 个百分点' : ' pp')}</td>
              <td className={row.forecast?.depletion || row.forecast?.state === 'exhausted' ? 'qi-risk' : ''}>
                {prediction}{note && <small>{note}</small>}
              </td>
              <td>{end ? time(end) : '—'}</td>
              <td>{row.period.points.length ? row.period.exhaustions : '—'}</td>
            </tr>
          })}</tbody>
        </table>
      </div>
      <p>{zh ? '按同一周期近 6 小时内的平均消耗速度估算。需连续观察至少 30 分钟且有 3 次读数。用量变化时，预计时间也会调整。'
        : 'Estimates use the latest continuous stretch of up to 6 hours in this cycle. At least 3 readings over 30 minutes are required. Estimates change with usage.'}</p>
      {!!available.length && <section className="report-charts">
        <div className="report-line">
          <h2>{zh ? '剩余额度趋势' : 'Quota history'}</h2>
          <select aria-label={zh ? '额度渠道' : 'Quota channel'} value={active?.id ?? ''} onChange={e => setSelected(e.target.value)}>
            {hasSubscriptions && <option value="">{zh ? '全部订阅周期' : 'All subscription cycles'}</option>}
            {available.map(row => <option key={row.id} value={row.id}>{row.label} · {row.unit}</option>)}
          </select>
        </div>
        <QuotaTrend key={(active?.id ?? '') + range.start + range.end} rows={plotted} locale={locale} time={time}/>
      </section>}
      <p>{zh ? '日期范围仅影响趋势和耗尽次数。虚线连接间隔超过 30 分钟、额度回升或周期重置前后的读数，仅供参考。API 余额来自最近一次查询。'
        : 'Dates filter history and observed depletions only. Dashed lines bridge gaps over 30 minutes, increases and resets. API balances reflect the latest check.'}</p>
    </> : !loading && !pending && <p className="qi-empty">{zh ? '暂无可读取的额度。可在看板的「额度」中查看支持的渠道或手动查询 API 余额。'
      : 'No quota readings yet. Visit Quota on the dashboard for available channels and manual balance checks.'}</p>}
    {!!unavailable.length && <details><summary>{t('fees.noQuota')} · {unavailable.length}</summary>
      <p>{unavailable.join(' · ')}</p></details>}
  </div>
}
