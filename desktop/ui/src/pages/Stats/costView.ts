import type { costInsights } from './costMetrics'

export type Data = ReturnType<typeof costInsights>
type Amounts = Record<string, number | string>
// ECB 2026-12-18: 7.1757 CNY/EUR ÷ 1.0704 USD/EUR.
export const defaultRate = 6.7038
const rateKey = 'tokentier.cost.cnyPerUsd'
export function savedRate() {
  try {
    const rate = Number(localStorage.getItem(rateKey))
    if (Number.isFinite(rate) && rate > 0) return rate
  } catch { /* Storage may be disabled. */ }
  return defaultRate
}

export function saveRate(rate: number) {
  try { localStorage.setItem(rateKey, String(rate)) } catch { /* Session only. */ }
}

export function converted(values: Amounts, rate: number) {
  const result = { ...values }
  if (Object.hasOwn(values, 'CNY') && Number.isFinite(rate) && rate > 0) {
    result.USD = Number(values.USD ?? 0) + Number(values.CNY) / rate
    delete result.CNY
  }
  return result
}

export function costFormat(locale: string, rate = defaultRate) {
  const money = (currency: string, n: number) => currency + ' ' + (n && Math.abs(n) < 0.000001
    ? n.toPrecision(2) : n.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: Math.abs(n) >= 1 ? 2 : 6 }))
  const amounts = (values: Amounts) => Object.entries(converted(values, rate))
    .map(([currency, amount]) => money(currency, Number(amount))).join(' · ') || '—'
  return { money, amounts }
}

export function comparison(row: Data['subscriptions'][number], rate: number) {
  const fee = row.currency && row.period != null ? converted({ [row.currency]: row.period }, rate) : {}
  const equivalent = converted(row.equivalentAmounts, rate)
  const [unit] = Object.keys(fee)
  const multiple = !row.reference && row.equivalentCount && Number(fee[unit]) > 0
    && Object.keys(equivalent).length === 1 && Object.hasOwn(equivalent, unit)
    ? Number(equivalent[unit]) / Number(fee[unit]) : null
  return { fee, equivalent, multiple }
}

export function costView(data: Data, locale: string, rate = defaultRate) {
  const zh = locale.startsWith('zh')
  const { bill, subscriptions, total, planAmounts, excluded } = data
  const { money, amounts } = costFormat(locale, rate)
  const plans = subscriptions.filter(row => !row.reference)
  const priced = plans.filter(row => row.period !== null).length
  const estimateCount = bill.apiCostCount - bill.actualCount
  const readings = [
    [excluded ? (zh ? '已知成本估算' : 'Known cost estimate') : (zh ? '预估总成本' : 'Estimated cost'), amounts(total), excluded
      ? (zh ? excluded.toLocaleString() + ' 次调用未计入' : excluded.toLocaleString() + ' calls excluded')
      : (zh ? '套餐折算 + API 调用' : 'Plans + API calls')],
    [zh ? '套餐折算成本' : 'Prorated plans', amounts(planAmounts), plans.length
      ? (zh ? '已计价 ' + priced + '/' + plans.length + ' 项' : priced + '/' + plans.length + ' plans priced')
      : (zh ? '暂无已归属的订阅调用' : 'No linked subscription calls')],
    [zh ? 'API 调用费用' : 'API call cost', amounts(bill.apiCostAmounts), bill.apiCount
      ? (zh ? '实付 ' + bill.actualCount + ' 次 · 估算 ' + estimateCount + ' 次' : bill.actualCount + ' billed · ' + estimateCount + ' estimated')
      : (zh ? '无按量调用' : 'No API calls')],
    [zh ? '全量 API 等效价' : 'All calls at API rates', amounts(bill.officialAmounts),
      (zh ? '仅供对比 · 覆盖 ' : 'Reference only · ') + bill.officialCount.toLocaleString() + '/' + data.calls.toLocaleString()],
  ]
  const headings = zh ? ['订阅套餐', '计价依据', '月费', '区间折算', '同量 API 官价', '价值倍数']
    : ['Subscription', 'Basis', 'Monthly', 'Prorated', 'Equivalent API cost', 'Value multiple']
  const basis = zh ? { configured: '配置月费', official: '月付官价', current: '当前套餐官价', unknown: '暂无报价', conflict: '同日档位冲突' }
    : { configured: 'Configured', official: 'List price', current: 'Current plan', unknown: 'Unpriced', conflict: 'Conflicting tiers' }
  const rows = subscriptions.map(row => {
    const label = row.name === 'MiniMax Code' ? row.label.replace(/^MiniMax /, '') : row.label
    const name = label && label !== row.name ? row.name + ' · ' + label : row.name
    const compared = row.calls + row.inferredCalls
    const partial = row.equivalentCount < compared
    const coverage = partial ? ' (' + row.equivalentCount + '/' + compared + ')' : ''
    const { fee, equivalent, multiple } = comparison(row, rate)
    const approximate = partial || row.inferredCalls > 0 ? '≈' : ''
    const cells = [
      name, row.reference ? (zh ? '仅参考 · 未计入' : 'Not counted') : basis[row.basis],
      row.currency && row.monthly != null ? money(row.currency, row.monthly) : '—',
      amounts(fee),
      (row.inferredCalls && row.equivalentCount ? '≈' : '') + amounts(equivalent) + coverage,
      multiple === null ? '—' : multiple > 0 && multiple < 0.01 ? '<0.01×' : approximate + multiple.toFixed(2) + '×',
    ]
    return { ...row, multiple, cells }
  })
  const inferred = subscriptions.reduce((sum, row) => sum + row.inferredCalls, 0)
  const count = inferred.toLocaleString(locale)
  const inferenceNote = inferred ? (zh
    ? `MiniMax 有 ${count} 次本月调用仅能确认渠道，按本机唯一的当前套餐推定。仅用于官价和倍数对比，不计入实际扣费或额度。`
    : `${count} MiniMax calls this month were matched by route to the only current plan for comparison only. Billing and quota are unchanged.`) : ''
  return { readings, headings, rows, inferenceNote }
}

export function costExport(data: Data, locale: string, rate = defaultRate) {
  const { readings, headings, rows, inferenceNote } = costView(data, locale, rate)
  const { amounts } = costFormat(locale, rate)
  return [...readings, [locale.startsWith('zh') ? '其中 API 实付' : 'Of which API billed', amounts(data.bill.actualAmounts)], ['1 USD = ' + rate + ' CNY'], inferenceNote ? [inferenceNote] : [], ...(rows.length ? [headings, ...rows.map(row => row.cells), []] : [])]
}
