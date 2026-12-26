import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { openExternalUrl } from '../../lib/tauri'
import type { PriceChange } from '../../lib/pricing/history'
import { usePricingStore } from '../../stores/pricingStore'
import { reportCopy } from './copy'
import { costFormat, costView, type Data } from './costView'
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

export function CostOverview({ data, rate, onRateChange }: {
  data: Data; rate: number; onRateChange: (rate: number) => void
}) {
  const { i18n } = useTranslation()
  const zh = i18n.language.startsWith('zh')
  const { readings, headings, rows, inferenceNote, planNote } = costView(data, i18n.language, rate)
  const [draft, setDraft] = useState<string | null>(null)
  const { bill } = data
  return <section className="cost-overview">
    <dl>{readings.map(([label, value, note]) => <div key={label}>
      <dt>{label}</dt><dd>{value.split(' · ').map(line => <div key={line}>{line}</div>)}<small>{note}</small></dd>
    </div>)}</dl>
    <div className="cost-comparison-head">
      {!!rows.length && <h2>{planNote
        ? (zh ? '共享套餐 · ' : 'Shared plans · ') + costFormat(i18n.language, rate).amounts(data.planAmounts)
        : (zh ? '套餐与按量调用对比' : 'Subscriptions vs. pay as you go')}</h2>}
      <label>
        {zh ? '估算汇率（非实时）' : 'Estimated rate (not live)'} · 1 USD =
        <input type="number" inputMode="decimal" step="any" min="0" value={draft ?? rate}
          aria-label={zh ? '每美元折合人民币' : 'CNY per USD'}
          aria-invalid={draft !== null && !(Number(draft) > 0)}
          onChange={event => {
            const { value, valueAsNumber } = event.currentTarget
            setDraft(value)
            if (Number.isFinite(valueAsNumber) && valueAsNumber > 0) onRateChange(valueAsNumber)
          }}
          onBlur={() => setDraft(null)}
          onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur() }} />
        CNY
      </label>
    </div>
    {!!rows.length && <>
      {planNote && <p className="cost-inference">{planNote}</p>}
      <div className="report-scroll"><table>
        <thead><tr>{headings.map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
        <tbody>{rows.map(({ id, cells, source, periods }) => <tr key={id} title={[...periods].sort().join(' / ')}>
          <th scope="row">{cells[0]}</th>
          <td>{source ? <button onClick={() => void openExternalUrl(source)}>{cells[1]} ↗</button> : cells[1]}</td>
          {cells.slice(2).map((cell, i) => <td key={i}>{cell}</td>)}
        </tr>)}</tbody>
      </table></div>
      {inferenceNote && <p className="cost-inference">{inferenceNote}</p>}
    </>}
    <details>
      <summary>{zh ? '成本计算与定价依据' : 'Cost calculation and sources'}</summary>
      <p>{zh
        ? '区间折算成本 = 月费 × 所选天数 ÷ 当月天数，按自然月计算。同一账号跨模型仅计一次，筛选模型不分摊月费。月内换档从新档位首次出现日估算，同日档位冲突则该月暂不计费。'
        : 'Each month’s prorated cost is the monthly fee × selected days ÷ days in that month. Each account counts once across models. A tier change starts on its first observed day. Conflicting tiers on the same day leave that month unpriced.'}</p>
      <p>{zh
        ? '默认汇率取自欧洲央行 2026-12-18 的参考汇率（1 USD = 6.7038 CNY）。月费保留原币种，人民币金额除以上方汇率换算为美元。价值倍数 = 同量 API 官价 ÷ 区间折算成本。报价不完整时，仅按有报价的调用估算倍数。推定的历史调用仅用于对比，不计入账单或额度。'
        : 'The default of 6.7038 CNY per USD uses ECB reference rates for 2026-12-18. Monthly fees retain their original currency. Divide CNY by the rate above to get USD. The value multiple is equivalent API cost divided by prorated cost. Partial estimates use priced calls only. Inferred past calls are for comparison only and do not affect billing or quotas.'}</p>
      <p>{zh
        ? '个人套餐采用 2026-12-17 核对的标准月付价，未计年付优惠、税费或历史调价。缺少官价时可使用已配置的月费。参考行、未归属及未计价调用不计入总成本。'
        : 'Standard personal monthly prices checked on 2026-12-17 exclude annual discounts, taxes and historical changes. Configured fees can fill gaps. Reference rows, unassigned calls and unpriced usage are excluded.'}</p>
      <p>{zh
        ? `API 依次采用账单或扣点折算（${bill.actualCount} 次）、账号规则（${bill.estimated} 次）、模型官价（${bill.apiFallbackCount} 次）。全量 API 等效价仅用于对比，不计入总成本。`
        : `API priority is billed or converted debits (${bill.actualCount}), account estimates (${bill.estimated}), then public rates (${bill.apiFallbackCount}). Equivalent API prices are excluded from the total.`}</p>
    </details>
  </section>
}

export default function CostInsights({ data, range, rate }: { data: Data; range: Range; rate: number }) {
  const { t, i18n } = useTranslation()
  const zh = i18n.language.startsWith('zh')
  const { perMillion, perSession, forecast, savings } = data
  const { money, amounts } = costFormat(i18n.language, rate)

  return <section className="cost-insights">
    {(!!data.bill.actualCount || (!data.filtered && !!data.bill.apiCostCount) || !!savings.calls) && <>
      <div className="cost-readings">
        {!!data.bill.actualCount && <>
          {!data.filtered && <div>{zh ? '其中 API 实付' : 'Billed API cost'}<b>{amounts(data.bill.actualAmounts)}</b></div>}
          <div>{zh ? 'API 实付 / 百万 Token' : 'API spend / 1M tokens'}
            <b>{perMillion ? amounts({ [perMillion.currency]: perMillion.value }) : '—'}</b></div>
          <div>{zh ? 'API 实付 / 会话' : 'API spend / session'}
            <b>{perSession ? amounts({ [perSession.currency]: perSession.value }) : '—'}</b></div>
          <div>{zh ? '预计本月 API 消费' : 'Projected API spend this month'}
            <b>{forecast ? amounts(forecast) : '—'}</b></div>
        </>}
        {!data.filtered && data.bill.apiCostCount > data.bill.actualCount &&
          <div>{zh ? '其中 API 估算' : 'Estimated API cost'}<b>{amounts(data.bill.estimatedAmounts)}</b>
            <small>{zh ? `规则 ${data.bill.estimated} 次 · 官价 ${data.bill.apiFallbackCount} 次`
              : `${data.bill.estimated} by rule · ${data.bill.apiFallbackCount} at list price`}</small>
          </div>}
        {!!savings.calls && <div>{zh ? '缓存读取节约估算' : 'Est. cache read savings'}
          <b>{savings.usd !== null ? money('USD', savings.usd) : '—'}</b>
          <small>{t('fees.priced')} {savings.priced}/{savings.calls}</small>
        </div>}
      </div>
      {(!!data.bill.actualCount || !!savings.calls) && <details>
        <summary>{zh ? '计算依据与覆盖范围' : 'Calculation and coverage'}</summary>
        {!!data.bill.actualCount && <p>{zh
          ? '仅计算同币种且实付完整的数据。百万 Token 成本限文本请求，会话均价仅计已关联会话的 API 调用。本月预测要求范围覆盖月初至今天，按已过日期的日均实付外推，至少需 3 个已结束的活跃日。'
          : 'Only fully billed, single-currency samples qualify. Token rates use text calls. Session averages use linked API calls. Projections require month-to-date coverage and use the mean across completed days, including at least three active days.'}</p>}
        {!!savings.calls && <p>{zh
          ? '缓存读取量乘以同档非缓存输入与缓存读取的单价差。仅比较有标准报价的文本调用，未扣除写入费用，不代表实际退款。'
          : 'Cache reads × the difference between uncached and cached rates in the same tier. Quoted text calls only. Excludes writes and does not indicate an actual refund.'}</p>}
      </details>}
    </>}
    <RateHistory range={range} />
  </section>
}
