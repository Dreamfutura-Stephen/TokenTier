import assert from 'node:assert/strict'
import test from 'node:test'
import { agentRoutes } from '../src/pages/Agents/routes.ts'

const agents = ['codex', 'codex_desktop', 'claudecode'].map(key => ({ key }))
const log = { agentType: 'codex', provider: 'openai', timestampSecs: 120, planType: 'subscription', planLabel: 'ChatGPT Pro' }
const native = { provider: 'openai', agentType: 'codex', planType: 'subscription', since: 100 }
const usage = { observedAt: 150, localChannels: { quota: { checked: 150, windows: [], plan: 'ChatGPT Pro' }, channels: [native] } }

test('only supported native config is direct, independent of gateway calls', () => {
  const gateway = { ...log, sources: ['local','magpie'], provider: 'DeepSeek', planType: 'api', planLabel: undefined }
  assert.deepEqual(agentRoutes(agents, { ...usage, logs: [log, gateway, gateway] }), [
    { agent: 'codex', plan: 'ChatGPT Pro', via: 'direct' },
    { agent: 'codex', plan: 'DeepSeek API', via: 'Magpie' },
  ])
})

test('local records alone do not prove direct access, or get attributed to desktop editions', () => {
  assert.deepEqual(agentRoutes(agents, { observedAt: 0, logs: [log, { ...log, agentType: 'cursor' }] }),
    [{ agent: 'codex', plan: 'ChatGPT Pro', via: '' }])
  assert.deepEqual(agentRoutes(agents.slice(1), { ...usage, logs: [log] }), [])
})

test('CC Switch protocol hints and private route identifiers do not identify a plan', () => {
  const row = { ...log, planType: 'api', sources: ['cc_switch'], routeAccount: 'cc_switch:1234567812345678' }
  assert.deepEqual(agentRoutes(agents, { logs: [row], observedAt: 150 }),
    [{ agent: 'codex', plan: '', via: 'CC Switch' }])
})
