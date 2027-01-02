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
let systemAttempts = 0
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
      systemAttempts++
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
  systemAttempts = 0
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
    assert.equal(config.systemEnabled, legacy.popupEnabled ?? true)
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
  setConfig({ ...defaults, popupEnabled: false, systemEnabled: false })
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
  const preview = { ...defaults, popupEnabled: false, systemEnabled: false, islandEnabled: false }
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

test('in-app and system switches persist independently and neither controls the notification center', async () => {
  for (const popupEnabled of [false, true]) {
    for (const systemEnabled of [false, true]) {
      store.getState().clear()
      systemAttempts = 0
      const config = { ...defaults, popupEnabled, systemEnabled, islandEnabled: false }
      assert.equal(setConfig(config), true)
      assert.deepEqual(loadNotificationConfig(), config)
      assert.deepEqual(await emit(expiry), [])
      assert.equal(store.getState().items.length, 1)
      assert.equal(store.getState().toasts.length, Number(popupEnabled))
      assert.equal(systemAttempts, Number(systemEnabled))
    }
  }
})

test('in-app alerts do not need OS permission and a disabled channel is never attempted', async () => {
  permission = 'denied'
  const draft = { ...defaults, popupEnabled: true, systemEnabled: false, islandEnabled: false }
  assert.deepEqual(await emit({ ...expiry, type: 'system' }, draft), [])
  assert.equal(systemAttempts, 0)
  assert.equal(store.getState().toasts.length, 1)
  assert.equal(permissionRequests, 0)
})

test('retired task results are ignored in preferences, inbox and delivery', async () => {
  storage.set(NOTIF_KEY, JSON.stringify({ taskDone:true, taskFail:true, popupEnabled:false }))
  const config = loadNotificationConfig()
  assert.equal(config.systemEnabled, false)
  assert.equal('taskDone' in config || 'taskFail' in config, false)
  const old = ['taskDone','taskFail'].map(type => ({ ...expiry, type, title:'Codex' }))
  storage.set('tokennet_notification_items', JSON.stringify([...old, expiry]))
  const { useNotificationStore: reloaded } = await import('../src/stores/notificationStore.ts?legacy')
  for (const item of old) await reloaded.getState().emit(item)
  assert.deepEqual(reloaded.getState().items, [expiry])
  assert.deepEqual(delivery, [])
})

test('legacy reset opt-outs persist, new reminders are opt-in and lead time is validated', () => {
  storage.set(NOTIF_KEY, JSON.stringify({ quotaRefresh:false, resetLeadMinutes:7, quotaResetSoon:'true' }))
  assert.deepEqual(loadNotificationConfig(), { ...defaults, quotaRefresh:false })
  assert.equal(defaults.quotaEarlyReset, false)
  assert.equal(defaults.quotaResetSoon, false)
  assert.equal(defaults.resetLeadMinutes, 15)
  for (const resetLeadMinutes of [0, 10, '15', 120]) assert.equal(setConfig({ ...defaults, resetLeadMinutes }), false)
  for (const resetLeadMinutes of [5, 15, 30, 60]) {
    const config = { ...defaults, quotaRefresh:false, quotaEarlyReset:true, quotaResetSoon:true, resetLeadMinutes }
    assert.equal(setConfig(config), true)
    assert.deepEqual(loadNotificationConfig(), config)
  }
})

test('each reset switch controls only its own deliveries and inbox records survive restart', async () => {
  const types = ['quotaRefresh', 'quotaEarlyReset', 'quotaResetSoon']
  for (const enabled of types) {
    setConfig({ ...defaults, quotaRefresh:false, [enabled]:true })
    for (const type of types) await emit({ type, title:type, body:'quota' })
  }
  assert.deepEqual(delivery.map(d => d.title), types.flatMap(type => [type,type]))
  const { useNotificationStore: reloaded } = await import('../src/stores/notificationStore.ts?resets')
  assert.deepEqual(reloaded.getState().items.map(item => item.type), types.reverse())
})

test('official feeds require separate opt-in and respect the selected reminder type', async () => {
  const event = { type:'quotaEarlyReset', title:'Official', body:'Check eligibility', officialUrl:'https://claude.com/changelog/reset' }
  assert.equal(defaults.resetFeeds, false)
  storage.set(NOTIF_KEY, JSON.stringify({ resetFeeds:'yes' }))
  assert.equal(loadNotificationConfig().resetFeeds, false)
  setConfig({ ...defaults, quotaEarlyReset:true })
  await emit(event)
  assert.equal(delivery.length, 0)
  setConfig({ ...defaults, resetFeeds:true })
  assert.equal(loadNotificationConfig().resetFeeds, true)
  await emit(event)
  assert.equal(delivery.length, 0)
  setConfig({ ...defaults, resetFeeds:true, quotaEarlyReset:true })
  await emit(event)
  assert.equal(delivery.length, 2)
  assert.equal(store.getState().items[0].officialUrl, event.officialUrl)
})

test('priority-only subscriptions and future local reminders round-trip independently', () => {
  const now = Math.floor(Date.now() / 1000)
  assert.equal(defaults.resetPriorityOnly,false)
  const config = { ...defaults, resetPriorityOnly:true, resetAt:{ codex:now+3600, gemini:now+7200 } }
  assert.equal(setConfig(config),true)
  assert.deepEqual(loadNotificationConfig(),config)
  storage.set(NOTIF_KEY,JSON.stringify({ resetPriorityOnly:'false', resetAt:{ ...config.resetAt, codex:now-1, other:now+20 } }))
  assert.deepEqual(loadNotificationConfig(),{ ...defaults, resetAt:{ gemini:now+7200 } })
  assert.equal(setConfig({ ...defaults,resetAt:{ codex:'123',gemini:now*1000 } }),true)
  assert.deepEqual(loadNotificationConfig(),defaults)
})

test('onboarding never grants an announcement subscription through the reminder choice', async () => {
  const { initialNotifications, resetAlertsEnabled, resetAlertSelection } = await import('../src/stores/notificationStore.ts')
  const previous = { ...defaults, resetFeeds:true, quotaResetSoon:true, resetLeadMinutes:30 }
  const first = initialNotifications(previous)
  assert.equal(resetAlertsEnabled(first),false)
  assert.equal(first.resetFeeds,false)
  assert.equal(previous.resetFeeds,true)
  assert.equal(previous.quotaResetSoon,true)
  for (const alerts of [false,true]) for (const resetFeeds of [false,true]) {
    const selected = { ...first,resetFeeds,...resetAlertSelection(alerts) }
    assert.equal(setConfig(selected),true)
    const saved = loadNotificationConfig()
    assert.equal(saved.resetFeeds,resetFeeds)
    assert.equal(resetAlertsEnabled(saved),alerts)
    assert.equal(saved.resetLeadMinutes,30)
    for (const type of ['quotaRefresh','quotaEarlyReset','quotaResetSoon']) assert.equal(saved[type],alerts)
    const item = { type:'quotaResetSoon',title:'Scheduled reset',body:'Eligibility varies.' }
    store.getState().clear()
    await emit({ ...item,officialUrl:'https://learn.chatgpt.com/docs/changelog#grant' })
    assert.equal(store.getState().items.length,Number(alerts && resetFeeds))
    await emit(item)
    assert.equal(store.getState().items.length,Number(alerts && resetFeeds) + Number(alerts))
  }
  assert.equal(resetAlertsEnabled({ ...first, quotaEarlyReset:true }),true)
})

test('X notifications are separately opt-in and an official source can replace one without redelivery',async()=>{
  const socialUrl='https://x.com/thsottiaux/status/2109812360596865224'
  const event={type:'quotaEarlyReset',title:'Awaiting confirmation',body:'Staff notice',socialUrl}
  assert.equal(defaults.resetSocial,false)
  storage.set(NOTIF_KEY,JSON.stringify({resetSocial:'false'}))
  assert.equal(loadNotificationConfig().resetSocial,false)
  const enabled={...defaults,quotaEarlyReset:true,resetFeeds:true,resetSocial:true}
  for(const patch of [{resetFeeds:false},{resetSocial:false},{quotaEarlyReset:false}]) {
    setConfig({...enabled,...patch})
    await emit(event)
  }
  assert.equal(delivery.length,0)
  setConfig(enabled)
  assert.equal(loadNotificationConfig().resetSocial,true)
  await emit(event)
  assert.equal(delivery.length,2)
  const original=store.getState().items[0]
  store.getState().markRead(original.id)
  const notice={title:'Official',body:'Check eligibility',officialUrl:'https://openai.com/index/confirmation/'}
  store.getState().confirmSocial(socialUrl,notice)
  assert.equal(delivery.length,2)
  assert.equal(store.getState().items.length,1)
  assert.equal(store.getState().items[0].read,true)
  assert.equal(store.getState().items[0].id,original.id)
  assert.equal(store.getState().toasts[0].officialUrl,notice.officialUrl)
  assert.equal(store.getState().items[0].socialUrl,undefined)
  const persisted=JSON.parse(storage.get('tokennet_notification_items'))
  assert.equal(persisted[0].officialUrl,notice.officialUrl)
  assert.equal(persisted[0].socialUrl,undefined)
})

test('social links credit the data source until the official notice replaces them',async()=>{
  setConfig({...defaults,resetFeeds:true,resetSocial:true,quotaEarlyReset:true})
  const socialUrl='https://x.com/thsottiaux/status/2109812360596865224'
  const socialSource='https://tokenusage.dev/resets'
  await emit({type:'quotaEarlyReset',title:'Early notice',body:'Check the post',socialUrl,socialSource})
  assert.equal(store.getState().items[0].socialSource,socialSource)
  assert.equal(delivery.length,2)
  assert.ok(delivery.every(d=>d.body.includes('Data: tokenusage.dev '+socialSource)))
  store.getState().confirmSocial(socialUrl,{title:'Official',body:'See terms',officialUrl:'https://openai.com/index/confirmed/'})
  assert.equal(store.getState().items[0].socialSource,undefined)
  assert.equal(store.getState().toasts[0].socialSource,undefined)
  assert.equal(delivery.length,2)
})
