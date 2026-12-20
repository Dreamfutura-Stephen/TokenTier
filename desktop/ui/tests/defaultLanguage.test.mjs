import test from 'node:test'
import assert from 'node:assert/strict'

test('a fresh app starts in English and preserves explicit language choices on restart', async t => {
  const storage = new Map()
  globalThis.window = { localStorage: {
    getItem: key => storage.get(key) ?? null,
    setItem: (key, value) => storage.set(key, value),
  } }
  t.after(() => { delete globalThis.window })
  const load = async id => (await import('../src/stores/appStore.ts?' + id)).useAppStore
  const initial = await load('new')
  assert.equal(initial.getState().lang, 'en')
  for (const lang of ['zh','zh-tw','en','ja','ko','es','fr']) {
    initial.getState().setLang(lang)
    assert.equal((await load(lang)).getState().lang, lang)
  }
  const save = (key, lang) => storage.set(key, JSON.stringify({ state: { lang }, version: 2 }))
  save('tokentier-app-state', 'invalid')
  assert.equal((await load('invalid')).getState().lang, 'en')
  storage.clear()
  save('tokennet-app-state', 'zh')
  assert.equal((await load('legacy')).getState().lang, 'zh')
  save('tokentier-app-state', 'en')
  assert.equal((await load('current')).getState().lang, 'en')
})
