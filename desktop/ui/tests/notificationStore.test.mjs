import test from 'node:test'
import assert from 'node:assert/strict'

const storage = new Map()
const localStorage = {
  getItem: key => storage.get(key) ?? null,
  setItem: (key, value) => storage.set(key, value),
}
const delivery = []
let islandResult = true
let permissionRequests = 0
let permission = 'granted'
globalThis.localStorage = localStorage
globalThis.window = {
  crypto: globalThis.crypto, localStorage,
  __TAURI_IPC__({ cmd, title, body, callback, error, request }) {
    if (cmd === 'notification_permission') {
      if (request) permissionRequests++
      return window['_' + callback](permission)
    }
    if (cmd === 'send_system_notification') {
      if (permission === 'granted') delivery.push({ channel: 'system', title, body })
      return window['_' + callback](permission === 'granted')
    }
    if (cmd !== 'publish_island_notification') return window['_' + error]('unexpected request')
    delivery.push({ channel: 'island', title, body })
    if (islandResult === 'error') return window['_' + error]('unavailable')
    window['_' + callback](islandResult)
  },
}
const { useNotificationStore: store, NOTIF_KEY, loadNotificationConfig } = await import('../src/stores/notificationStore.ts')
const { emit, setConfig, config: defaults } = store.getInitialState()
const expiry = { type: 'planExpiry', title: 'Plan expiring', body: '3 days left' }

test.beforeEach(() => {
  store.setState(store.getInitialState())
  storage.clear()
  delivery.length = 0
  permission = 'granted'
  islandResult = true
})

test('new and legacy settings default to island alerts and 3 days at 09:00 local time', () => {
  for (const legacy of [{}, { popupEnabled: false, quotaThreshold: 35 }]) {
    storage.set(NOTIF_KEY, JSON.stringify(legacy))
    const config = loadNotificationConfig()
    assert.equal(config.islandEnabled, true)
    assert.equal(config.planExpiry, true)
    assert.equal(config.expiryDays, 3)
    assert.equal(config.expiryTime, '09:00')
    assert.equal(config.popupEnabled, legacy.popupEnabled ?? true)
    assert.equal(config.quotaThreshold, legacy.quotaThreshold ?? 20)
  }
})

test('valid local schedules and opt-outs survive reload, malformed values recover independently', () => {
  for (const [expiryDays, expiryTime] of [[1,'00:00'],[30,'23:59']]) {
    const config = { ...defaults, planExpiry: false, islandEnabled: false, expiryDays, expiryTime }
    setConfig(config)
    assert.deepEqual(loadNotificationConfig(), config)
  }
  for (const [expiryDays, expiryTime] of [[0,'23:60'],[31,'24:00'],[4.5,'12:00Z'],['5','8:00']]) {
    storage.set(NOTIF_KEY, JSON.stringify({ expiryDays, expiryTime, quotaRefresh: false }))
    assert.deepEqual(loadNotificationConfig(), { ...defaults, quotaRefresh: false })
  }
})

test('island and system delivery are independent, and disabled events bypass every surface', async () => {
  setConfig({ ...defaults, popupEnabled: false })
  assert.deepEqual(await emit(expiry), [])
  assert.deepEqual(delivery, [{ channel:'island', title:expiry.title, body:expiry.body }])
  assert.equal(store.getState().toasts.length, 0)
  setConfig({ ...defaults, islandEnabled: false })
  assert.deepEqual(await emit(expiry), [])
  assert.deepEqual(delivery.map(x => x.channel), ['island','system'])
  assert.equal(store.getState().toasts.length, 1)
  setConfig({ ...defaults, planExpiry: false })
  await emit(expiry)
  assert.equal(delivery.length, 2)
  assert.equal(store.getState().items.length, 2)
})

test('delivery failures preserve the notification center and toast and never request permission', async () => {
  permission = 'denied'
  islandResult = 'error'
  assert.deepEqual((await emit(expiry)).sort(), ['island','system'])
  assert.equal(store.getState().toasts.length, 1)
  assert.equal(store.getState().items.length, 1)
  assert.equal(permissionRequests, 0)
  permission = 'granted'
  islandResult = false
  assert.deepEqual(await emit(expiry), ['island'])
  assert.equal(delivery.at(-1).channel, 'system')
})

test('tests use the draft channels without saving them and still reach the notification center', async () => {
  const preview = { ...defaults, popupEnabled: false, islandEnabled: false }
  assert.deepEqual(await emit({ ...expiry, type: 'system' }, preview), [])
  assert.equal(store.getState().config, defaults)
  assert.equal(storage.has(NOTIF_KEY), false)
  assert.equal(store.getState().items.length, 1)
  assert.equal(delivery.length, 0)
})

test('a storage failure leaves preferences intact without suppressing native delivery', async t => {
  t.mock.method(localStorage, 'setItem', () => { throw Error('No space') })
  assert.equal(setConfig({ ...defaults, islandEnabled: false }), false)
  assert.equal(store.getState().config, defaults)
  assert.deepEqual(await emit(expiry), ['storage'])
  assert.equal(store.getState().items.length, 1)
  assert.equal(delivery.length, 2)
})

test('the store refuses invalid reminder times and day counts before persistence', () => {
  for (const patch of [{ expiryDays: 0 }, { expiryTime: '' }, { expiryTime: '24:00' }]) {
    assert.equal(setConfig({ ...defaults, ...patch }), false)
    assert.equal(storage.has(NOTIF_KEY), false)
  }
})
