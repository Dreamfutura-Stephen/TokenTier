import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'

const hooks = registerHooks({
  resolve(specifier, context, next) {
    if (specifier === '../lib/tauri') return {
      shortCircuit: true,
      url: 'data:text/javascript,export const isTauri=true;export const invoke=(...args)=>globalThis.sourcesIpc(...args)',
    }
    return next(specifier, context)
  },
})
const { useSources, sourcePreferences, relayKeys, canQueryRelay, selectGateways } = await import('../src/stores/sourceStore.ts')
hooks.deregister()
globalThis.window = new EventTarget()
const off = { local: false, quota: false, magpie: false, cc_switch: false }

test('consent requires an explicit, successful save, and stale reads cannot undo revocation', async () => {
  const calls = []
  let finish
  let changes = 0
  window.addEventListener('tokentier-usage-sources', () => ++changes)
  globalThis.sourcesIpc = async (cmd, args) => {
    calls.push([cmd, args])
    if (cmd === 'get_usage_sources') return new Promise(resolve => { finish = resolve })
    return { onboarded: true, magpie: { enabled: args.preferences.magpie } }
  }
  const { save, reload } = useSources.getState()
  const loading = reload()
  assert.equal(useSources.getState().data, undefined)
  assert.deepEqual(calls, [['get_usage_sources', undefined]])
  await save(off)
  finish({ onboarded: false, magpie: { enabled: true } })
  await loading
  assert.deepEqual(calls[1], ['set_usage_sources', { preferences: off }])
  assert.equal(useSources.getState().data.magpie.enabled, false)
  assert.equal(useSources.getState().data.onboarded, true)
  globalThis.sourcesIpc = async () => { throw Error('write failed') }
  await assert.rejects(save({ ...off, magpie: true }))
  assert.equal(useSources.getState().data.magpie.enabled, false)
  assert.equal(changes, 1)
})

const installed = { detected: true, enabled: false }
const saved = { detected: false, enabled: true }
const scan = {
  onboarded: false, local: installed, quota: installed, magpie: installed, ccSwitch: saved,
  relays: { 'new-api': installed, litellm: installed, openrouter: saved },
}

test('only first-run suggestions use installation evidence and never start collection', () => {
  const first = sourcePreferences(scan, true)
  assert.equal(first.local && first.quota, true)
  assert.equal(first.magpie, true)
  assert.equal(first.cc_switch, false)
  assert.deepEqual(Object.keys(first.relays), relayKeys)
  assert.deepEqual(relayKeys.filter(id => first.relays[id]), ['new-api', 'litellm'])
  assert.deepEqual(sourcePreferences({ ...scan, magpie: saved, ccSwitch: installed }, true).cc_switch, true)
  assert.equal(canQueryRelay(scan, 'new-api'), false)
  assert.equal(canQueryRelay(scan, 'openrouter'), false)
  const skip = sourcePreferences()
  assert.deepEqual(skip, { ...off, relays: Object.fromEntries(relayKeys.map(id => [id, false])) })
})

test('saved choices override detection, including declined sources that are now installed', () => {
  const data = { ...scan, onboarded: true, quota: saved }
  const prefs = sourcePreferences(data, true)
  assert.equal(prefs.local, false)
  assert.equal(prefs.magpie, false)
  assert.equal(prefs.cc_switch, true)
  assert.deepEqual(relayKeys.filter(id => prefs.relays[id]), ['openrouter'])
  assert.equal(canQueryRelay(data, 'new-api'), false)
  assert.equal(canQueryRelay(data, 'openrouter'), true)
  assert.equal(canQueryRelay(data, 'one-hub'), false)
  assert.equal(canQueryRelay({ ...data, quota: installed }, 'openrouter'), false)
})

test('selecting and clearing every gateway preserves core grants, even after skipping', () => {
  const initial = sourcePreferences(scan, true)
  const all = selectGateways(initial, true)
  assert.equal(all.magpie && all.cc_switch, true)
  assert.equal(relayKeys.length, 8)
  assert.ok(relayKeys.every(id => all.relays[id]))
  assert.deepEqual(selectGateways(all, false), { ...sourcePreferences(), local: true, quota: true })
  const afterSkip = selectGateways(sourcePreferences(), true)
  assert.deepEqual(afterSkip, { ...sourcePreferences(), magpie: true, cc_switch: true })
  assert.equal(initial.cc_switch, false)
})
