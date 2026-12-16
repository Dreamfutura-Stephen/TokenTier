import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { BillingConfig } from '../../lib/billingTypes'
import type { RequestLog } from '../../lib/usageMetrics'
import type { PriceChange } from '../../lib/pricing/history'
import { usePricingStore } from '../../stores/pricingStore'
import { reportCopy } from './copy'
import { costInsights } from './costMetrics'
import { mediaItem } from './priceRows'
import './costInsights.css'

type Range = { start: string; end: string }

function RateHistory({ range }: { range: Range }) {
  const { t, i18n } = useTranslation()
  const zh = i18n.language.startsWith('zh')
  const copy = reportCopy(i18n.language)
  const [expanded, setExpanded] = useState(false)
  const changes = usePricingStore(s => s.changes)
  const start = new Date(range.start + 'T00:00:00').getTime()
  const end = new Date(range.end + 'T23:59:59.999').getTime()
  const rows = changes.filter(row => row.at >= start && row.at <= end)
  const labels: Record<string, string> = {
    input: t('usage.uncached'), output: t('dashboard.output'), read: t('usage.cacheRead'),
    write: t('usage.cacheWrite'), longWrite: copy('longWrite'), explicitRead: copy('explicit'),
  }
  const format = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'short', timeStyle: 'short' })
  function describe({ model, item, band }: PriceChange) {
    if (band === 'media') {
      const { unit, spec, label } = mediaItem(model, item)
      const name = label === 'audio' || label === 'video' || label === 'inputImage' || label === 'outputImage'
        ? copy(label) : t('media.' + label)
      return [name, spec, copy(unit)].filter(Boolean).join(' · ')
    }
    const tier = typeof band === 'number' ? '> ' + band.toLocaleString() : copy(band === 'base' ? 'standard' : band)
    return [labels[item] ?? item, tier, copy('millionTokens')].join(' · ')
  }
  return <details onToggle={e => setExpanded(e.currentTarget.open)}>
    <summary>{zh ? '本机单价变动' : 'Local price history'} · {rows.length}</summary>
    {expanded && <>
      <p>{zh ? '按所选日期展示所有厂商的单价变动，保留最近 1,000 条。时间为本机发现变动的时间，等效价格仍使用最新可用单价。'
        : 'Changes detected locally across all providers in the selected dates. Up to 1,000 changes are kept. Equivalents use current rates.'}</p>
      {!!rows.length && <div className="report-scroll">
        <table><thead><tr>
          <th>{t('workbench.model')}</th><th>{copy('item')}</th><th>{copy('unitPrice')}</th><th>{copy('checked')}</th>
        </tr></thead><tbody>
          {rows.map((row, i) => <tr key={i}>
            <th scope="row">{row.model}</th><td>{describe(row)}</td>
            <td>{row.provider === 'doubao' ? 'CNY' : 'USD'} {row.before} → {row.after}</td>
            <td>{format.format(row.at)}</td>
          </tr>)}
        </tbody></table>
      </div>}
    </>}
  </details>
}

export default function CostInsights({ logs, range, config }: { logs: RequestLog[]; range: Range; config: BillingConfig }) {
  const { t, i18n } = useTranslation()
  const zh = i18n.language.startsWith('zh')
  const copy = reportCopy(i18n.language)
  const data = useMemo(() => costInsights(logs, range, config), [logs, range, config])
  const { subscriptions, perMillion, perSession, forecast, savings } = data
  const money = (currency: string, n: number) => currency + ' ' + (n && Math.abs(n) < 0.000001
    ? n.toPrecision(2) : n.toLocaleString(i18n.language, { minimumFractionDigits: 2, maximumFractionDigits: Math.abs(n) >= 1 ? 2 : 6 }))
  const amounts = (values: Record<string, number | string>) => Object.entries(values)
    .map(([currency, amount]) => money(currency, Number(amount))).join(' · ') || '—'

  return <section className="cost-insights">
    {(!!data.apiCount || !!savings.calls) && <>
      <div className="cost-readings">
        {!!data.apiCount && <>
          <div>{zh ? 'API 实付 / 百万 Token' : 'API spend / 1M tokens'}
            <b>{perMillion ? money(perMillion.currency, perMillion.value) : '—'}</b></div>
          <div>{zh ? 'API 实付 / 会话' : 'API spend / session'}
            <b>{perSession ? money(perSession.currency, perSession.value) : '—'}</b></div>
          <div>{zh ? '预计本月 API 消费' : 'Projected API spend this month'}
            <b>{forecast ? amounts(forecast) : '—'}</b></div>
        </>}
        {!!savings.calls && <div>{zh ? '缓存读取节约估算' : 'Est. cache read savings'}
          <b>{savings.usd !== null ? money('USD', savings.usd) : '—'}</b>
          <small>{t('fees.priced')} {savings.priced}/{savings.calls}</small>
        </div>}
      </div>
      <details>
        <summary>{zh ? '计算依据与覆盖范围' : 'Calculation and coverage'}</summary>
        {!!data.apiCount && <p>{zh
          ? '仅计算同币种且实付完整的数据。百万 Token 成本限文本请求，会话均价仅计已关联会话的 API 调用。本月预测要求范围覆盖月初至今天，按已过日期的日均实付外推，至少需 3 个已结束的活跃日。'
          : 'Only fully billed, single-currency samples qualify. Token rates use text calls. Session averages use linked API calls. Projections require month-to-date coverage and use the mean across completed days, including at least three active days.'}</p>}
        {!!savings.calls && <p>{zh
          ? '缓存读取量乘以同档非缓存输入与缓存读取的单价差。仅比较有标准报价的文本调用，未扣除写入费用，不代表实际退款。'
          : 'Cache reads × the difference between uncached and cached rates in the same tier. Quoted text calls only. Excludes writes and does not indicate an actual refund.'}</p>}
      </details>
    </>}
    {!!subscriptions.length && <>
      <h2>{zh ? '订阅价值' : 'Subscription value'} · {range.end.slice(0, 7)}</h2>
      <div className="report-scroll"><table>
        <thead><tr>
          <th>{copy('account')}</th><th>{t('fees.monthly')}</th><th>{t('fees.equivalent')}</th>
          <th>{copy('coverage')}</th><th>{zh ? '价值倍数' : 'Value multiple'}</th>
        </tr></thead>
        <tbody>{subscriptions.map(row => <tr key={row.account.id}>
          <th scope="row">{row.account.name}</th>
          <td>{row.monthly !== null ? money(row.account.currency!, row.monthly) : '—'}</td>
          <td>{amounts(row.equivalentAmounts)}</td>
          <td>{row.equivalentCount}/{row.calls}</td>
          <td>{row.multiple === null ? '—' : row.multiple > 0 && row.multiple < 0.01 ? '<0.01×' : row.multiple.toFixed(2) + '×'}</td>
        </tr>)}</tbody>
      </table></div>
      <p>{zh ? '按结束日所在自然月内的已筛选记录计算。覆盖整月或本月至今、计价完整且币种一致时，显示等效价格 ÷ 当前配置月费。'
        : 'Filtered usage in the last selected calendar month. Equivalent cost ÷ configured monthly fee requires a full month or month to date, complete pricing and matching currency.'}</p>
    </>}
    <RateHistory range={range} />
  </section>
}
