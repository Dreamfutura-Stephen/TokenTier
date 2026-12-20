import assert from 'node:assert/strict'
import test from 'node:test'
import { usageSeries } from '../src/lib/usageSeries.ts'
import { tokenBreakdown, usageAgent } from '../src/lib/usageMetrics.ts'
import { modelColorOrder, modelStack, rankingData } from '../src/pages/Workbench/rankingData.ts'
import { usageBranches } from '../src/pages/Stats/usageDetailsData.ts'

const config = {
  accounts: [
    { id: 'api', name: 'Team', mode: 'api', apiUrl: 'https://api.openai.com/v1', rules: [] },
    { id: 'relay', name: 'Studio', mode: 'api', relay: { platform: 'new-api' }, rules: [] },
  ], assignments: [],
  purchases: [{ id: 'a', orderId: 'A101', usage: { accountId: 'api', from: 10, until: 20 } },
    { id: 'b', orderId: 'A102', usage: { accountId: 'api', from: 20 } }],
}
const row = { agentName: 'Codex', provider: 'OpenAI', model: 'gpt-5', timestampSecs: 15, totalTokens: 25 }
const direct = { ...row, billingAccountId: 'api' }
const subscription = { ...row, planType: 'subscription', planLabel: 'ChatGPT Pro' }

test('bar, tooltip, project tree and drill-down partition one metered total by model and plan', () => {
  const logs = [
    subscription, direct, { ...row, billingAccountId: 'relay', sources: ['local', 'magpie', 'cc_switch'] },
    { ...direct, model: 'gpt-5-mini', totalTokens: 75 },
    { ...direct, agentName: 'OpenCode', totalTokens: 50 },
    { ...direct, usageAvailable: false, totalTokens: 999 },
  ]
  const index = usageSeries(logs, config, kind => kind)
  const order = modelColorOrder(logs, index.modelKey)
  const ranked = rankingData(logs, 'model', 'tokens', config, index)
  const stack = modelStack(ranked, order, '')
  assert.equal(stack.rows.length, 4)
  assert.equal(new Set(stack.rows.map(r => r.index)).size, 4)
  assert.equal(stack.total, 200)
  assert.equal(stack.total, tokenBreakdown(logs).total)
  assert.equal(stack.rows.reduce((n,r) => n + r.calls, 0), logs.length)
  assert.equal(stack.rows.reduce((n,r) => n + r.share, 0), 1)
  const part = stack.rows.find(r => r.id === index.modelKey(direct))
  assert.equal(part.calls, 3)
  assert.equal(part.value, 75)
  assert.equal(index.label(part.id), 'gpt-5 · official · Team · #A101')
  assert.equal(index.label(index.modelKey(logs[2])), 'gpt-5 · relay · Studio')
  assert.deepEqual(index.models.get(part.id), { model: row.model, plan: index.planKey(direct) })
  const tree = usageBranches(logs, 'model', index)
  assert.deepEqual(tree.map(r => r.name).sort(), ranked.rows.map(r => r.label).sort())
  assert.equal(new Set(logs.map(usageAgent)).size, 2)
  assert.equal(direct.model, 'gpt-5')
})

test('orders are exclusive at renewal and a filter selects the same calls across languages', () => {
  const logs = [direct, { ...direct, timestampSecs: 20 }, { ...direct, timestampSecs: 22, agentName: 'OpenCode' }]
  const first = usageSeries(logs, config, kind => kind)
  const second = usageSeries(logs.slice().reverse(), config, () => '官方 API')
  assert.equal(first.plans.size, 2)
  const plan = first.planKey(logs[1])
  assert.equal(second.plans.get(plan), '官方 API · Team · #A102')
  assert.deepEqual(logs.filter(r => second.planKey(r) === plan && usageAgent(r) === 'Codex'), [logs[1]])
})

test('same-name accounts are distinguishable without showing route hashes or collector names as agents', () => {
  const rows = ['magpie', 'cc_switch'].map((name,i) => ({
    ...row, routeAccount: name + ':0123456789abcdef', agentName: name, totalTokens: 5 + i,
  }))
  const index = usageSeries(rows, config, kind => kind)
  assert.equal(new Set(index.plans.values()).size, 2)
  for (const log of rows) {
    assert.doesNotMatch(index.label(index.modelKey(log)), /0123456789abcdef|magpie|cc_switch/)
    assert.equal(usageAgent(log), '—')
  }
})
