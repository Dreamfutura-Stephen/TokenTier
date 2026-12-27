import assert from 'node:assert/strict'
import test from 'node:test'
import { costInsights } from '../src/pages/Stats/costMetrics.ts'
import { posterTrend, trendCalendar } from '../src/pages/Stats/posterTrend.ts'
import { livePosterValue } from '../src/pages/Stats/posterValue.ts'

const config = {
  accounts: [{ name: 'Private plan', id: 'private-id', mode: 'subscription', currency: 'USD', monthly: '30', rules: [] }],
  assignments: [],
}
const at = (date, fields = {}) => ({
  agentType: 'codex', model: 'gpt-4o', planType: 'api', promptTokens: 600000, completionTokens: 0,
  cacheReadTokens: 400000, totalTokens: 1000000, timestampSecs: +new Date(date) / 1000, ...fields,
})
const session = { billingAccountId: 'private-id', planType: 'subscription' }
const days = { start: '2026-04-01', end: '2026-04-05' }
function compute(logs, range = days, filtered = false, cfg = config) {
  const data = costInsights(logs, range, cfg, new Date(range.end + 'T23:59:59'), undefined, filtered)
  const trend = posterTrend(logs, range, cfg, data, 7)
  if (trend) {
    const value = livePosterValue(data, 7)
    const amounts = { cost: filtered ? value.apiCost : value.total, equivalent: value.equivalent }
    for (const [key, amount] of Object.entries(amounts)) {
      const values = trend.points.map(p => p[key]).filter(n => n != null)
      if (!values.length) assert.deepEqual(amount, {})
      else assert.ok(Math.abs(values.reduce((a, b) => a + b, 0) - amount[trend.currency]) < 1e-10, key)
    }
    assert.doesNotMatch(JSON.stringify(trend), /private-id|codex|gpt-4o|planType/)
  }
  return trend
}

test('daily costs combine converted actuals, API estimates and fixed charges without assigning shared plans to filters', () => {
  const logs = [
    at('2026-04-03T10:00:00', session),
    at('2026-04-01T00:00:00', { billedCurrency: 'CNY', billedAmount: '14' }),
    at('2026-04-01T23:59:59'),
    at('2026-04-04T13:12:14', { model: 'unpriced' }),
    at('2026-04-05T10:00:00', { model: 'unpriced', billedCurrency: 'USD', billedAmount: '0' }),
  ]
  const trend = compute(logs)
  assert.equal(trend.unit, 'day')
  assert.equal(trend.currency, 'USD')
  assert.deepEqual(trend.points.map(p => p.cost), [5, 1, 1, 1, 1])
  assert.deepEqual(trend.points.map(p => p.equivalent), [4, null, 2, null, null])
  const filtered = compute(logs, days, true)
  assert.deepEqual(filtered.points.map(p => p.cost), [4, null, null, null, 0])
  assert.deepEqual(filtered.points.map(p => p.equivalent), [4, null, 2, null, null])
})

test('hourly buckets use local times, preserve a full prorated day across DST and keep empty hours distinct from zero', () => {
  for (const date of ['2026-03-08', '2026-11-01']) {
    const range = { start: date, end: date }
    const logs = [at(date + 'T23:59:59', session), at(date + 'T03:15:00')]
    const trend = compute(logs, range)
    assert.equal(trend.unit, 'hour')
    assert.equal(trend.points.length, 24)
    assert.deepEqual(trend.points[23].date, date + 'T23')
    assert.equal(trend.points[23].equivalent, 2)
    assert.equal(trend.points[3].equivalent, 2)
    assert.equal(trend.points[4].equivalent, null)
    const api = compute(logs, range, true)
    assert.equal(api.points[3].cost, 2)
    assert.equal(api.points[23].cost, null)
  }
})

test('monthly view keeps missing months empty and prorates the selected days at both edges', () => {
  const range = { start: '2026-01-20', end: '2026-04-05' }
  const trend = compute([
    at('2026-01-31T10:00:00', session),
    at('2026-03-10T10:00:00', { billedAmount: '5', billedCurrency: 'USD' }),
    at('2026-04-02T10:00:00', session),
  ], range)
  assert.equal(trend.unit, 'month')
  assert.deepEqual(trend.points.map(p => p.date), ['2026-01', '2026-02', '2026-03', '2026-04'])
  assert.deepEqual(trend.points.map(p => p.equivalent), [2, null, 2, 2])
  assert.deepEqual(trend.points.map(p => p.cost), [30 / 31 * 12, null, 5, 5])
})

test('a tier switch changes the daily fee at the original billing boundary even for days without calls', () => {
  const plan = { planType: 'subscription' }
  const logs = [at('2026-04-16T12:00:00', { ...plan, planLabel: 'ChatGPT Pro 200' }),
    at('2026-04-14T12:00:00', { ...plan, planLabel: 'ChatGPT Plus' })]
  const trend = compute(logs, { start: '2026-04-01', end: '2026-04-30' })
  assert.equal(trend.points[14].cost, 20 / 30)
  assert.equal(trend.points[15].cost, 200 / 30)
  assert.equal(trend.points[16].cost, 200 / 30)
})

test('do not invent a common currency, a price for unpriced calls, or a calendar for invalid ranges', () => {
  const row = at('2026-04-02T10:00:00', { billedAmount: '3', billedCurrency: 'EUR' })
  assert.equal(compute([row]), undefined)
  assert.equal(compute([{ ...row, model: 'unpriced' }]).currency, 'EUR')
  assert.equal(compute([at('2026-04-02T10:00:00', { model: 'unpriced' })]), undefined)
  assert.equal(trendCalendar({ start: '2026-02-30', end: '2026-03-20' }), undefined)
  assert.equal(trendCalendar({ start: '2026-04-06', end: '2026-04-05' }), undefined)
  assert.equal(trendCalendar({ start: '1900-04-06', end: '2026-04-05' }), undefined)
  assert.equal(trendCalendar({ start: '2026-03-01', end: '2026-05-01' }).unit, 'day')
  assert.equal(trendCalendar({ start: '2026-03-01', end: '2026-05-02' }).unit, 'month')
})
