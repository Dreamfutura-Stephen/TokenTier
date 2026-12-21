import test from 'node:test'
import assert from 'node:assert/strict'

test('existing installs keep their quick view setting and can hide the tray without losing preferences', async (t) => {
  let saved = JSON.stringify({ version: 2, state: { islandVisible: false, theme: 'light' } })
  globalThis.window = { localStorage: {
    getItem: () => saved,
    setItem: (_, value) => { saved = value },
  } }
  t.after(() => { delete globalThis.window })
  const { useAppStore: store } = await import('../src/stores/appStore.ts')
  const prefs = () => {
    const { trayVisible, islandVisible, startInTray, closeToTray, theme } = store.getState()
    return { trayVisible, islandVisible, startInTray, closeToTray, theme }
  }
  assert.deepEqual(prefs(), { trayVisible: true, islandVisible: false, startInTray: false, closeToTray: true, theme: 'light' })
  store.getState().setStartInTray(true)
  store.getState().setCloseToTray(false)
  store.getState().setIslandVisible(true)
  store.getState().setTrayVisible(false)
  const persisted = saved
  store.setState(store.getInitialState())
  saved = persisted
  await store.persist.rehydrate()
  assert.deepEqual(prefs(), { trayVisible: false, islandVisible: true, startInTray: true, closeToTray: false, theme: 'light' })
  store.getState().setTrayVisible(true)
  assert.deepEqual(prefs(), { trayVisible: true, islandVisible: true, startInTray: true, closeToTray: false, theme: 'light' })
})

test('only Windows sends tray options and both desktop platforms use native close', async (t) => {
  const sent = []
  const original = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { platform: 'Win32' } })
  globalThis.window = {
    crypto: globalThis.crypto,
    __TAURI_IPC__({ callback, error: _error, ...message }) {
      sent.push(message)
      window[`_${callback}`]()
    },
  }
  t.after(() => {
    delete globalThis.window
    if (original) Object.defineProperty(globalThis, 'navigator', original)
    else delete globalThis.navigator
  })
  const { setIslandVisible, closeWindow, isWindowsPlatform } = await import('../src/lib/tauri.ts')
  const options = { trayVisible: true, startInTray: true, closeToTray: false }
  assert.equal(isWindowsPlatform(), true)
  await setIslandVisible(false, options)
  await closeWindow()
  assert.deepEqual(sent, [
    { cmd: 'set_island_visible', visible: false, ...options },
    { cmd: 'close_main_window' },
  ])
  navigator.platform = ''
  navigator.userAgentData = { platform: 'Windows' }
  assert.equal(isWindowsPlatform(), true)
  await setIslandVisible(true, { ...options, trayVisible: false })
  assert.deepEqual(sent.at(-1), { cmd: 'set_island_visible', visible: true, ...options, trayVisible: false })
  delete navigator.userAgentData
  navigator.userAgent = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'
  assert.equal(isWindowsPlatform(), true)
  delete navigator.userAgent
  for (const platform of ['MacIntel', 'Linux x86_64', 'Darwin']) {
    navigator.platform = platform
    assert.equal(isWindowsPlatform(), false)
    if (platform === 'MacIntel') {
      await closeWindow()
      assert.deepEqual(sent.at(-1), { cmd: 'close_main_window' })
    }
    await setIslandVisible(true, options)
    assert.deepEqual(sent.at(-1), { cmd: 'set_island_visible', visible: true })
  }
})
