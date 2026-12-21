import test from 'node:test'
import assert from 'node:assert/strict'
import {
  quotaSummary, subscriptionReadings, balanceReadings, appendReadings,
  windowEstimate, periodHistory, decodeHistory,
} from '../src/lib/quotaHistory.ts'

const now = Math.floor(new Date(2026, 5, 2, 12).getTime() / 1000)
const reset = now + 7200
const fixture = {
  channels: [{ agentType: 'codex', provider: 'sensitive' }],
  quota: { checked: now, windows: [
    { minutes: 300, remaining: 80, reset, other: 'sensitive' },
    { minutes: 10080, remaining: 0, reset: now + 12000 },
    { minutes: 60, remaining: 40, reset: now - 1 },
  ], installed: [
    { id: 'codex', name: 'Codex' },
    { id: 'workbuddy', name: 'WorkBuddy' },
    { id: 'mmx', name: 'sensitive', windows: [{ minutes: 300, remaining: 70, reset }] },
  ] },
}

test('subscription snapshots contain only numeric window data per built-in source, excluding stale data', () => {
  const readings = subscriptionReadings(fixture, now)
  assert.deepEqual(readings.map(r => r.id), ['codex:300', 'codex:10080', 'mmx:300'])
  assert.equal(JSON.stringify(readings).includes('sensitive'), false)
  assert.deepEqual(quotaSummary(fixture, now), { checked: now, windows: [
    { minutes: 300, remaining: 80, reset },
    { minutes: 10080, remaining: 0, reset: now + 12000 },
    { minutes: 300, remaining: 70, reset },
  ] })
  assert.equal(quotaSummary(fixture, now + 241), null)
  assert.equal(quotaSummary(undefined, now), null)
  assert.deepEqual(subscriptionReadings(fixture, now - 1), [])
})

test('manual API checks separate currencies and key changes without storing private fields', async () => {
  const channel = { id: 12, name: 'sensitive', apiKey: 'sensitive', billingAccountId: 'sensitive' }
  const values = [{ currency: 'CNY', total: '-0.01' }, { currency: 'USD', total: '3' }]
  const readings = await balanceReadings(channel, values, now)
  assert.equal(readings.length, 2)
  assert.notEqual(readings[0].id, readings[1].id)
  for (const edit of [{ apiKey: 'other' }, { billingAccountId: 'other' }, { id: 42 }]) {
    assert.notEqual(readings[0].id, (await balanceReadings({ ...channel, ...edit }, values, now))[0].id)
  }
  const serialized = JSON.stringify(appendReadings({}, readings, now))
  assert.equal(serialized.includes('sensitive'), false)
  assert.deepEqual(decodeHistory(serialized), JSON.parse(serialized))
  assert.equal(JSON.stringify(readings).includes('sensitive'), false)
  assert.deepEqual(await balanceReadings(channel, [{ currency: 'USD', total: '' }, { currency: 'USD', total: 'NaN' }], now), [])
})

test('history accepts a given check once, ignores out-of-order data, and ignores corrupt samples', () => {
  const readings = subscriptionReadings(fixture, now)
  const h = appendReadings({}, readings, now)
  assert.equal(appendReadings(h, readings, now), h)
  assert.equal(appendReadings(h, [{ id: 'codex:300', point: [now - 1, 70, reset] }], now), h)
  assert.deepEqual(decodeHistory(JSON.stringify(h)), h)
  assert.deepEqual(decodeHistory('bad'), {})
  assert.deepEqual(decodeHistory('{"codex:300":[["invalid"]],"private":["sensitive"]}'), {})
  assert.equal(appendReadings(h, [], now + 370 * 86400), h)
})

test('history keeps all old samples beyond one year and 6000 per series', () => {
  const points = Array.from({length: 6001}, (_, i) => [now + i * 60, 95, null, 200])
  const id = 'codex@1:300'
  const original = { [id]: points }
  const h = decodeHistory(JSON.stringify(original))
  assert.equal(h[id]?.length, points.length)
  const future = now + 370 * 86400
  const last = [future, 50, null]
  const updated = appendReadings(h, [{id, point: last}], future)
  assert.deepEqual(updated[id], [...points, last])
  assert.deepEqual(h, original)
})

test('only estimate from a sustained change in one continuous quota cycle', () => {
  const series = [[now - 1800, 30, reset], [now - 900, 25, reset], [now, 20, reset]]
  assert.deepEqual(windowEstimate(series, now), { rate: 20, depletion: now + 3600 })
  assert.deepEqual(windowEstimate(series.map(([at, value, r]) => [at, value + 50, r]), now), { rate: 20, depletion: null })
  assert.equal(windowEstimate(series, now + 241), null)
  assert.equal(windowEstimate(series.slice(1), now), null)
  assert.equal(windowEstimate(series.map(([at, val]) => [at, val, null]), now), null)
  assert.equal(windowEstimate([...series.slice(0, 2), [now, 20, reset + 1000]], now), null)
  assert.equal(windowEstimate([...series.slice(0, 2), [now, 50, reset]], now), null)
  assert.equal(windowEstimate([...series.slice(0, 2), [now, 0, reset]], now), null)
})

test('calendar interval uses local days and counts new zero episodes only once per window', () => {
  const points = [[now - 86400, 0, reset], [now, 0, reset], [now + 60, 80, reset + 30000],
    [now + 120, 0, reset + 30000], [now + 180, 0, reset + 30000], [now + 86400, 0, reset + 90000]]
  const period = periodHistory(points, { start: '2026-06-02', end: '2026-06-02' })
  assert.deepEqual(period.points, points.slice(1, 5))
  assert.equal(period.exhaustions, 1)
})

test('read the early Codex snapshot without attributing its timestamp to other agents', () => {
  const partial = { ...fixture, quota: { ...fixture.quota, checked: 0, codexChecked: now - 10 } }
  assert.deepEqual(subscriptionReadings(partial, now).map(r => [r.id, r.point[0]]),
    [['codex:300', now - 10], ['codex:10080', now - 10]])
  assert.equal(quotaSummary(partial, now).checked, now - 10)
  assert.equal(subscriptionReadings(partial, now + 231).length, 0)
})

test('forecast explains gaps, resets, remaining observation time, exhaustion and idle periods', async () => {
  const { quotaForecast } = await import('../src/lib/quotaHistory.ts')
  const series = [[now - 1800, 30, reset], [now - 900, 25, reset], [now, 20, reset]]
  assert.deepEqual(quotaForecast(series,now), { state:'depletes', rate:20, depletion:now+3600, observedSeconds:1800, samples:3 })
  assert.equal(quotaForecast(series.map(([at,v]) => [at,v,now + 3600]), now).state, 'untilReset')
  assert.equal(quotaForecast(series.map(([at]) => [at,30,reset]),now).state, 'idle')
  assert.equal(quotaForecast([[now,0,reset]],now).state, 'exhausted')
  assert.equal(quotaForecast([[now,10,null]],now).state, 'unknownReset')
  assert.equal(quotaForecast(series,now+241).state, 'stale')
  for (const point of [[now-3000,40,reset],[now-1800,40,reset-1],[now-1800,24,reset],[now-1800,120,reset]]) {
    const f = quotaForecast([point,...series.slice(1)],now)
    assert.equal(f.state,'insufficient')
    assert.equal(f.observedSeconds,900)
  }
})

test('only recognized Codex Pro tiers add a numeric marker to local quota history', () => {
  for (const tier of [100, 200, 500]) {
    const snapshot = { ...fixture, quota: { ...fixture.quota, plan: 'ChatGPT Pro ' + tier } }
    const readings = subscriptionReadings(snapshot, now)
    const history = appendReadings({}, readings, now)
    assert.equal(history['codex:300'][0][3], tier)
    assert.equal(history['mmx:300'][0].length, 3)
    assert.deepEqual(decodeHistory(JSON.stringify(history)), history)
  }
  assert.deepEqual(decodeHistory(JSON.stringify({ 'codex:300': [[now,80,reset,'sensitive']] })), {})
})
