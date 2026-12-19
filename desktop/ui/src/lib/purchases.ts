// Paid receipts are kept separate from API usage costs and available credit.
export type Purchase = {
  id: string
  date: string
  provider: string
  amount: string
  currency: string
  orderId: string
}

export function purchaseRecord(input: Omit<Purchase, 'id'>, id?: string): Purchase {
  const date = input.date.trim()
  const provider = input.provider.trim()
  const currency = input.currency.trim().toUpperCase()
  const amount = input.amount.trim()
  const orderId = input.orderId.trim()
  const day = new Date(date)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(day.getTime()) || day.toISOString().slice(0, 10) !== date
    || !provider || provider.length > 80 || orderId.length > 120 || !/^[A-Z]{3}$/.test(currency)
    || !/^\d{1,12}(?:\.\d{1,6})?$/.test(amount) || Number(amount) <= 0) throw new Error('invalid')
  const key = id ?? Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-')
  return { id: key, date, provider, amount, currency, orderId }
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
    result.push(row)
    seen.set(key, fingerprint)
  }
  return result
}

// A single line per receipt. Quoted commas and doubled quotes are allowed.
function fields(line: string) {
  const cell = /(?:^|,)(?:\s*"((?:[^"]|"")*)"\s*|([^",]*))(?=,|$)/y
  const values: string[] = []
  let start = 0
  while (true) {
    cell.lastIndex = start
    const match = cell.exec(line)
    if (!match || values.length >= 5) throw new Error('format')
    values.push((match[1]?.replaceAll('""', '"') ?? match[2]).trim())
    if (cell.lastIndex === line.length) return values
    start = cell.lastIndex
  }
}

export function parsePurchases(csv: string): Purchase[] {
  const [first, ...lines] = csv.trim().split(/\r\n?|\n/)
  const header = fields(first)
  if (header.some(name => name.includes(','))) throw new Error('header')
  const columns = header.join(',').toLowerCase()
  const withOrder = columns === 'date,provider,amount,currency,orderid' || columns === '日期,供应商,金额,币种,订单号'
  if (!withOrder && columns !== 'date,provider,amount,currency' && columns !== '日期,供应商,金额,币种') throw new Error('header')
  const rows: Purchase[] = []
  lines.forEach((line, index) => {
    if (!line.trim()) return
    try {
      const cells = fields(line)
      if (cells.length !== (withOrder ? 5 : 4)) throw new Error('format')
      const [date, provider, amount, currency, orderId = ''] = cells
      rows.push(purchaseRecord({ date, provider, amount, currency, orderId }))
    } catch {
      throw new Error(String(index + 2))
    }
  })
  if (!rows.length) throw new Error('empty')
  return rows
}
