import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createPosterData, validPoster } from '../src/pages/Stats/posterData.ts'

const range = { start: '2026-04-01', end: '2026-04-30', projectId: 'secret-project' }
const now = new Date('2026-04-30T14:00:00Z')
const call = (agentType, totalTokens, time = '2026-04-11T00:01') => ({
  timestampSecs: +new Date(time) / 1000, agentType, totalTokens,
  agentName: 'secret-alias', projectName: '/Users/secret', model: 'secret-model',
  routeAccount: 'secret@example.com', provider: 'https://secret.test', sessionId: 'secret-session',
})

test('no snapshot without positive, metered tokens', () => {
  const missing = { ...call('claude', 200), usageAvailable: false }
  for (const rows of [[], [missing], [missing, call('codex', 0)]]) {
    assert.equal(createPosterData(rows, range, now, false), null)
  }
})

test('snapshots freeze reported totals, local days and cache reads as a share of input', () => {
  const rows = [
    { ...call('claude', 100, '2026-04-10T23:59'), promptTokens: 10, completionTokens: 20,
      cacheReadTokens: 60, cacheWriteTokens: 10, cacheWriteLongTokens: 3 },
    call('claudecode', 50),
    { ...call('codex', 900, '2026-04-12T11:00'), usageAvailable: false },
  ]
  const data = createPosterData(rows, range, now, true)
  rows[0].totalTokens = 5
  const stats = { total: 150, fresh: 10, output: 20, cache: 60, write: 10, share: 75, days: 2, calls: 2 }
  assert.deepEqual(data, {
    ...stats, start: range.start, end: range.end, capturedAt: now.toISOString(), filtered: true,
    dailyTokens: [...Array(9).fill(0), 100, 50, null, ...Array(18).fill(0)],
    excluded: 1, agents: [{ ...stats, name: 'Claude Code', other: false }],
    habits: { hours: Array.from({length: 24}, (_, h) => +[0, 11, 23].includes(h)), streak: 3, minutes: 3 },
  })
})

test('daily usage includes both local boundaries and distinguishes unmetered from idle days', () => {
  const period = { start: '2026-03-07', end: '2026-03-11' }
  const missing = time => ({ ...call('codex', 999, time), usageAvailable: false })
  const logs = [
    call('codex', 20, '2026-03-07T23:59'), missing('2026-03-08T00:00'),
    call('claude', 5, '2026-03-08T00:01'), call('codex', 7, '2026-03-08T23:59'),
    missing('2026-03-09T12:00'), call('codex', 0, '2026-03-11T00:00'), missing('2026-03-11T18:00'),
  ]
  const data = createPosterData(logs, period, now, false, false)
  assert.deepEqual(data.dailyTokens, [20, 12, null, 0, 0])
  assert.equal(data.total, 32)
  assert.equal(validPoster(data), true)
  const day = { start: period.start, end: period.start }
  assert.deepEqual(createPosterData([logs[0]], day, now, false).dailyTokens, [20])
})

test('daily usage is optional for older posters and checked against dates and metered totals', () => {
  const logs = [call('codex', 10)]
  const data = createPosterData(logs, { start: '2026-04-10', end: '2026-04-11' }, now, false)
  const { dailyTokens, ...older } = data
  assert.deepEqual(dailyTokens, [0, 10])
  assert.equal(validPoster(older), true)
  for (const values of [null, 'secret', [10], [0, 11], [-1, 11], [0.5, 9.5], ['0', 10]]) {
    assert.equal(validPoster({ ...data, dailyTokens: values }), false)
  }
  for (const start of ['invalid', '2026-02-30', '2026-04-12', '0001-01-01']) {
    const poster = createPosterData(logs, { start, end: data.end }, now, false)
    assert.equal(poster?.dailyTokens, undefined)
  }
})

test('imported product IDs use public labels, unknown readings stay distinct from zero', () => {
  const data = createPosterData([
    call('agy', 4), call('antigravity', 3), call('gemini', 10),
    { ...call('codex', 50), promptTokens: 50, cacheReadTokens: 0 },
  ], range, now, false)
  assert.deepEqual(data.agents.map(r => [r.name, r.total, r.cache, r.share, r.other]), [
    ['Codex', 50, 0, 0, false], ['Gemini CLI', 10, null, null, false], ['Antigravity', 7, null, null, false],
  ])
})

test('custom app IDs and unrelated scope fields never appear in the shareable data', () => {
  const data = createPosterData([
    call('https://secret.test', 10), call('__proto__', 9), call('', 4),
  ], range, now, true)
  assert.deepEqual(data.agents.map(r => r.name), ['Agent 1', 'Agent 2', 'Agent 3'])
  assert.doesNotMatch(JSON.stringify(data), /secret|__proto__|projectId|sessionId|routeAccount|agentType/)
})

test('remaining agents share one row with recomputed active days and weighted cache ratio', () => {
  const data = createPosterData([
    { ...call('dsh', 80), promptTokens: 20, cacheReadTokens: 60 },
    call('codex', 200), call('claude', 150),
    { ...call('opencode', 20), promptTokens: 20, cacheReadTokens: 0 },
  ], range, now, false)
  assert.equal(data.total, 450)
  assert.deepEqual(data.agents.map(r => r.name), ['Codex', 'Claude Code', 'Other'])
  assert.deepEqual(data.agents[2], {
    name: 'Other', other: true, total: 100, fresh: 40, output: null,
    write: null, cache: 60, share: 60, days: 1, calls: 2,
  })
})

test('historic snapshots reject damaged metrics, substituted labels and mismatched tool totals', () => {
  const data = createPosterData([call('claude', 100)], range, now, true)
  assert.equal(validPoster(JSON.parse(JSON.stringify(data))), true)
  const [row] = data.agents
  for (const bad of [undefined, {}, { ...data, total: 101 }, { ...data, cache: 'hidden' },
    { ...data, agents: [null] }, { ...data, agents: [{ ...row, name: 'secret-device' }] },
    { ...data, start: 'secret-date' }, { ...data, capturedAt: 'yesterday' }]) {
    assert.equal(validPoster(bad), false)
  }
})

test('privacy controls cover the rendered channel labels, caption and opt-in signature together', async () => {
  const { posterContent, percentage } = await import('../src/pages/Stats/posterContent.ts')
  const { posterCopy } = await import('../src/pages/Stats/posterCopy.ts')
  const data = createPosterData([call('codex', 1234567), call('claude', 1)], range, now, true)
  const hidden = posterContent(data, posterCopy('zh'), '  月亮\n\u202E ', true)
  assert.equal(hidden.name, '月亮')
  assert.match(hidden.caption, /^月亮 · 2026-04-01 — 2026-04-30/)
  assert.match(hidden.caption, /1,234,568/)
  assert.match(hidden.caption, /已筛选/)
  assert.doesNotMatch(JSON.stringify(hidden), /Codex|Claude|secret|缓存读取/)
  assert.deepEqual(hidden.agents.map(row => row.name), ['Agent 1', 'Agent 2'])
  assert.equal(percentage(hidden.agents[0].percent), '>99.9%')
  assert.equal(percentage(hidden.agents[1].percent), '<0.1%')
  assert.equal(percentage(0), '0%')
  assert.equal(percentage(null), '—')
  assert.match(posterContent(data, posterCopy('en'), '', false).caption, /Codex/)
})

test('AI report snapshots honor cutoffs and group selection without changing outbound material', async () => {
  const { prepareReport } = await import('../src/pages/Stats/aiReport.ts')
  const logs = [call('codex', 150, '2026-04-30T11:00'), call('claude', 40, '2026-04-30T14:00')]
  const generate = groups => prepareReport(logs, range, {accounts:[],assignments:[]},
    {groups, projects:false, sessions:false, quota:false, prices:false}, 'summary', true, new Date('2026-04-30T12:00'))
  const report = generate(true)
  assert.equal(report.poster.total, 150)
  assert.equal(report.poster.total, report.tokens)
  assert.equal(report.poster.capturedAt, report.asOf)
  assert.equal(report.poster.filtered, true)
  assert.deepEqual(report.poster.agents.map(row=>row.name), ['Codex'])
  assert.deepEqual(report.poster.dailyTokens, [...Array(29).fill(0), 150])
  assert.doesNotMatch(report.manual + report.prompt, /poster|dailyTokens|capturedAt|secret/)
  const totals = generate(false)
  assert.deepEqual(totals.poster.agents, [])
  assert.equal(totals.poster.total, report.tokens)
  assert.equal(totals.poster.habits.hours[11], 1)
  assert.equal(totals.poster.habits.hours[14], 0)
  assert.ok(!('sessions' in totals.poster) && !('costs' in totals.poster))
  assert.doesNotMatch(JSON.stringify(totals.poster), /Codex|Claude|secret/)
})

const config = { accounts: [], assignments: [] }
const options = { sessions: true, costs: { config } }
const api = {
  ...call('codex', 1000, '2026-04-10T10:01'), planType: 'api', model: 'gpt-4o',
  promptTokens: 1000, completionTokens: 0, provider: 'openai',
}
const rows = [
  { ...api, billedAmount: '123.456', billedCurrency: 'USD' }, api,
  { ...api, model: 'secret-model', sessionId: 'secret-2', timestampSecs: +new Date('2026-04-11T10:01') / 1000 },
  { ...api, sources: ['magpie'], usageAvailable: false, model: 'secret-model', timestampSecs: +new Date('2026-04-12T11:01') / 1000 },
]

test('live and AI posters agree on recorded calls, session coverage and pricing without exposing amounts', async () => {
  const { prepareReport } = await import('../src/pages/Stats/aiReport.ts')
  const fields = { groups: false, projects: false, sessions: true, quota: false, prices: true }
  const { poster, evidence, prompt, manual } = prepareReport(rows, range, config, fields, 'sessions', true, now)
  const live = createPosterData(rows, range, now, true, false, options)
  assert.deepEqual(poster, live)
  assert.equal(poster.calls, 3)
  assert.equal(poster.excluded, 1)
  assert.deepEqual(poster.habits, {
    hours: Array.from({length: 24}, (_, h) => h === 10 ? 3 : h === 11 ? 1 : 0), streak: 3, minutes: 3,
  })
  assert.deepEqual(poster.sessions, {
    sessions: 2, linkedCalls: 3, median: 1.5, p95: 2, distribution: [1,1,0,0,0,0],
  })
  assert.deepEqual(poster.costs, { apiCalls: 4, billed: 1, estimated: 1, unpriced: 2, listCovered: 2 })
  assert.doesNotMatch(JSON.stringify(poster), /secret|codex|gpt-4o|USD|123\.456|sessionId|account/i)
  assert.doesNotMatch(prompt + manual, /poster|capturedAt|listCovered|secret/)
  evidence.E2.callsByLocalHour.fill(0)
  evidence.E3.distribution.fill(0)
  assert.deepEqual(poster, live)
  assert.equal(validPoster(JSON.parse(JSON.stringify(poster))), true)
})

test('unlinked or unpriced calls produce explicit zero coverage only when selected', () => {
  const unlinked = [{ ...api, model: 'unknown', sessionId: undefined }]
  const data = createPosterData(unlinked, range, now, false, true, options)
  assert.deepEqual(data.sessions, { sessions: 0, linkedCalls: 0, median: null, p95: null, distribution: [0,0,0,0,0,0] })
  assert.deepEqual(data.costs, { apiCalls: 1, billed: 0, estimated: 0, unpriced: 1, listCovered: 0 })
  assert.equal(validPoster(data), true)
  const sessionsOnly = createPosterData(unlinked, range, now, false, false, {sessions:true})
  const costsOnly = createPosterData(unlinked, range, now, false, false, {costs:{config}})
  assert.ok(sessionsOnly.sessions && !('costs' in sessionsOnly))
  assert.ok(costsOnly.costs && !('sessions' in costsOnly))
})

test('saved posters support old snapshots but reject invalid histogram, quantile and cost fields', () => {
  const data = createPosterData(rows, range, now, true, false, options)
  const { habits, sessions, costs, ...legacy } = data
  assert.equal(validPoster(legacy), true)
  for (const edit of [
    { habits: null }, { habits: { ...habits, hours: [4] } }, { habits: { ...habits, minutes: 'secret' } },
    { habits: { ...habits, hours: Array(24).fill(0) } }, { habits: { ...habits, streak: -1 } },
    { sessions: null }, { sessions: { ...sessions, distribution: [2,1,0,0,0,0] } },
    { sessions: { ...sessions, median: '1.5' } }, { sessions: { ...sessions, p95: Infinity } },
    { sessions: { ...sessions, linkedCalls: 5 } }, { costs: null }, { costs: { ...costs, apiCalls: 2 } },
    { costs: { ...costs, listCovered: 'secret' } }, { costs: { ...costs, unpriced: -1 } },
  ]) assert.equal(validPoster({ ...data, ...edit }), false)
})
