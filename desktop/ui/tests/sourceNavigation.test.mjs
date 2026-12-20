import test from 'node:test'
import assert from 'node:assert/strict'

test('data source shortcuts open the settings tab and clear previous log scope', async (t) => {
  globalThis.window = { localStorage: { getItem: () => null, setItem() {} } }
  t.after(() => { delete globalThis.window })
  const { useAppStore: store } = await import('../src/stores/appStore.ts')
  const { openLogs, setPage, setSettingsSection } = store.getState()
  openLogs({ projectId: 'example' })
  setPage('sources')
  assert.equal(store.getState().currentPage, 'settings')
  assert.equal(store.getState().settingsSection, 'sources')
  assert.equal(store.getState().logScope, undefined)
  setPage('workbench')
  setSettingsSection('general')
  setPage('settings')
  assert.equal(store.getState().settingsSection, 'general')
})
