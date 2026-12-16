import assert from 'node:assert/strict'
import test from 'node:test'
import { mergeStrategyWithChannels, updateRoute } from '../src/pages/Agents/agentRoutes.ts'

const channels = [
  { id: 1, name: 'One', status: 'ACTIVE', models: ['a', 'b'], agentTypes: ['codex'], weight: 3 },
  { id: 2, name: 'Two', status: 'ACTIVE', models: ['a'], agentTypes: [], weight: 0 },
  { id: 3, name: 'Three', status: 'ACTIVE', models: [] },
  { id: 4, name: 'Four', status: 'INACTIVE', models: ['c'] },
  { id: 5, name: 'Five', status: 'ERROR', models: ['d'] },
  { id: 6, name: 'Six', status: 'ACTIVE', models: ['e'], agentTypes: ['cursor'] },
]

function order(entries) {
  assert.deepEqual(entries.map(e => e.priority), entries.map((_, i) => i + 1))
  return entries.map(e => [e.channelId, e.model])
}

test('an unassigned provider cannot create a route or revive an old mapping', () => {
  const saved = mergeStrategyWithChannels(undefined, channels, 'codex')
  const unassigned = [{ ...channels[0], agentTypes: [], explicitAgentSelection: true }]
  assert.deepEqual(mergeStrategyWithChannels(saved, unassigned, 'codex').entries, [])
  assert.deepEqual(mergeStrategyWithChannels(undefined, unassigned, 'codex').entries, [])
})

test('default entries respect agent permissions, active channels and model configuration', () => {
  const adapter = { defaultToolModel: 'safe', connectionMode: 'proxy', supportsModelConfig: true }
  const strategy = mergeStrategyWithChannels(undefined, channels, 'codex', adapter)
  assert.equal(strategy.agentType, 'codex')
  assert.equal(strategy.mode, 'sequential')
  assert.deepEqual(order(strategy.entries), [[1, 'a'], [1, 'b'], [2, 'a'], [3, '*']])
  assert.deepEqual(strategy.entries.map(e => e.weight), [3, 3, 1, 1])
  assert.ok(strategy.entries.every(e => e.enabled && e.toolModel === 'safe' && e.upstreamModel === e.model))
  const direct = { ...adapter, connectionMode: 'direct' }
  assert.equal(mergeStrategyWithChannels(undefined, channels, 'codex', direct).entries[0].toolModel, 'a')
  assert.equal(mergeStrategyWithChannels(undefined, channels, 'codex', { ...direct, supportsModelConfig: false }).entries[0].toolModel, 'safe')
})

test('saved mappings, priorities, disabled routes and weights survive a reload', () => {
  const { entries } = mergeStrategyWithChannels(undefined, channels, 'codex')
  const config = { mode: 'fallback', updatedAt: 'saved', entries: [
    { ...entries[0], priority: 2 },
    { ...entries[1], priority: 1, toolModel: 'alias', upstreamModel: 'target', enabled: false, weight: 7 },
    ...entries.slice(2),
  ] }
  const strategy = mergeStrategyWithChannels(config, channels, 'codex')
  assert.equal(strategy.mode, 'fallback')
  assert.equal(strategy.updatedAt, 'saved')
  assert.deepEqual(order(strategy.entries), [[1, 'b'], [1, 'a'], [2, 'a'], [3, '*']])
  assert.deepEqual(strategy.entries[0], config.entries[1])
})

test('duplicate and gapped priorities retain saved order before adding new models', () => {
  const { entries } = mergeStrategyWithChannels(undefined, channels, 'codex')
  const saved = Object.freeze([
    { ...entries[2], priority: 2 },
    { ...entries[0], priority: 2 },
    { ...entries[3], priority: 7 },
    { ...entries[1], channelId: 4, priority: 1 },
  ].map(Object.freeze))
  const result = mergeStrategyWithChannels({ entries: saved }, channels, 'codex')
  assert.deepEqual(order(result.entries), [[2, 'a'], [1, 'a'], [3, '*'], [1, 'b']])
  assert.deepEqual(mergeStrategyWithChannels(result, channels, 'codex'), result)
})

test('moving up or down shifts only intervening routes and never mutates the original', () => {
  const original = Object.freeze(mergeStrategyWithChannels(undefined, channels, 'codex').entries.map(Object.freeze))
  const moved = updateRoute(original, { ...original[2] }, { priority: 1 })
  assert.deepEqual(order(moved), [[2, 'a'], [1, 'a'], [1, 'b'], [3, '*']])
  assert.deepEqual(order(updateRoute(moved, moved[0], { priority: 4 })), [[1, 'a'], [1, 'b'], [3, '*'], [2, 'a']])
  assert.deepEqual(order(original), [[1, 'a'], [1, 'b'], [2, 'a'], [3, '*']])
})

test('editing one route leaves its neighbors and identically named models intact', () => {
  const { entries } = mergeStrategyWithChannels(undefined, channels, 'codex')
  const patch = { enabled: false, toolModel: 'alias', upstreamModel: 'target' }
  const updated = updateRoute(entries, entries[2], patch)
  assert.deepEqual(order(updated), order(entries))
  assert.deepEqual(updated[2], { ...entries[2], ...patch })
  assert.deepEqual(updated[0], entries[0])
  assert.equal(entries[2].enabled, true)
  assert.deepEqual(updateRoute(entries, { ...entries[1], model: 'deleted' }, patch), entries)
})
