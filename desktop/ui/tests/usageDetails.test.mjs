import assert from 'node:assert/strict'
import test from 'node:test'
import { usageBranches, sessionRanking, requestDistribution } from '../src/pages/Stats/usageDetailsData.ts'

const call = (overrides = {}) => ({
  projectId: 'app/111111', projectName: 'app', agentType: 'codex', agentName: 'Codex',
  model: 'model-a', sessionId: 's', totalTokens: 10, timestampSecs: 5, ...overrides,
})

test('group by project ID before agent and model, including calls without a session', () => {
  const logs = [
    call(), call({ model: 'model-b', sessionId: null, totalTokens: 30 }),
    call({ agentName: 'Claude Code', agentType: 'claude' }),
    call({ projectId: 'else/222222', totalTokens: 8 }),
    call({ projectId: null, projectName: null, usageAvailable: false }),
    call({ projectId: 'zero', projectName: '0', totalTokens: 0 }),
  ]
  const projects = usageBranches(logs, 'projectId')
  assert.deepEqual(projects.map(p => [p.id, p.tokens]), [
    ['app/111111', 50], ['else/222222', 8], ['zero', 0], ['', null],
  ])
  assert.notEqual(projects[0].name, projects[1].name)
  const agents = usageBranches(projects[0].items, 'agent')
  assert.deepEqual(agents.map(a => [a.id,a.tokens]), [['Codex',40], ['Claude Code',10]])
  assert.deepEqual(usageBranches(agents[0].items, 'model').map(m => m.id), ['model-b','model-a'])
})

test('missing labels use the same keys as log filters and partial data stays identifiable', () => {
  const logs = [call({ agentName: '', model: '' }), call({ agentName: '', model: '', usageAvailable: false })]
  const [agent] = usageBranches(logs, 'agent')
  assert.equal(agent.id, 'codex')
  assert.equal(agent.tokens, 10)
  assert.equal(agent.measured, 1)
  assert.equal(usageBranches(agent.items, 'model')[0].id, '—')
})

test('sessions keep the real calls newest first and ignore unlinked calls, including across projects', () => {
  const logs = [
    call(), call({ sessionId: null, totalTokens: 999 }), call({ timestampSecs: 7, model: 'model-b' }),
    call({ projectId: 'other', totalTokens: 7 }), call({ sessionId: 'unmetered', usageAvailable: false }),
  ]
  const sessions = sessionRanking(logs)
  assert.deepEqual(sessions.map(s => s.tokens), [20, 7, null])
  assert.deepEqual(sessions[0].items, [logs[2], logs[0]])
  assert.equal(logs[0].timestampSecs, 5)
})

test('request size buckets are non-overlapping, include zero, and never include unknown token counts', () => {
  const calls = [0, 999, 1e3, 9999, 1e4, 1e5, 1e6].map(totalTokens => call({ totalTokens }))
  const dist = requestDistribution([...calls, call({ usageAvailable: false })])
  assert.equal(dist.measured, 7)
  assert.deepEqual(dist.counts, [2, 2, 1, 1, 1])
  assert.equal(requestDistribution([call({ usageAvailable: false })]).measured, 0)
})
