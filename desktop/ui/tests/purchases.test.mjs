import test from 'node:test'
import assert from 'node:assert/strict'
import { parsePurchases, purchaseRecord, mergePurchases } from '../src/lib/purchases.ts'

const header = 'date,provider,amount,currency,orderId\n'
const raw = { date: '2026-12-10', provider: 'OpenAI', amount: '9.90', currency: 'USD', orderId: 'abc' }
const saved = purchaseRecord(raw)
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
