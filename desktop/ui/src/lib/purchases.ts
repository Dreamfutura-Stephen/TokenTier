// Paid receipts are kept separate from API usage costs and available credit.
export type Purchase = {
  id: string
  date: string
  provider: string
  amount: string
  currency: string
  orderId: string
  usage?: { accountId: string; from: number; until?: number } // Unix seconds, exclusive end
}

function validDate(date: string) {
  const day = new Date(date)
  return /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === date
}

export function purchaseUsage(accountId: string, start: string, end: string): Purchase['usage'] {
  if (!accountId) return
  if (!validDate(start) || (end && (!validDate(end) || end < start))) throw new Error('interval')
  const from = new Date(start + 'T00:00:00').getTime() / 1000
  if (!end) return { accountId, from }
  const last = new Date(end + 'T00:00:00')
  // Advancing one local day also handles daylight-saving transitions.
  const until = new Date(last.getFullYear(), last.getMonth(), last.getDate() + 1).getTime() / 1000
  return { accountId, from, until }
}

export function purchaseRecord(input: Omit<Purchase, 'id'>, id?: string): Purchase {
  const date = input.date.trim()
  const provider = input.provider.trim()
  const currency = input.currency.trim().toUpperCase()
  const amount = input.amount.trim()
  const orderId = input.orderId.trim()
  if (!validDate(date)
    || !provider || provider.length > 80 || orderId.length > 120 || !/^[A-Z]{3}$/.test(currency)
    || !/^\d{1,12}(?:\.\d{1,6})?$/.test(amount) || Number(amount) <= 0) throw new Error('invalid')
  const key = id ?? Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-')
  return { id: key, date, provider, amount, currency, orderId, ...(input.usage && { usage: input.usage }) }
}

export function mergePurchases(existing: Purchase[], incoming: Purchase[]) {
  const result: Purchase[] = []
  const seen = new Map<string, string>()
  for (const row of [...existing, ...incoming]) {
    const [whole, fraction = ''] = row.amount.split('.')
    const value = [row.date, row.currency, BigInt(whole + fraction.padEnd(6, '0')).toString()]
    const key = JSON.stringify([row.provider.toLowerCase(), row.orderId || value])
    const fingerprint = JSON.stringify(value)
    const prior = seen.get(key)
    if (prior && prior !== fingerprint) throw new Error('conflict')
    if (prior) continue
    const link = row.usage
    if (link && result.some(({ usage }) => usage?.accountId === link.accountId
      && usage.from < (link.until ?? Infinity) && link.from < (usage.until ?? Infinity))) throw new Error('overlap')
    result.push(row)
    seen.set(key, fingerprint)
  }
  return result
}

// A single line per receipt. Quoted commas and doubled quotes are allowed.
function fields(line: string) {
  const cell = /(?:\s*"((?:[^"]|"")*)"\s*|([^",]*))(?=,|$)/y
  const values: string[] = []
  let start = 0
  while (true) {
    cell.lastIndex = start
    const match = cell.exec(line)
    if (!match || values.length >= 64) throw new Error('format')
    values.push((match[1]?.replaceAll('""', '"') ?? match[2]).trim())
    if (cell.lastIndex === line.length) return values
    start = cell.lastIndex + 1
  }
}

const aliases = {
  date: ['日期', '购买日期', '支付日期', '充值日期', '交易日期', 'date', 'paiddate', 'purchasedate', 'paymentdate', 'transactiondate'],
  provider: ['供应商', '供应商名称', '服务商', 'provider', 'vendor', 'supplier'],
  amount: ['金额', '实付金额', '支付金额', 'amount', 'paidamount', 'amountpaid', 'paymentamount'],
  currency: ['币种', '货币', '货币代码', 'currency', 'currencycode'],
  order: ['订单号', '订单编号', '交易号', 'orderid', 'ordernumber', 'transactionid'],
  type: ['类型', '交易类型', '订单类型', '业务类型', 'type', 'transactiontype', 'ordertype'],
  status: ['状态', '支付状态', '交易状态', '订单状态', 'status', 'paymentstatus', 'transactionstatus', 'orderstatus'],
}
const normalize = (s: string) => s.toLowerCase().replace(/[\s_-]/g, '')
// Only discard known metadata. A new monetary or transaction column may change the meaning of a row.
const metadata = new Set(['备注', '说明', '产品', '产品名称', '账号', '支付方式', '渠道', 'note', 'notes', 'memo', 'description',
  'product', 'productname', 'account', 'paymentmethod', 'channel'])
const purchases = new Set(['充值', '购买', '预付费', '余额充值', 'purchase', 'recharge', 'topup', 'prepayment'])
const paid = new Set(['已支付', '支付成功', '交易成功', '充值成功', '已完成', '成功', 'paid', 'completed', 'succeeded', 'success'])

export function parsePurchases(csv: string): Purchase[] {
  const [first, ...lines] = csv.trim().split(/\r\n?|\n/)
  const header = fields(first).map(normalize)
  const columns = new Map<string, number>()
  header.forEach((name, index) => {
    if (metadata.has(name)) return
    const key = Object.entries(aliases).find(([, names]) => names.includes(name))?.[0]
    if (!key || columns.has(key)) throw new Error('header')
    columns.set(key, index)
  })
  if (['date', 'provider', 'amount', 'currency'].some(key => !columns.has(key))) throw new Error('header')
  const rows: Purchase[] = []
  lines.forEach((line, index) => {
    if (!line.trim()) return
    try {
      const cells = fields(line)
      if (cells.length !== header.length) throw new Error('format')
      const get = (key: keyof typeof aliases) => cells[columns.get(key) ?? -1] ?? ''
      if (columns.has('type') && !purchases.has(normalize(get('type')))) throw new Error('type')
      if (columns.has('status') && !paid.has(normalize(get('status')))) throw new Error('status')
      rows.push(purchaseRecord({
        date: get('date'), provider: get('provider'), amount: get('amount'), currency: get('currency'), orderId: get('order'),
      }))
    } catch {
      throw new Error(String(index + 2))
    }
  })
  if (!rows.length) throw new Error('empty')
  return rows
}
