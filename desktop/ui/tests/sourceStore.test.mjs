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
const { useSources } = await import('../src/stores/sourceStore.ts')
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
