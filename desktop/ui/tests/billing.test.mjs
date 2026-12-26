import test from 'node:test'
import { billingDisplay } from '../src/lib/billingDisplay.ts'
import assert from 'node:assert/strict'
import { effectiveUnitPrice, isValidRule, resolveBilling, summarizeBilling } from '../src/lib/billing.ts'

const price = { model: 'sample', input: '2', output: '8', read: '0.25', write: '3' }
const rule = {
  from: 1, kind: 'model', currency: 'CNY', unit: 'points', paid: '100', credited: '500',
  packSize: '1000000', prices: [price],
}
const api = { id: 'api', mode: 'api', rules: [rule] }
const subscription = { id: 'sub', mode: 'subscription', monthly: '500', rules: [] }
const config = { accounts: [api, subscription], assignments: [] }
const log = {
  timestampSecs: 10, agentType: 'claude', model: 'sample', eventId: 'e', billingAccountId: 'api',
  promptTokens: 1_000_000, completionTokens: 500_000, cacheReadTokens: 4_000_000, cacheWriteTokens: 100_000,
  totalTokens: 5_600_000,
}
const debit = { ...log, debit: '35', debitUnit: 'points' }
const withRules = (...rules) => ({ accounts: [{ ...api, rules }], assignments: [] })

test('model rates count uncached input, output and both cache classes once', () => {
  const result = summarizeBilling([log], config)
  assert.deepEqual(result, {
    estimatedAmounts: { CNY: '1.46' }, apiCostAmounts: { CNY: '1.46' }, apiCostCount: 1, apiFallbackCount: 0, officialCount: 0, officialAmounts: {},
    amounts: { CNY: '1.46' }, units: { points: '7.3' },
    apiCount: 1, priced: 1, estimated: 1, billed: 0, converted: 0,
    equivalentAmounts: { CNY: '1.46' }, equivalentCount: 1, actualAmounts: {}, actualCount: 0,
  })
  const fallback = { ...price, model: '*', input: '99' }
  assert.deepEqual(summarizeBilling([log], withRules({ ...rule, prices: [fallback, price] })), result)
  assert.equal(summarizeBilling([{ ...log, model: 'other' }], config).priced, 0)
})

test('bill takes precedence over debit, debit takes precedence over token price', () => {
  const direct = { ...rule, paid: '0.2', credited: '1' }
  const result = summarizeBilling([debit], config)
  assert.deepEqual(result, summarizeBilling([debit], withRules(direct)))
  assert.deepEqual(result.amounts, { CNY: '7.00' })
  assert.equal(result.converted, 1)
  const bill = summarizeBilling([{ ...debit, billedAmount: '2.345', billedCurrency: 'USD' }], config)
  assert.deepEqual(bill.amounts, { USD: '2.35' })
  assert.equal(bill.billed, 1)
  assert.equal(bill.priced, 1)
  assert.equal(summarizeBilling([{ ...debit, debitUnit: 'USD' }], config).priced, 0)
})

test('token pack uses fractional units and rounds only after currency aggregation', () => {
  const pack = { ...rule, kind: 'tokens', paid: '1', credited: '1' }
  const total = summarizeBilling([{ ...log, totalTokens: 2_500_000 }], withRules(pack))
  assert.deepEqual(total.amounts, { CNY: '2.50' })
  const many = Array.from({ length: 1000 }, (_, i) => ({ ...log, eventId: String(i), totalTokens: 100 }))
  assert.equal(summarizeBilling(many, withRules(pack)).amounts.CNY, '0.10')
  const repeating = { ...pack, credited: '3' }
  assert.equal(summarizeBilling(many, withRules(repeating)).amounts.CNY, '0.03')
  assert.equal(summarizeBilling([{ ...log, usageAvailable: false }], withRules(pack)).priced, 0)
})

test('missing components never silently become zero except inapplicable Codex writes', () => {
  const partial = { ...log, cacheWriteTokens: null, totalTokens: 5_500_000 }
  assert.equal(summarizeBilling([partial], config).priced, 0)
  assert.equal(summarizeBilling([{ ...partial, agentType: 'codex' }], config).priced, 1)
  assert.equal(summarizeBilling([{ ...log, promptTokens: null }], config).priced, 0)
  assert.equal(summarizeBilling([{ ...log, totalTokens: 5_000_000 }], config).priced, 0)
  assert.equal(summarizeBilling([log], withRules({ ...rule, kind: 'debit' })).priced, 0)
})

test('unknown usage, subscriptions, local and trial sessions remain outside API totals', () => {
  const unknown = { ...log, billingAccountId: undefined, totalTokens: 1_000_000 }
  const rows = [{ ...log, billingAccountId: 'sub', totalTokens: 8_000_000 }, { ...debit, totalTokens: 2_000_000 }, unknown]
  assert.equal(rows.reduce((sum, event) => sum + event.totalTokens, 0), 11_000_000)
  assert.equal(resolveBilling(unknown, config).mode, 'unknown')
  const extra = ['api', 'codingplan', 'trial', 'local'].map(planType => ({ ...unknown, planType }))
  const result = summarizeBilling([...rows, ...extra], config)
  assert.equal(result.apiCount, 2)
  assert.equal(result.priced, 1)
  assert.deepEqual(result.amounts, { CNY: '7.00' })
})

test('manual event overrides trusted account and ranges, conflicts fail closed', () => {
  const assignment = { agentType: 'claude', from: 10, until: 20, accountId: 'sub' }
  const manual = { ...assignment, eventId: 'e', accountId: 'api' }
  const local = { ...log, billingAccountId: undefined }
  const mode = (row, ...assignments) => resolveBilling(row, { ...config, assignments }).mode
  assert.equal(mode(local, assignment), 'subscription')
  assert.equal(mode(local, { ...assignment, provider: 'other' }), 'unknown')
  assert.equal(mode({ ...local, timestampSecs: 20 }, assignment), 'unknown')
  assert.equal(mode(log, assignment), 'api')
  assert.equal(mode({ ...log, billingAccountId: 'sub' }, assignment, manual), 'api')
  assert.equal(mode(local, assignment, { ...assignment, accountId: 'api' }), 'unknown')
  assert.equal(mode(local, manual, { ...manual, accountId: 'sub' }), 'unknown')
})

test('effective prices follow event time, not insertion order, and currencies never mix', () => {
  const expensive = { ...rule, paid: '0.5', credited: '1' }
  const later = { ...expensive, from: 20 }
  const account = { ...api, id: 'other', rules: [expensive] }
  const first = { ...debit, debit: '10' }
  const second = { ...first, billingAccountId: account.id }
  assert.equal(summarizeBilling([first, second], { accounts: [api, account], assignments: [] }).amounts.CNY, '7.00')
  assert.equal(summarizeBilling([first], withRules(later, rule)).amounts.CNY, '2.00')
  assert.equal(summarizeBilling([{ ...first, timestampSecs: 20 }], withRules(later, rule)).amounts.CNY, '5.00')
  assert.equal(summarizeBilling([first], withRules(later)).priced, 0)
  const usd = { ...account, rules: [{ ...expensive, currency: 'USD' }] }
  const mixed = summarizeBilling([first, second], { accounts: [api, usd], assignments: [] })
  assert.deepEqual(mixed.amounts, { CNY: '2.00', USD: '5.00' })
})

test('invalid ratios, empty prices, duplicate models and malformed pack sizes are rejected', () => {
  assert.equal(isValidRule(rule), true)
  for (const value of ['', ' ', '.', '0', '-1', 'Infinity', 'NaN', '1e90']) {
    for (const key of ['paid', 'credited']) assert.equal(isValidRule({ ...rule, [key]: value }), false)
  }
  assert.equal(isValidRule({ ...rule, prices: [{ ...price, input: '' }] }), false)
  assert.equal(isValidRule({ ...rule, prices: [price, price] }), false)
  assert.equal(isValidRule({ ...rule, kind: 'tokens', packSize: '0.2' }), false)
})

test('only exact assignments support manual debits and supplied provider debits win', () => {
  const adjustment = { eventId: 'e', accountId: 'api', debit: '15', debitUnit: 'points', from: 1, agentType: '' }
  const manual = { ...config, assignments: [adjustment] }
  const result = summarizeBilling([log], manual)
  assert.equal(result.amounts.CNY, '3.00')
  assert.equal(result.converted, 1)
  assert.deepEqual(result.units, { points: '15' })
  assert.equal(summarizeBilling([debit], manual).amounts.CNY, '7.00')
  assert.equal(summarizeBilling([{ ...log, eventId: 'f' }], manual).amounts.CNY, '1.46')
  const broad = { ...config, assignments: [{ ...adjustment, eventId: undefined }] }
  assert.equal(summarizeBilling([log], broad).amounts.CNY, '1.46')
  const ambiguous = { ...config, assignments: [adjustment, { ...adjustment, debit: '10' }] }
  assert.equal(resolveBilling(log, ambiguous).mode, 'unknown')
  assert.equal(summarizeBilling([log], ambiguous).priced, 0)
})

test('request log precision preserves small charges without changing totals', () => {
  const tiny = { ...log, billedCurrency: 'USD', billedAmount: '0.0041' }
  assert.equal(summarizeBilling([tiny], config, 4).amounts.USD, '0.0041')
  assert.equal(summarizeBilling([tiny, tiny], config).amounts.USD, '0.01')
})

test('equivalents and known charges aggregate independently with currency and precision preserved', () => {
  const bill = { ...debit, billedAmount: '0.0041', billedCurrency: 'USD' }
  const result = billingDisplay([bill, debit, log], config, 4)
  assert.equal(result.actualText, 'USD 0.0041 · CNY 7.0000')
  assert.equal(result.equivalentText, 'CNY 4.3800')
  assert.equal(billingDisplay([log], config).actualText, '—')
  assert.deepEqual(result.equivalentAmounts, { CNY: '4.3800' })
  assert.deepEqual(result.actualAmounts, { USD: '0.0041', CNY: '7.0000' })
  assert.equal(result.equivalentCount, 3)
  assert.equal(result.actualCount, 2)
  assert.deepEqual(summarizeBilling([log], config).actualAmounts, {})
  assert.deepEqual(summarizeBilling([bill, bill], config).actualAmounts, { USD: '0.01' })
  const zero = summarizeBilling([{ ...bill, billedAmount: '0', usageAvailable: false }], config)
  assert.deepEqual(zero.actualAmounts, { USD: '0.00' })
  assert.equal(zero.equivalentCount, 0)
})

test('reference pricing requires a unique active exact model rate and never allocates a subscription fee', () => {
  const sub = { ...log, billingAccountId: 'sub' }
  const unknown = { ...log, billingAccountId: undefined }
  const result = summarizeBilling([sub, unknown], config)
  assert.deepEqual(result.equivalentAmounts, { CNY: '2.92' })
  assert.equal(result.actualCount, 0)
  assert.equal(result.priced, 0)
  const other = { ...api, id: 'second', rules: [{ ...rule, currency: 'USD' }] }
  assert.equal(summarizeBilling([sub], { ...config, accounts: [...config.accounts, other] }).equivalentCount, 0)
  for (const replacement of [
    { ...rule, kind: 'tokens' },
    { ...rule, prices: [{ ...price, model: '*' }] },
    { ...rule, prices: [{ ...price, model: 'another' }] },
  ]) {
    const updated = { ...api, rules: [rule, { ...replacement, from: 10 }] }
    assert.equal(summarizeBilling([sub], { ...config, accounts: [updated, subscription] }).equivalentCount, 0)
  }
})

test('provider multipliers adjust estimates only, including the custom equivalent, from the effective time', () => {
  const rates = withRules(rule, { ...rule, from: 10, multiplier: '1.25' })
  assert.deepEqual(summarizeBilling([{ ...log, timestampSecs: 9 }], rates).amounts, { CNY: '1.46' })
  const result = summarizeBilling([log], rates)
  assert.deepEqual(result.amounts, { CNY: '1.83' })
  assert.deepEqual(result.equivalentAmounts, result.amounts)
  assert.deepEqual(summarizeBilling([debit], rates).amounts, { CNY: '7.00' })
  assert.deepEqual(summarizeBilling([{ ...debit, billedCurrency: 'USD', billedAmount: '2' }], rates).amounts, { USD: '2.00' })
  for (const multiplier of ['0', '-1', 'NaN', '', '1e4']) assert.equal(isValidRule({ ...rule, multiplier }), false)
})

test('displayed rates apply recharge conversion and multiplier with the same decimal precision as estimates', () => {
  const rate = {...rule, multiplier:'1.25'}
  assert.equal(effectiveUnitPrice('2',rate),'0.5')
  assert.equal(effectiveUnitPrice('40',rate),'10')
  assert.equal(effectiveUnitPrice('0',rate),'0')
  assert.equal(effectiveUnitPrice('0.00000000001',rate),'<0.0000000001')
  assert.equal(effectiveUnitPrice('2',{...rate,credited:'0'}),'—')
})
