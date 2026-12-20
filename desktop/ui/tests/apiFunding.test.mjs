import assert from 'node:assert/strict'
import test from 'node:test'
import { receiptGroups, paidTotals, officialApi, withBalance } from '../src/lib/apiFunding.ts'

test('official lookup never treats proxy URLs as the official service', () => {
  assert.equal(officialApi('https://api.moonshot.ai/v1/')?.platform, 'moonshot-intl')
  assert.equal(officialApi('https://api.moonshot.cn')?.platform, 'moonshot')
  assert.equal(officialApi('https://api.deepseek.com/v1')?.platform, 'deepseek')
  for (const suffix of ['.example', '@example.org', '/?secret', '/proxy']) {
    assert.equal(officialApi('https://api.deepseek.com' + suffix), undefined)
  }
})
test('receipts count once per account with explicit attribution first, exact per currency', () => {
  const rows = [
    {provider:'A', currency:'USD',amount:'0.1'},
    {provider:'B', usage:{accountId:'one'}, currency:'USD',amount:'0.2'},
    {provider:'a', currency:'CNY',amount:'100.000001'},
    {provider:'B', currency:'USD',amount:'55'},
  ]
  const groups = receiptGroups(rows, [{id:'one',name:'A'}])
  assert.deepEqual(paidTotals(groups.get('a')), ['USD 0.30', 'CNY 100.000001'])
  assert.deepEqual(groups.get('b'), [rows[3]])
})

test('quick lookup keeps DeepSeek beta and Kimi regional endpoints distinct', () => {
  assert.equal(officialApi('https://api.deepseek.com/beta/')?.platform, 'deepseek')
  assert.equal(officialApi('https://api.moonshot.cn/beta'), undefined)
  assert.equal(officialApi('https://api.moonshot.ai/anthropic')?.platform, 'moonshot-intl')
})

const account = { id: 'api-10-1', mode: 'api', name: 'One', rules: [{ from: 1 }], channelId: 0,
  apiUrl: 'https://one.example', apiQuotaFrom: 5, apiQuota: { unit: 'USD', remaining: 5 } }
const config = { accounts: [account], assignments: [{ accountId: account.id }], purchases: [{ id: 'receipt' }] }
const target = { name: 'One', accountId: account.id }
const quota = { unit: 'CNY', remaining: 0, limit: 50 }

test('recalibration keeps existing rates, assignments and receipts, beginning after the snapshot', () => {
  const updated = withBalance(config, target, quota, 10)
  assert.deepEqual(updated, { ...config, accounts: [{ ...account, apiQuota: quota, apiQuotaFrom: 11 }] })
  assert.equal(account.apiQuotaFrom, 5)
  assert.equal(account.apiQuota.remaining, 5)
})

test('quick add creates a unique API account without copying extraneous credentials', () => {
  const draft = { name: ' Two ', url: 'https://two.example/', channelId: 2, key: 'do not store' }
  const result = withBalance(config, draft, quota, 10)
  const added = result.accounts[1]
  assert.notEqual(added.id, account.id)
  assert.deepEqual(added, { id: added.id, name: 'Two', mode: 'api', rules: [], apiQuota: quota,
    apiQuotaFrom: 11, apiUrl: 'https://two.example', channelId: 2 })
  assert.deepEqual(result, withBalance(config, draft, quota, 10))
  assert.equal(config.accounts.length, 1)
})

test('balance changes reject invalid amounts, duplicate names and conflicting targets', () => {
  for (const draft of [{ name: '' }, { name: 'Two', url: 'https://two.example?secret' }]) {
    assert.throws(() => withBalance(config, draft, quota, 10), /invalid/)
  }
  assert.throws(() => withBalance(config, target, { ...quota, remaining: 51 }, 10), /invalid/)
  assert.throws(() => withBalance(config, { name: ' one ' }, quota, 10), /duplicate/)
  for (const draft of [{ ...target, channelId: 2 }, { name: 'Two', channelId: 0 },
    { ...target, accountId: 'missing' }, { ...target, url: 'https://two.example' }]) {
    assert.throws(() => withBalance(config, draft, quota, 10), /conflict/)
  }
  assert.throws(() => withBalance(config, target, quota, 2), /conflict/)
  for (const change of [{ mode: 'subscription' }, { relay: {} }]) {
    assert.throws(() => withBalance({ ...config, accounts: [{ ...account, ...change }] }, target, quota, 10), /conflict/)
  }
})
