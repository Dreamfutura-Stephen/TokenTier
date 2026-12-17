import test from 'node:test'
import assert from 'node:assert/strict'
import { apiQuotaTarget, apiQuotaDraft, parseApiQuota } from '../src/components/ApiQuotaValue.ts'

test('quota shortcuts only accept a complete channel or local identifier', () => {
  assert.equal(apiQuotaTarget('api-quota/channel/14'), 'channel/14')
  assert.equal(apiQuotaTarget('api-quota/local/codex_cli-1/OpenAI.eu-2_3'), 'local/codex_cli-1/OpenAI.eu-2_3')
  for (const invalid of ['settings', 'channel/14', 'api-quota/channel/-1', 'api-quota/channel/3?key=a',
    'api-quota/local/agent/', 'api-quota/local/Agent/provider', 'api-quota/local/a/b/c', null, {}]) {
    assert.equal(apiQuotaTarget(invalid), undefined)
  }
})

test('quota drafts retain zero values and never reinterpret unsupported units as currency', () => {
  assert.deepEqual(apiQuotaDraft({ unit: 'credits', remaining: 0, limit: 100 }),
    { unit: 'credits', remaining: '0', limit: '100' })
  assert.deepEqual(apiQuotaDraft({ unit: 'percent', remaining: 80 }), apiQuotaDraft())
  assert.deepEqual(apiQuotaDraft({ unit: 'CNY', remaining: 2.5 }), { unit: 'CNY', remaining: '2.5', limit: '' })
})

test('monetary snapshots support up to six decimal places, counts use integers, total is optional', () => {
  for (const unit of ['CNY', 'USD']) {
    assert.deepEqual(parseApiQuota({ unit, remaining: '0.000001', limit: ' 1.2 ' }), { unit, remaining: 0.000001, limit: 1.2 })
    assert.deepEqual(parseApiQuota({ unit, remaining: '999999999999.990', limit: '1000000000000.00' }),
      { unit, remaining: 999999999999.99, limit: 1e12 })
    assert.equal(parseApiQuota({ unit, remaining: '1.0000001', limit: '' }), 'remaining')
    assert.equal(parseApiQuota({ unit, remaining: '1000000000000.000001', limit: '' }), 'remaining')
  }
  for (const unit of ['tokens', 'credits', 'requests']) {
    assert.deepEqual(parseApiQuota({ unit, remaining: ' 0 ', limit: ' ' }), { unit, remaining: 0 })
    assert.deepEqual(parseApiQuota({ unit, remaining: '1000000000000', limit: '' }), { unit, remaining: 1e12 })
    assert.equal(parseApiQuota({ unit, remaining: '1.5', limit: '' }), 'remaining')
    assert.equal(parseApiQuota({ unit, remaining: '1', limit: '1.5' }), 'limit')
  }
})

test('invalid snapshots cannot be sent to native storage', () => {
  assert.equal(parseApiQuota({ unit: 'EUR', remaining: '1', limit: '2' }), 'unit')
  for (const remaining of ['', ' ', '-1', '1e3', '0x10', 'Infinity', 'NaN', '1000000000001']) {
    assert.equal(parseApiQuota({ unit: 'USD', remaining, limit: '' }), 'remaining')
  }
  for (const limit of ['0', '0.9', '1e3', '1000000000001']) {
    assert.equal(parseApiQuota({ unit: 'USD', remaining: '1', limit }), 'limit')
  }
  assert.equal(parseApiQuota({ unit: 'USD', remaining: '0', limit: '0' }), 'limit')
  assert.deepEqual(parseApiQuota({ unit: 'USD', remaining: '1', limit: '1' }), { unit: 'USD', remaining: 1, limit: 1 })
})
