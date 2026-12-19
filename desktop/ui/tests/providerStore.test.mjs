import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { beforeEach, test } from 'node:test'

// Stub only IPC, exercising the production Zustand store and its persistence order.
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === '../lib/tauri') {
      return { shortCircuit: true, url: 'data:text/javascript,export const isTauri=true; export const invoke=(...args)=>globalThis.providerIpc(...args)' }
    }
    return nextResolve(specifier, context)
  },
})
const { useGatewayStore: store } = await import('../src/stores/gatewayStore.ts')
hooks.deregister()

const channel = {
  id: 1, name: 'DeepSeek', planType: 'api', billingAccountId: 'personal',
  apiKey: 'test-only', models: ['deepseek-chat'], quotaUnit: 'balance', balance: 5, currency: 'CNY',
}
const calls = []
beforeEach(() => {
  calls.length = 0
  store.setState(store.getInitialState())
  globalThis.providerIpc = async (command, args) => {
    calls.push([command, args])
    return true
  }
})

test('provider changes only persist channel data and retain account, quota and model metadata', async () => {
  const updated = { ...channel, models: ['deepseek-reasoner'] }
  const { addOrUpdateChannel, deleteChannel } = store.getState()
  await addOrUpdateChannel(channel)
  await addOrUpdateChannel(updated)
  assert.deepEqual(store.getState().channels, [updated])
  await deleteChannel(channel.id)
  assert.deepEqual(store.getState().channels, [])
  assert.deepEqual(calls, [[channel], [updated], []].map(channels => ['save_channels', { channels }]))
})

test('failed writes do not hide or replace saved providers', async () => {
  store.setState({ channels: [channel] })
  globalThis.providerIpc = async () => false
  await assert.rejects(store.getState().addOrUpdateChannel({ ...channel, name: 'Changed' }))
  globalThis.providerIpc = async () => { throw new Error('cannot save') }
  await assert.rejects(store.getState().deleteChannel(channel.id))
  assert.deepEqual(store.getState().channels, [channel])
})

test('custom provider metadata is visible only after a successful local write', async () => {
  const custom = { id: 'custom_1', name: 'Studio', type: 'OpenAI', models: [{ name: 'sample' }] }
  await store.getState().addCustomProvider(custom)
  assert.deepEqual(calls, [['save_custom_providers', { providers: [custom] }]])
  globalThis.providerIpc = async () => { throw new Error('cannot save') }
  await assert.rejects(store.getState().addCustomProvider({ ...custom, id: 'custom_2' }))
  assert.deepEqual(store.getState().customProviders, [custom])
})
