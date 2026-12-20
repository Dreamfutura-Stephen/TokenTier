import test from 'node:test'
import assert from 'node:assert/strict'

test('startup, About and the toolbar share checks, releases and installation progress', async (t) => {
  let saved = JSON.stringify({ version: 2, state: { theme: 'light' } })
  let checks = 0, stopped = 0, progress, opened
  const installs = []
  const release = { version: '1.4.0', installable: true }
  const checksToReturn = ['network', null, release, 'network', { ...release, installable: false }]
  const installResults = ['verify', 'installer', 'restarting']
  globalThis.window = {
    crypto: globalThis.crypto,
    localStorage: { getItem: () => saved, setItem: (_, value) => { saved = value } },
    __TAURI_IPC__({ cmd, message, callback, error, version }) {
      const ok = window['_' + callback]
      const fail = window['_' + error]
      if (cmd === 'check_app_update') {
        const result = checksToReturn[checks++]
        return result === 'network' ? fail(result) : ok(result)
      }
      if (cmd === 'install_app_update') {
        installs.push(version)
        progress({ payload: 42 })
        assert.equal(store.getState().progress, 42)
        progress({ payload: 100 })
        const result = installResults.shift()
        return result === 'verify' ? fail(result) : ok(result)
      }
      if (message.cmd === 'listen') {
        assert.equal(message.event, 'app-update-progress')
        progress = window['_' + message.handler]
        return ok(55)
      }
      if (message.cmd === 'unlisten') stopped++
      if (message.cmd === 'open') opened = message.path
      ok()
    },
  }
  t.after(() => { delete globalThis.window })
  const { useAppUpdate: store } = await import('../src/stores/appUpdateStore.ts')
  const { useAppStore: prefs } = await import('../src/stores/appStore.ts')
  const { check, install } = store.getState()
  assert.equal(prefs.getState().checkOnStartup, true)
  await Promise.all([check(true), check(true)])
  await check(true)
  assert.equal(checks, 1)
  assert.equal(store.getState().phase, 'checkFailed')
  assert.equal(store.getState().release, null)

  prefs.getState().setCheckOnStartup(false)
  const persisted = saved
  prefs.setState(prefs.getInitialState())
  saved = persisted
  await prefs.persist.rehydrate()
  store.setState(store.getInitialState())
  await check(true)
  assert.equal(checks, 1)
  await check()
  assert.equal(store.getState().phase, 'current')
  await check()
  assert.equal(store.getState().phase, 'available')
  await check()
  assert.equal(store.getState().release, release)

  await Promise.all([install(), install(), check()])
  assert.equal(store.getState().error, 'verify')
  assert.equal(store.getState().phase, 'installFailed')
  assert.equal(checks, 4)
  await install()
  assert.equal(store.getState().phase, 'installer')
  assert.equal(store.getState().error, undefined)
  assert.equal(stopped, 2)

  await check()
  await install()
  assert.equal(opened, 'https://github.com/Dreamfutura-Stephen/TokenTier/releases/latest')
  assert.deepEqual(installs, [release.version, release.version])
  store.setState({ release })
  await install()
  assert.equal(store.getState().phase, 'restarting')
  assert.equal(stopped, 3)
})

test('an offline startup check recovers on reconnect without overriding the user preference', async (t) => {
  let checks = 0
  globalThis.window = Object.assign(new EventTarget(), {
    crypto: globalThis.crypto,
    localStorage: { getItem: () => null, setItem() {} },
    __TAURI_IPC__({ cmd, callback, error }) {
      assert.equal(cmd, 'check_app_update')
      if (++checks === 1) window['_' + error]('network')
      else window['_' + callback]({ version: '1.4.0', installable: true })
    },
  })
  t.after(() => { delete globalThis.window })
  const { useAppUpdate: store, watchAppUpdates } = await import('../src/stores/appUpdateStore.ts')
  const { useAppStore: prefs } = await import('../src/stores/appStore.ts')
  store.setState(store.getInitialState())
  prefs.getState().setCheckOnStartup(true)
  const reconnect = async () => {
    window.dispatchEvent(new Event('online'))
    await new Promise(resolve => setImmediate(resolve))
  }
  const stop = watchAppUpdates()
  await new Promise(resolve => setImmediate(resolve))
  assert.equal(store.getState().phase, 'checkFailed')
  prefs.getState().setCheckOnStartup(false)
  await reconnect()
  assert.equal(checks, 1)
  prefs.getState().setCheckOnStartup(true)
  await reconnect()
  assert.equal(store.getState().phase, 'available')
  assert.equal(store.getState().release.version, '1.4.0')
  await reconnect()
  assert.equal(checks, 2)
  stop()
  store.setState({ phase: 'checkFailed' })
  await reconnect()
  assert.equal(checks, 2)
})
