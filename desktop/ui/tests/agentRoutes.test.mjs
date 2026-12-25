import assert from 'node:assert/strict'
import test from 'node:test'
import { agentRoutes, relayRoutes, usageBreakdown, usageRoutes } from '../src/pages/Agents/routes.ts'

const agents = ['codex', 'codex_desktop', 'claudecode'].map(key => ({ key }))
const log = { agentType: 'codex', provider: 'openai', timestampSecs: 120, totalTokens: 5, planType: 'subscription', planLabel: 'ChatGPT Pro 200' }
const native = { provider: 'openai', agentType: 'codex', planType: 'subscription', since: 100 }
const quota = { checked: 150, windows: [], plan: log.planLabel }
const usage = { observedAt: 150, localChannels: { quota, channels: [native] } }
const config = { accounts: [], assignments: [] }

test('only the live plan is shown, independently of gateway history or unassigned usage', () => {
  const gateway = { ...log, sources: ['local','magpie'], provider: 'DeepSeek', planType: 'api', planLabel: undefined }
  const logs = [log, gateway, { ...log, subscriptionNumber: null }, { ...log, planLabel: 'ChatGPT Plus' }]
  assert.deepEqual(agentRoutes(agents, { ...usage, logs }), [
    { agent: 'codex', plan: log.planLabel, via: 'direct' },
  ])
  assert.deepEqual(agentRoutes(agents.slice(1), usage), [])
  assert.deepEqual(agentRoutes(agents, { observedAt: 0, logs }), [])
})

test('unknown transport is never labeled direct and stale, signed-out or expired readings are hidden', () => {
  const snapshot = extra => ({ ...usage, localChannels: { channels: [], quota: { ...quota, ...extra } } })
  assert.deepEqual(agentRoutes(agents, snapshot({})), [{ agent: 'codex', plan: log.planLabel, via: '' }])
  assert.deepEqual(agentRoutes(agents, snapshot({ signedOut: true })), [])
  assert.deepEqual(agentRoutes(agents, snapshot({ cached: true })), [])
  assert.deepEqual(agentRoutes(agents, snapshot({ accounts: [{ id:'codex', current:true, expiresAt:145, ...quota }] })), [])
  assert.deepEqual(agentRoutes(agents, { ...snapshot({}), observedAt: 500 }), [])
})

test('Grok Build usage appears on the connection map before a quota reading exists', () => {
  const now = 1_798_160_109
  assert.deepEqual(usageRoutes([{ agentType: 'grokbuild', timestampSecs: now, totalTokens: 120 }], now), [
    { agent: 'grokbuild', plan: '', via: '' },
  ])
  assert.deepEqual(usageRoutes([{ agentType: 'grokbuild', timestampSecs: now - 86400, totalTokens: 120 }], now), [])
})

test('relay accounts appear from billing config even without imported request logs', () => {
  const relay = { accounts: [{
    id: 'relay-1', name: '中转站', mode: 'api', rules: [],
    relay: { platform: 'new-api', unit: 'USD', remaining: null, limit: null, expiresAt: null, unlimited: true, checked: 150, historyId: 'balance:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa:USD' },
  }], assignments: [] }
  assert.deepEqual(relayRoutes(relay, true), [{ agent: '中转站', plan: '中转站', via: 'New API' }])
  assert.deepEqual(relayRoutes({ ...relay, assignments: [{ id: 'a1', accountId: 'relay-1', agentType: 'codex', from: 1 }] }, true),
    [{ agent: 'codex', plan: '中转站', via: 'New API' }])
})

test('the current gateway is identified by configuration, never by a historical source', () => {
  const localChannels = { quota, channels: [{ ...native, provider: 'cc_switch', planType: null }] }
  assert.deepEqual(agentRoutes(agents, { ...usage, localChannels }), [{ agent:'codex', plan:log.planLabel, via:'CC Switch' }])
})

test('the board keeps distinct accounts, unassigned history and gateway calls without double counting', () => {
  const logs = [1,2,null].map(subscriptionNumber => ({ ...log, subscriptionNumber, subscriptionMultiple:true }))
  logs.push({ ...log, planLabel:'ChatGPT Plus', subscriptionNumber:null, sources:['magpie','local'] },
    { ...log, planType:'api', sources:['cc_switch'], routeAccount:'cc_switch:1234567812345678' },
    { ...log, excludedReason:'failed' }, { ...log, timestampSecs: 200 })
  const before = structuredClone(logs)
  const rows = usageBreakdown(logs, config, true, 150).get('codex')
  assert.deepEqual(rows.map(r => r.plan), ['ChatGPT Pro 200（1号）','ChatGPT Pro 200（2号）','ChatGPT Pro 200（未归属）','ChatGPT Plus（未归属）',''])
  assert.equal(rows[3].via, 'Magpie')
  assert.equal(rows[4].via, 'CC Switch')
  assert.equal(rows.reduce((sum,r) => sum + r.tokens,0),25)
  assert.deepEqual(logs,before)
})
