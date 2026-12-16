import test from 'node:test'
import assert from 'node:assert/strict'
import { channelsForAgent, grantAgentAccess } from '../src/pages/Agents/agentProviders.ts'

const codex = { agentType: 'codex_desktop', protocols: ['openai-compatible'] }
const claude = { agentType: 'claudecode_desktop', protocols: ['anthropic'] }
const mixed = { agentType: 'claudecode', protocols: ['anthropic', 'openai-compatible-via-proxy'] }
const channel = (id, fields = {}) => ({
  id, name: 'Service ' + id, vendorType: 'OpenAI', models: ['model-a'], status: 'ACTIVE',
  baseUrl: 'https://example.test/v1', apiKey: 'example', agentTypes: ['cursor'], ...fields,
})
const ids = rows => rows.map(c => c.id)

test('only the selected agent gets access to a new provider', () => {
  const list = [channel(1, { agentTypes: [], explicitAgentSelection: true })]
  const workbuddy = { agentType: 'workbuddy', protocols: ['openai-compatible'], writeMode: 'manual' }
  for (const adapter of [codex, workbuddy]) {
    const key = adapter.agentType
    const before = channelsForAgent(list, key, adapter)
    assert.deepEqual(before.linked, [])
    assert.deepEqual(ids(before.available), [1])
    const updated = grantAgentAccess(list, key, [1])
    assert.deepEqual(updated[0].agentTypes, [key])
    assert.deepEqual(ids(channelsForAgent(updated, key, adapter).linked), [1])
    assert.deepEqual(list[0].agentTypes, [])
  }
  assert.deepEqual(channelsForAgent(list, claude.agentType, claude), { linked: [], available: [] })
})

test('only offer existing channels with a matching protocol and keep global access intact', () => {
  const channels = [
    channel(1), channel(2, { vendorType: 'Anthropic' }), channel(3, { baseUrl: 'https://example.test/anthropic/v1' }),
    channel(4, { vendorType: 'Google', baseUrl: 'https://example.test/v1beta/openai/' }),
    channel(5, { vendorType: 'Google' }), channel(6, { agentTypes: [] }),
    channel(7, { agentTypes: ['codex_desktop'] }), channel(8, { vendorType: 'Local', baseUrl: 'https://example.test/anthropic' }),
  ]
  const options = adapter => ids(channelsForAgent(channels, adapter.agentType, adapter).available)
  assert.deepEqual(options(codex), [1, 4])
  assert.deepEqual(options(claude), [2, 3])
  assert.deepEqual(options(mixed), [1, 2, 3, 4, 7])
  assert.deepEqual(ids(channelsForAgent(channels, codex.agentType, codex).linked), [6, 7])
  assert.deepEqual(channelsForAgent(channels, 'workbuddy', undefined).available, [])
  assert.deepEqual(channelsForAgent(channels, 'codex', claude).available, [])
})

test('hide placeholders, stopped, incomplete and ambiguous channels', () => {
  const channels = [
    channel(1, { agentTypes: [], apiKey: '', baseUrl: '' }), channel(2, { apiKey: '  ' }),
    channel(3, { baseUrl: 'file:///invalid' }), channel(4, { models: [''] }),
    channel(5, { models: [] }), channel(6, { status: 'INACTIVE' }), channel(7, { status: 'ERROR' }),
    channel(8, { planType: 'local' }), channel(9), channel(9, { name: 'Other' }),
    channel(10, { name: ' Service 11 ' }), channel(11), channel(12, { name: '  ' }),
  ]
  assert.deepEqual(channelsForAgent(channels, codex.agentType, codex), { linked: [], available: [] })
})

test('appending several permissions does not change credentials or other agents, and is idempotent', () => {
  const before = [channel(1), channel(2, { agentTypes: [] }), channel(3), channel(4)]
  const result = grantAgentAccess(before, 'codex', [1, 2, 3])
  assert.deepEqual(result[0], { ...before[0], agentTypes: ['cursor', 'codex'] })
  assert.equal(result[1], before[1])
  assert.deepEqual(result[2].agentTypes, ['cursor', 'codex'])
  assert.equal(result[3], before[3])
  assert.deepEqual(before[0].agentTypes, ['cursor'])
  assert.deepEqual(grantAgentAccess(result, 'codex', [1, 2]), result)
})

test('manual clients require explicit access and keep existing clients on legacy channels', () => {
  const adapter = { agentType: 'workbuddy', protocols: ['openai-compatible'], writeMode: 'manual' }
  const inherited = channel(1, { agentTypes: [] })
  const linked = channel(2, { agentTypes: ['workbuddy'] })
  const channels = [inherited, linked,
    { ...linked, id: 3, name: 'Claude', vendorType: 'Anthropic' },
    channel(4, { apiKey: 'tokentier-local' }),
    channel(5, { baseUrl: 'http://127.0.0.1:18080/v1/workbuddy' }),
    channel(6, { models: ['gpt-image-2', 'gpt-5.3-codex'] }),
    channel(7, { agentTypes: ['workbuddy'], models: ['deepseek-flash', 'gpt-image-2'] }),
  ]
  const result = channelsForAgent(channels, 'workbuddy', adapter)
  assert.deepEqual(ids(result.linked), [2, 7])
  assert.deepEqual(result.linked[1].models, ['deepseek-flash'])
  assert.deepEqual(ids(result.available), [1])
  const [after] = grantAgentAccess(channels, 'workbuddy', [1])
  assert.deepEqual(after.agentTypes, ['claudecode', 'claudecode_desktop', 'codex', 'codex_desktop', 'vscode', 'opencode',
    'openclaw', 'cursor', 'windsurf', 'hermes_agent', 'hermes_desktop', 'workbuddy'])
  assert.deepEqual(inherited.agentTypes, [])
  assert.deepEqual(channelsForAgent(channels, 'workbuddy', undefined), { linked: [], available: [] })
})
