import test from 'node:test'
import assert from 'node:assert/strict'
import { hasTranscript, localUsageAgents, logsForRange, modelCalls, monthlyUsage, selectUsage, tokenBreakdown } from '../src/lib/usageMetrics.ts'

function record(time, totalTokens) {
  return { timestampSecs: new Date(time).getTime() / 1000, totalTokens }
}

test('device midnight partitions day, week and month without duplicate events', () => {
  const logs = [
    record('2026-11-30T23:59:59', 1),
    record('2026-12-01T00:00:00', 2),
    record('2026-12-13T23:59:59', 4),
    record('2026-12-14T00:00:00', 8),
    record('2026-12-14T23:59:59', 16),
    record('2027-01-01T00:00:00', 32),
  ]
  const total = (start, end) => logsForRange(logs, new Date(2026, 11, start), new Date(2026, 11, end))
    .reduce((sum, log) => sum + log.totalTokens, 0)
  assert.equal(total(14, 14), 24)
  assert.equal(total(14, 20), 24)
  assert.equal(total(1, 31), 30)
  assert.equal(total(1, 13) + total(14, 31), total(1, 31))
})

test('uses calendar days even when clocks change', () => {
  const logs = [
    record('2026-03-08T00:00:00', 1),
    record('2026-03-08T23:59:59', 2),
    record('2026-03-09T00:00:00', 3),
  ]
  const day = new Date(2026, 2, 8)
  assert.deepEqual(logsForRange(logs, day, day), logs.slice(0, 2))
})

test('source filters preserve merged calls and only local observations have transcripts', () => {
  const codex = { agentType: 'codex', totalTokens: 100, sources: ['local','magpie','cc_switch'] }
  const claude = { agentType: 'claude', model: 'deepseek-flash', totalTokens: 50 }
  const dsh = { agentType: 'dsh', model: 'deepseek-flash', provider: 'deepseek', totalTokens: 60 }
  const local = [codex, claude, dsh]
  const proxy = { ...dsh, sources: ['cc_switch'] }
  assert.equal(localUsageAgents.dsh, 'DeepSeek Harness')
  assert.deepEqual(selectUsage('local', local), local)
  assert.deepEqual(selectUsage('codex', local), [codex])
  assert.deepEqual(selectUsage('claude', local), [claude])
  assert.deepEqual(selectUsage('dsh', local), [dsh])
  assert.deepEqual(selectUsage('cc_switch', [...local, proxy]), [codex, proxy])
  assert.deepEqual(selectUsage('magpie', [...local, proxy]), [codex])
  assert.equal(hasTranscript(proxy), false)
  assert.equal(hasTranscript(codex), true)
  assert.equal(hasTranscript(claude), true)
})

test('cache reads and writes are already part of input and total', () => {
  const log = { promptTokens: 2, cacheReadTokens: 3, cacheWriteTokens: 4, completionTokens: 5, totalTokens: 14 }
  assert.deepEqual(tokenBreakdown([log]), { input: 9, output: 5, total: 14, cache: 3, fresh: 2, write: 4, share: 3 / 9 * 100 })
  assert.deepEqual(tokenBreakdown([{ totalTokens: 42 }]), { input: null, output: null, total: 42, cache: null, fresh: null, write: null, share: null })
})

test('model shares count calls independently of token volume and missing usage', () => {
  assert.deepEqual(modelCalls([]), [])
  assert.deepEqual(modelCalls([
    { model: 'big', totalTokens: 10000 },
    { model: 'small', totalTokens: 2 },
    { model: 'small', totalTokens: 1 },
    { model: '', totalTokens: 0, usageAvailable: false },
  ]), [
    { model: 'small', calls: 2, tokens: 3, share: .5 },
    { model: 'big', calls: 1, tokens: 10000, share: .25 },
    { model: '—', calls: 1, tokens: null, share: .25 },
  ])
})

test('monthly usage clips partial months, keeps empty months and crosses years', () => {
  const months = monthlyUsage([
    record('2025-12-29T23:59:59', 8),
    { ...record('2025-12-31T23:59:59', 7), promptTokens: 2, cacheReadTokens: 4, completionTokens: 1 },
    record('2026-02-01T00:00:00', 3),
    record('2026-02-02T23:59:59', 5),
    record('2026-02-03T00:00:00', 9),
  ], new Date(2025, 11, 30), new Date(2026, 1, 2))
  assert.deepEqual(months.map(m => [m.date.getMonth(), m.total, m.logs.length]), [[11,7,1],[0,0,0],[1,8,2]])
  assert.equal(months[0].fresh, 2)
  assert.equal(months[0].cache, 4)
  assert.equal(months[0].output, 1)
  assert.equal(months[1].write, null)
})

test('Grok Build sessions can be counted without making transcripts available', async () => {
  const { sessionGroups } = await import('../src/pages/Logs/groups.ts')
  const local = { agentType: 'grokbuild', sessionId: 'grokbuild:a', totalTokens: 74 }
  const merged = { ...local, sources: ['local', 'cc_switch'], totalTokens: 11 }
  assert.equal(localUsageAgents.grokbuild, 'Grok Build')
  assert.equal(hasTranscript(local), false)
  assert.equal(hasTranscript(merged), false)
  const rows = selectUsage('grokbuild', [local, merged, { agentType: 'cursor', totalTokens: 55 }])
  assert.equal(sessionGroups(rows).length, 1)
  assert.equal(tokenBreakdown(rows).total, 85)
})
