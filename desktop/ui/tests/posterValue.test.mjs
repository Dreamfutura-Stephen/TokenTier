import assert from 'node:assert/strict'
import { test } from 'node:test'
import { prepareReport } from '../src/pages/Stats/aiReport.ts'
import { costInsights } from '../src/pages/Stats/costMetrics.ts'
import { livePosterValue, valueAmount, valueFromEvidence } from '../src/pages/Stats/posterValue.ts'

const config = {
  accounts: [{ name: 'Private plan', id: 'private-id', mode: 'subscription', currency: 'USD', monthly: '20', rules: [] }],
  assignments: [],
}
const now = new Date(2026, 3, 30, 21)
const range = { start: '2026-04-01', end: '2026-04-30' }
const log = {
  agentType: 'codex', model: 'gpt-4o', promptTokens: 600000, completionTokens: 0, cacheReadTokens: 400000,
  totalTokens: 1000000, timestampSecs: +new Date(2026, 3, 9) / 1000, projectId: 'private-project',
}
const api = { ...log, planType: 'api' }
const unpriced = { ...api, model: 'private-model' }
const records = [{ ...log, billingAccountId: 'private-id' }, { ...api, billedCurrency: 'USD', billedAmount: '5' }, api, unpriced]
const compute = (logs, filtered = false) => costInsights(logs, range, config, now, undefined, filtered)
const report = (logs, scope = range) => prepareReport(logs, scope, config, { prices: true }, 'costs', true, now)

test('opt-in comparison uses separate known, billed, estimated and all-call list prices without copying private fields', () => {
  const { evidence: { E5 }, calls, poster } = report(records)
  const live = livePosterValue(compute(records), E5.cnyPerUsd)
  assert.deepEqual(live, {
    total: { USD: 27 }, plans: { USD: 20 }, apiCost: { USD: 7 }, billed: { USD: 5 }, estimated: { USD: 2 },
    equivalent: { USD: 6 }, excluded: 1, listCovered: 3, apiBilledCalls: 1, apiEstimatedCalls: 1,
    filtered: false, cnyPerUsd: E5.cnyPerUsd,
  })
  const frozen = valueFromEvidence(JSON.parse(JSON.stringify(E5)), false, calls)
  assert.deepEqual(frozen, live)
  assert.doesNotMatch(JSON.stringify(frozen), /private|gpt-4o|subscriptions|codex/)
  assert.doesNotMatch(JSON.stringify(poster), /USD|amounts|proratedPlans/)
})

test('filtered API fees never include shared subscriptions or whole-period estimates', () => {
  const { evidence: { E5 }, calls } = report(records, { ...range, projectId: log.projectId })
  assert.deepEqual(E5.proratedPlans, { USD: 20 })
  const value = valueFromEvidence(E5, true, calls)
  assert.deepEqual(value, livePosterValue(compute(records, true), E5.cnyPerUsd))
  assert.equal(value.plans, undefined)
  assert.equal(value.total, undefined)
  assert.equal(value.excluded, 2) // Shared subscription and unpriced API request.
  assert.deepEqual(value.apiCost, { USD: 7 })
  assert.deepEqual(value.equivalent, { USD: 6 })
  assert.equal(valueFromEvidence(E5, false, calls), undefined)
})

test('filtered subscription-only calls remain in the benchmark but not the API fee', () => {
  const { evidence: { E5 }, calls } = report([records[0]], { ...range, projectId: log.projectId })
  const value = valueFromEvidence(E5, true, calls)
  assert.equal(value.excluded, 1)
  assert.equal(value.listCovered, 1)
  assert.deepEqual(value.apiCost, {})
  assert.deepEqual(value.equivalent, { USD: 2 })
})

test('missing fees remain unknown, and explicit zero charges remain known', () => {
  const missing = livePosterValue(compute([unpriced]), 7)
  assert.equal(missing.excluded, 1)
  assert.equal(valueAmount(missing.total), '—')
  assert.equal(valueAmount(missing.equivalent), '—')
  const free = livePosterValue(compute([{ ...api, billedCurrency: 'USD', billedAmount: '0' }]), 7)
  assert.equal(free.excluded, 0)
  assert.equal(valueAmount(free.billed), 'USD 0.00')
  assert.equal(valueAmount(free.total), 'USD 0.00')
  assert.equal(valueAmount(free.estimated), '—')
  assert.equal(valueAmount(free.equivalent), 'USD 2.00')
})

test('the selected conversion rate applies once and distinct currencies remain separate', () => {
  const rows = [['CNY', '14'], ['USD', '3'], ['EUR', '10']].map(([billedCurrency, billedAmount]) =>
    ({ ...api, billedCurrency, billedAmount }))
  const value = livePosterValue(compute(rows), 7)
  assert.deepEqual(value.billed, { USD: 5, EUR: 10 })
  assert.equal(valueAmount(value.total), 'USD 5.00 · EUR 10.00')
  assert.equal(valueAmount({ USD: 1e-8 }), 'USD 1.0e-8')
  assert.equal(valueAmount({ USD: 1.2e-8 }, 'fr'), 'USD 1,2e-8')
  assert.equal(valueAmount({ USD: 1.2e-8 }, 'es'), 'USD 1,2e-8')
  const { evidence: { E5 }, calls } = report(rows)
  assert.deepEqual(valueFromEvidence(E5, false, calls), livePosterValue(compute(rows), E5.cnyPerUsd))
})

test('legacy or malformed evidence cannot inject labels, skew counts or invent amounts', () => {
  const { evidence: { E5 }, calls } = report(records)
  assert.equal(valueFromEvidence(undefined, false, calls), undefined)
  assert.equal(valueFromEvidence({}, false, calls), undefined)
  for (const change of [
    { estimatedCost: null }, { apiCost: [] }, { actualAPI: { 'private-name': '15' } }, { actualAPI: {} },
    { actualAPI: { USD: '' } }, { estimatedAPI: { USD: false } }, { allCallsAtListPrice: { USD: Infinity } },
    { listPriceCoverage: calls + 1 }, { excludedCalls: -1 }, { apiBilledCalls: 2 }, { apiEstimatedCalls: 0.3 },
    { cnyPerUsd: 0 }, { proratedPlans: { USD: -8 } }, { scopeTypes: ['project'] }, { planTreatment: undefined },
  ]) assert.equal(valueFromEvidence({ ...E5, ...change }, false, calls), undefined)
})

test('cost trend is frozen separately from the model prompt and the ordinary snapshot', () => {
  const data = report(records)
  const { posterTrend, evidence: { E5 }, calls } = data
  const live = livePosterValue(compute(records), E5.cnyPerUsd, { logs:records, range, config })
  assert.equal(posterTrend.unit, 'day')
  assert.equal(posterTrend.points.length, 30)
  assert.deepEqual(live.trend, posterTrend)
  assert.doesNotMatch(JSON.stringify([data.evidence, data.poster, data.prompt, data.manual]), /posterTrend|"points"/)
  const saved = JSON.parse(JSON.stringify({ scope:range, posterTrend }))
  assert.deepEqual(valueFromEvidence(E5,false,calls,saved), live)
  assert.equal(prepareReport(records, range, config, { prices:false }, 'summary', true, now).posterTrend, undefined)
})

test('malformed or stale trends fall back to valid totals without mixing fees or ranges', () => {
  const { posterTrend, evidence: { E5 }, calls } = report(records)
  const legacy = valueFromEvidence(E5,false,calls)
  for (const change of [
    { currency:'CNY' }, { unit:'month' }, { points:[] }, { points:null },
    ...[{cost:-1}, {equivalent:Infinity}, {cost:null}, {cost:11}, {date:'2026-04-19'}]
      .map(part => ({points:posterTrend.points.map((p,i) => i === 8 ? {...p,...part} : p)})),
  ]) {
    const saved = {scope:range,posterTrend:{...posterTrend,...change}}
    assert.deepEqual(valueFromEvidence(E5,false,calls,saved), legacy)
  }
  const other = {scope:{start:'2026-05-01',end:'2026-05-30'},posterTrend}
  assert.deepEqual(valueFromEvidence(E5,false,calls,other),legacy)
})
