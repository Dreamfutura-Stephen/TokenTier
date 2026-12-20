import test from 'node:test'
import assert from 'node:assert/strict'
import { parsePurchases, purchaseRecord, mergePurchases, purchaseUsage } from '../src/lib/purchases.ts'

const header = 'date,provider,amount,currency,orderId\n'
const raw = { date: '2026-12-10', provider: 'OpenAI', amount: '9.90', currency: 'USD', orderId: 'abc' }
const saved = purchaseRecord(raw)
test('only explicitly linked orders receive local calendar windows, with the end day included', () => {
  assert.equal(purchaseUsage('', '2026-03-08', ''), undefined)
  for (const start of ['', '2026-02-30', '2026-03-10']) {
    assert.throws(() => purchaseUsage('a', start, '2026-03-08'), /interval/)
  }
  const usage = purchaseUsage('a', '2026-03-08', '2026-03-08')
  assert.deepEqual(usage, { accountId: 'a', from: new Date(2026,2,8).getTime()/1000, until: new Date(2026,2,9).getTime()/1000 })
  const linked = purchaseRecord({ ...raw, usage })
  assert.deepEqual(mergePurchases([linked], [saved])[0].usage, usage)
})
test('distinct orders cannot claim overlapping usage on one account', () => {
  const row = (orderId, account, start, end) => purchaseRecord({ ...raw, orderId, usage: purchaseUsage(account, start, end) })
  const first = row('1', 'a', '2026-12-01', '2026-12-10')
  const next = row('2', 'a', '2026-12-11', '')
  const other = row('3', 'b', '2026-12-10', '')
  assert.equal(mergePurchases([first], [next, other]).length, 3)
  assert.throws(() => mergePurchases([first], [row('4', 'a', '2026-12-10', '')]), /overlap/)
  assert.throws(() => mergePurchases([next], [row('4', 'a', '2027-12-01', '')]), /overlap/)
})
test('CSV accepts Chinese and English headings, quoted fields, UTF8 BOM, optional order IDs and decimals', () => {
  const [row] = parsePurchases('\ufeff日期,供应商,金额,币种,订单号\r\n2024-02-29,"A, ""B""",2.890001,cny,0012\r\n')
  assert.equal(row.provider, 'A, "B"')
  assert.equal(row.currency, 'CNY')
  assert.equal(row.orderId, '0012')
  assert.equal(row.amount, '2.890001')
  assert.equal(parsePurchases('date,provider,amount,currency\n2026-01-01,OpenAI,12,USD')[0].orderId, '')
})
test('one invalid row rejects an entire CSV, and malformed lines cannot shift fields', () => {
  for (const line of ['2026-02-29,Qwen,1,CNY,2', '2026-01-01,"Qwen,1,CNY,2', '2026-01-01,Qwen,1,CNY,2,3']) {
    assert.throws(() => parsePurchases(header + '2025-05-06,OpenAI,7,USD,1\n' + line), /3/)
  }
  assert.throws(() => parsePurchases(header))
  assert.throws(() => parsePurchases('unknown,provider,amount,currency\n2026-01-01,OpenAI,1,USD'))
  for (const value of ['-1', '0.00', '0.0000001', '1e4', 'Infinity', '100,000']) {
    assert.throws(() => purchaseRecord({ ...raw, amount: value }))
  }
})
test('merge skips duplicates across imports and within one batch, while preserving distinct orders', () => {
  const again = purchaseRecord({ ...raw, amount: '09.9', provider: ' openai ' })
  const another = purchaseRecord({ ...raw, orderId: 'def' })
  const next = mergePurchases([saved], [again, another, another])
  assert.deepEqual(next, [saved, another])
  assert.throws(() => mergePurchases([saved], [purchaseRecord({ ...raw, amount: '2' })]), /conflict/)
  const anonymous = purchaseRecord({ ...raw, orderId: '' })
  assert.equal(mergePurchases([anonymous], [purchaseRecord({ ...raw, orderId: '', amount: '9.900' })]).length, 1)
})

test('receipt imports map reordered aliases and ignore metadata without retaining it', () => {
  for (const csv of [
    '备注,订单编号,支付日期,实付金额,币种,供应商名称,交易类型,支付状态\n"一,二",abc,2026-12-10,9.90,USD,OpenAI,充值,已支付',
    'Order ID,Paid Date,Amount Paid,Currency Code,Vendor,Transaction Type,Status,Notes\nabc,2026-12-10,9.90,USD,OpenAI,Top-up,Paid,ok',
    'notes,order_id,paid_date,amount_paid,currency_code,vendor\n,abc,2026-12-10,9.90,USD,OpenAI',
  ]) {
    const [row] = parsePurchases(csv)
    assert.deepEqual(row, { ...raw, id: row.id })
    assert.deepEqual(mergePurchases([saved], [row]), [saved])
  }
})

test('receipt imports reject ambiguous amounts, usage exports and non-paid transactions', () => {
  const base = 'date,provider,amount,currency,'
  const row = '2026-12-10,OpenAI,9.90,USD,'
  for (const extra of ['Amount Paid', '币种', 'usage', 'tokens', '扣费金额', 'Debit', 'refund amount']) {
    assert.throws(() => parsePurchases(base + extra + '\n' + row + '1'), /header/)
  }
  for (const [column, value] of [['交易类型','消费'], ['类型','退款'], ['Transaction Type','debit'],
    ['type','usage'], ['status','unpaid'], ['支付状态','处理中'], ['status','']]) {
    assert.throws(() => parsePurchases(base + column + '\n' + row + value), /2/)
  }
})
