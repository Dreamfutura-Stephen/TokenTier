import test from 'node:test'
import assert from 'node:assert/strict'

test('Laser Yellow is the default, only the previous default migrates, and later choices stick', async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'window')
  let stored = null
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { localStorage: {
    getItem: () => stored,
    setItem: (_, value) => { stored = value },
  } } })
  try {
    const { ACCENT_PRESETS, useAppStore } = await import('../src/stores/appStore.ts')
    const [yellow] = ACCENT_PRESETS
    assert.deepEqual([yellow.key, yellow.label, yellow.dark, yellow.light], ['yellow', 'Laser Yellow', '#d4ff00', '#596b00'])
    assert.equal(useAppStore.getState().accent, yellow.key)
    for (const [version, accent, expected] of [
      [0, 'yellow', yellow.key], [1, 'iris', yellow.key], [1, 'green', 'green'], [1, 'blue', 'blue'],
    ]) {
      stored = JSON.stringify({ version, state: { theme: 'light', lang: 'ja', islandVisible: false, accent } })
      await useAppStore.persist.rehydrate()
      const state = useAppStore.getState()
      assert.deepEqual([state.accent, state.theme, state.lang, state.islandVisible], [expected, 'light', 'ja', false])
    }
    useAppStore.getState().setAccent('iris')
    await useAppStore.persist.rehydrate()
    assert.equal(useAppStore.getState().accent, 'iris')
  } finally {
    if (original) Object.defineProperty(globalThis, 'window', original)
    else delete globalThis.window
  }
})
