import test from 'node:test'
import assert from 'node:assert/strict'
import { costInsights } from '../src/pages/Stats/costMetrics.ts'
import { bundled } from '../src/lib/pricing/bundled.ts'
import { bundledMedia } from '../src/lib/pricing/mediaRates.ts'
import { appendChanges, loadChanges } from '../src/lib/pricing/history.ts'

const now = new Date(2026, 3, 5, 12)
const range = { start: '2026-03-07', end: '2026-04-05' }
const day = d => new Date(2026, 3, d, 10).getTime() / 1000
const config = {
  accounts: [{ name: 'Plan', id: 'sub', mode: 'subscription', currency: 'USD', monthly: '2', rules: [] }],
  assignments: [],
}
const log = {
  agentType: 'codex', model: 'gpt-4o', promptTokens: 600000, completionTokens: 0,
  cacheReadTokens: 400000, totalTokens: 1000000, timestampSecs: day(1), billingAccountId: 'sub',
}
const api = { ...log, billingAccountId: undefined, planType: 'api', billedAmount: '3.6', billedCurrency: 'USD', sessionId: 'AA' }
const compute = (logs, dates = range, cfg = config) => costInsights(logs, dates, cfg, now)

test('compares linked subscription usage in the last calendar month only, keeping previous calls out of the ratio', () => {
  const { subscriptions, savings, forecast, perMillion } = compute([log, { ...log, timestampSecs: day(0) }])
  assert.equal(subscriptions[0].multiple, 1)
  assert.equal(subscriptions[0].equivalentCount, 1)
  assert.equal(subscriptions[0].monthly, 2)
  assert.equal(savings.usd, 1)
  assert.equal(forecast, null)
  assert.equal(perMillion, null)
})

test('incomplete months, unknown rates, different currencies and missing fees cannot yield a multiple', () => {
  const record = { ...log, timestampSecs: day(3) }
  assert.equal(compute([record], { ...range, start: '2026-04-02' }).subscriptions[0].multiple, null)
  assert.equal(compute([log, { ...log, model: 'unpriced' }]).subscriptions[0].multiple, null)
  for (const fields of [{ currency: 'CNY' }, { monthly: '0' }, { monthly: 'not a price' }]) {
    const cfg = { ...config, accounts: [{ ...config.accounts[0], ...fields }] }
    assert.equal(compute([log], range, cfg).subscriptions[0].multiple, null)
  }
})

test('takes current catalog rates for cache read estimates, excluding incomplete and media rows', () => {
  const catalog = { ...bundled, openai: { 'gpt-4o': { input: '3', output: '10', read: '1' } } }
  const { savings } = compute([log, { ...log, totalTokens: 1 }, { ...log, media: { generatedImages: 1 } }],
    range, { ...config, catalog })
  assert.deepEqual(savings, { usd: 0.8, priced: 1, calls: 2 })
  assert.equal(compute([{ ...log, model: 'unknown' }]).savings.usd, null)
})

test('session average and unit cost use actual API spend, only metered text for the latter', () => {
  const other = { ...api, projectId: 'project', billedAmount: '2', media: { generatedImages: 1 } }
  const { perMillion, perSession } = compute([log, api, api, other, { ...api, sessionId: undefined }])
  assert.deepEqual(perMillion, { currency: 'USD', value: 3.6 })
  assert.deepEqual(perSession, { currency: 'USD', value: 4.6 })
  assert.equal(compute([{ ...api, sessionId: undefined }]).perSession, null)
  assert.equal(compute([{ ...api, usageAvailable: false }]).perMillion, null)
  assert.equal(compute([api, { ...api, billedCurrency: 'CNY' }]).perMillion, null)
  assert.equal(compute([api, { ...api, billedAmount: undefined }]).perSession, null)
})

test('month-end projection uses complete days, honors actual spend today and requires enough history', () => {
  const logs = [1, 2, 3, 4].map(d => ({ ...api, timestampSecs: day(d), billedAmount: '1' }))
  assert.deepEqual(compute(logs).forecast, { USD: 30 })
  const today = { ...api, billedAmount: '10', timestampSecs: day(5) }
  assert.deepEqual(compute([...logs, today]).forecast, { USD: 39 })
  assert.equal(compute(logs, { ...range, start: '2026-04-02' }).forecast, null)
  assert.equal(compute([...logs, { ...today, billedAmount: undefined }]).forecast, null)
  assert.equal(compute([api]).forecast, null)
  assert.equal(compute(logs, { ...range, end: '2026-04-04' }).forecast, null)
})

test('price history records local changes only, including tier and media units, excluding formatting differences', () => {
  const previous = bundled.openai['gpt-5.4']
  const fresh = {
    ...bundled,
    openai: { ...bundled.openai, 'gpt-5.4': { ...previous, input: '2.5', long: { ...previous.long, read: '1.2' } } },
    media: { openai: { ...bundledMedia.openai, 'gpt-live-transcribe': { minute: '0.123' } } },
  }
  const changes = appendChanges([], bundled, fresh, now.getTime())
  assert.equal(changes.length, 2)
  assert.equal(changes.find(c => c.item === 'minute').after, '0.123')
  assert.equal(changes.find(c => c.item === 'read').before, previous.long.read)
  assert.equal(appendChanges(changes, fresh, fresh, now.getTime()), changes)
  assert.deepEqual(loadChanges(JSON.stringify(changes)), changes)
  assert.deepEqual(loadChanges('not JSON'), [])
  assert.deepEqual(loadChanges('[null,{},{"foo":"x"}]'), [])
})
