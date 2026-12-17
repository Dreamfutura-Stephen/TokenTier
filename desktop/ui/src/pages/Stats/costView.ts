import type { costInsights } from './costMetrics'

export type Data = ReturnType<typeof costInsights>
type Amounts = Record<string, number | string>
export function costFormat(locale: string) {
  const money = (currency: string, n: number) => currency + ' ' + (n && Math.abs(n) < 0.000001
    ? n.toPrecision(2) : n.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: Math.abs(n) >= 1 ? 2 : 6 }))
  const amounts = (values: Amounts) => Object.entries(values)
    .map(([currency, amount]) => money(currency, Number(amount))).join(' · ') || '—'
  return { money, amounts }
}

export function costView(data: Data, locale: string) {
  const zh = locale.startsWith('zh')
  const { bill, subscriptions, total, planAmounts, excluded } = data
  const { money, amounts } = costFormat(locale)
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
    const coverage = row.equivalentCount < row.calls ? ' (' + row.equivalentCount + '/' + row.calls + ')' : ''
    const cells = [
      name, row.reference ? (zh ? '仅参考 · 未计入' : 'Not counted') : basis[row.basis],
      row.currency && row.monthly != null ? money(row.currency, row.monthly) : '—',
      row.currency && row.period != null ? money(row.currency, row.period) : '—',
      amounts(row.equivalentAmounts) + coverage,
      row.multiple === null ? '—' : row.multiple > 0 && row.multiple < 0.01 ? '<0.01×' : row.multiple.toFixed(2) + '×',
    ]
    return { ...row, cells }
  })
  return { readings, headings, rows }
}

export function costExport(data: Data, locale: string) {
  const { readings, headings, rows } = costView(data, locale)
  const { amounts } = costFormat(locale)
  return [...readings, [locale.startsWith('zh') ? '其中 API 实付' : 'Of which API billed', amounts(data.bill.actualAmounts)], [], ...(rows.length ? [headings, ...rows.map(row => row.cells), []] : [])]
}
