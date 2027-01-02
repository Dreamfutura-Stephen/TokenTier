import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import i18next from 'i18next'
import { confirmedResets, currentCodexCredits, resetMessages } from '../src/lib/quotaResets.ts'

const settings = { quotaRefresh: true, quotaEarlyReset: true, quotaResetSoon: true, resetLeadMinutes: 15 }
const window = (remaining, reset, minutes = 300) => ({ minutes, remaining, reset })
function reading(checked, windows, props = {}, resetCredits) {
  return { channels: [], quota: { checked, windows: [], resetCredits, accounts: [{
    current: true, cached: false, key: '0123456789abcdef', id: 'codex', number: 1, checked,
    plan: 'private', maskedName: 'xyz***', windows, ...props,
  }] } }
}

let storage, load
test.beforeEach(t => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  t.after(() => {
    if (original) Object.defineProperty(globalThis, 'localStorage', original)
    else delete globalThis.localStorage
  })
  storage = new Map()
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: key => storage.get(key),
    setItem: (key, value) => storage.set(key, value),
  } })
  let id = 0
  load = async () => (await import('../src/lib/quotaResets.ts?' + encodeURIComponent(t.name) + ++id)).takeResetReminders
})

test('advance warning fires on a clock tick, once even after a restart or a settings change', async () => {
  const take = await load()
  const snap = reading(1000, [window(0, 2000)])
  const config = { ...settings, planExpiry: false, quotaRefresh: false, quotaEarlyReset: false }
  assert.deepEqual(take(undefined, snap, config, 1099), [])
  assert.deepEqual(take(undefined, snap, { ...config, quotaResetSoon: false }, 1100), [])
  assert.deepEqual(take(undefined, snap, config, 1100).map(e => e.type), ['quotaResetSoon'])
  assert.deepEqual(take(snap, snap, config, 1110), [])
  const restart = await load()
  assert.deepEqual(restart(undefined, snap, { ...config, resetLeadMinutes: 30 }, 1120), [])
  assert.deepEqual(restart(undefined, reading(1150, [window(8, 2015)]), config, 1150), [])
  assert.deepEqual(restart(undefined, reading(1930, [window(9, 2000)]), config, 2000), [])
  assert.deepEqual(restart(undefined, reading(1930, [window(9, 2300)]), config, 2001), [])
  assert.equal(restart(undefined, reading(19500, [window(0, 20000)]), config, 19500).length, 1)
  assert.doesNotMatch(JSON.stringify([...storage]), /private|xyz|Codex/)
})

test('no advance notice for stale, cached, full, ambiguous, unowned or expired quotas', async () => {
  const take = await load()
  const due = window(10, 1500)
  for (const snap of [
    reading(1000, [window(100, 1500)]), reading(1000, [window(1, null)]), reading(1000, [due, due]),
    reading(1000, [window(2, 1090)]), reading(700, [due]), reading(1150, [due]),
    { ...reading(1000, [due]), codexMode: 'api' },
    ...[{ expiresAt: 1499 }, { current: false }, { cached: true }, { key: undefined }, { key: 'private' },
      { id: 'unknown' }, { checked: 0 }].map(change => reading(1000, [due], change)),
  ]) assert.deepEqual(take(undefined, snap, settings, 1100), [])
  assert.equal(storage.size, 0)
})

test('an early refill can preserve a deadline or restart just the affected window', async () => {
  const take = await load()
  const first = reading(1000, [window(15, 2400), window(0, 7000, 10080)])
  const next = reading(1180, [window(100, 2400), window(3, 7000, 10080)])
  const restarted = reading(1180, [window(100, 19150)])
  assert.deepEqual(confirmedResets(first, restarted, 1180).map(e => e.type), ['quotaEarlyReset'])
  assert.deepEqual(take(first, next, { ...settings, quotaEarlyReset: false }, 1180), [])
  const [event] = take(first, next, { ...settings, quotaRefresh: false }, 1180)
  assert.equal(event.type, 'quotaEarlyReset')
  assert.equal(event.before, 15)
  assert.equal(event.percent, 100)
  assert.deepEqual(take(first, next, settings, 1180), [])
  assert.deepEqual((await load())(first, next, settings, 1180), [])
  const boundary = reading(2390, [window(20, 2400)])
  const regular = reading(2500, [window(93, 20400)])
  assert.deepEqual(take(boundary, regular, settings, 2500).map(e => e.type), ['quotaRefresh'])
  assert.deepEqual(take(boundary, regular, settings, 2500), [])
})

test('no refill from drift, small corrections, a new login, a gap, or a new plan', () => {
  const first = reading(1000, [window(25, 3000)])
  const next = reading(1180, [window(100, 3000)])
  for (const other of [
    reading(1180, [window(25, 19180)]), reading(1180, [window(100, 3020)]),
    reading(1180, [window(99, 19180)]), reading(1180, [window(100, 1700000000000)]),
    reading(1301, [window(100, 3000)]), reading(1000, [window(100, 3000)]),
    ...[{ cached: true }, { number: 2 }, { region: 'cn' }, { plan: 'another' }, { key: 'a'.repeat(16) }]
      .map(change => reading(1180, [window(100, 3000)], change)),
  ]) assert.deepEqual(confirmedResets(first, other, other.quota.checked), [])
  assert.deepEqual(confirmedResets(reading(1000, [window(99, 3000)]), next, 1180), [])
  assert.deepEqual(confirmedResets(reading(1000, [window(99, 19000)]), reading(1180, [window(100, 19001)]), 1180), [])
  assert.deepEqual(confirmedResets(reading(1000, [window(20, 1190)]), next, 1180), [])
})

test('voucher counts are independent of window resets, missing details and repeated polls', async () => {
  const take = await load()
  const credits = (n, props, nextExpiry) => reading(1000, [], props, { availableCount:n, nextExpiry })
  for (const data of [credits(1, { cached:true }), credits(1, { id:'minimax' }), credits(0), credits(1, {}, 1090)]) {
    assert.deepEqual(take(undefined, data, settings, 1100), [])
  }
  const [voucher] = take(undefined, credits(2, {}, 3000), settings, 1100)
  assert.equal(voucher.amount, 2)
  assert.equal(voucher.expiry, 3000)
  assert.equal(voucher.percent, undefined)
  const restart = await load()
  for (const data of [reading(1000, []), credits(2), credits(1), credits(0)]) {
    assert.deepEqual(restart(undefined, data, settings, 1100), [])
  }
  assert.equal(restart(undefined, credits(1), settings, 1100).length, 1)
  assert.equal(restart(undefined, credits(1, { number:2, key:'b'.repeat(16) }), settings, 1100).length, 1)
})

test('Codex voucher-only responses use the latest authorized Codex poll even if quota windows are cached', async () => {
  const take = await load()
  const data = reading(1100, [window(0, 1450)], { checked:40, cached:true }, { availableCount:2, nextExpiry:2500 })
  assert.equal(currentCodexCredits(data, 1110), undefined)
  data.quota.codexChecked = 1080
  assert.deepEqual(currentCodexCredits(data, 1110), { number:1, availableCount:2, nextExpiry:2500 })
  assert.deepEqual(take(undefined, data, settings, 1110).map(e => e.type), ['quotaEarlyReset'])
  assert.deepEqual(take(undefined, data, settings, 1110), [])
  assert.deepEqual(currentCodexCredits(reading(1000, [], {}, { availableCount:0 }), 1010), { number:1, availableCount:0 })
  for (const patch of [{ cached:true }, { signedOut:true }, { checked:0 }, { checked:1200 }, { codexChecked:1101 },
    { codexChecked:869 }, { codexChecked:0 }, { accounts:[] }, { accounts:[...data.quota.accounts, ...data.quota.accounts] }]) {
    assert.equal(currentCodexCredits({ ...data, quota:{ ...data.quota, ...patch } }, 1110), undefined)
  }
  for (const props of [{ current:false }, { key:undefined }, { key:'secret' }, { id:'minimax' }, { number:0 }, { expiresAt:1100 }]) {
    assert.equal(currentCodexCredits(reading(1100, [], props, { availableCount:1 }), 1110), undefined)
  }
  for (const credits of [{ availableCount:-1 }, { availableCount:1.5 }, { availableCount:1, nextExpiry:1110 },
    { availableCount:1, nextExpiry:1700000000000 }, { availableCount:1, nextExpiry:'1234' }]) {
    assert.equal(currentCodexCredits(reading(1100, [], {}, credits), 1110), undefined)
  }
  assert.equal(currentCodexCredits({ ...data, codexMode:'api' }, 1110), undefined)
  assert.equal(currentCodexCredits(undefined, 1110), undefined)
})

test('each known Codex voucher expiry is warned once per login and remains independent of reset windows', async () => {
  const take = await load()
  const data = reading(1000, [window(0, 2000)], {}, { availableCount:2, nextExpiry:2000 })
  const preview = { ...settings, quotaEarlyReset:false }
  assert.deepEqual(take(undefined, data, preview, 1099), [])
  const events = take(undefined, data, preview, 1100)
  assert.equal(events.length, 2)
  const expiry = events.find(event => event.amount)
  assert.equal(expiry.type, 'quotaResetSoon')
  assert.equal(expiry.expiry, 2000)
  assert.equal(expiry.amount, 2)
  const messages = resetMessages(events, (key, args) => key + JSON.stringify(args ?? {}), 'en')
  assert.equal(messages.length, 2)
  assert.match(messages[1].title, /resetCreditSoonTitle/)
  assert.match(messages[1].body, /resetCreditSoonBody.*Codex #1.*"amount":2.*"time":/)
  assert.doesNotMatch(JSON.stringify(messages), /private|xyz|0123456789abcdef/)
  const restart = await load()
  assert.deepEqual(restart(undefined, data, { ...settings, resetLeadMinutes:60 }, 1120), [])
  const next = (nextExpiry, props = {}) => reading(1130, [], props, { availableCount:1, nextExpiry })
  assert.deepEqual(restart(undefined, next(2010), preview, 1130).map(event => event.expiry), [2010])
  assert.deepEqual(restart(undefined, next(2000), preview, 1130), [])
  assert.equal(restart(undefined, next(2000, { key:'b'.repeat(16) }), preview, 1130).length, 1)
  for (const snap of [next(1130), next(undefined), reading(1130, [], {}, { availableCount:0, nextExpiry:1200 })]) {
    assert.deepEqual(restart(undefined, snap, preview, 1130), [])
  }
})

test('a new Codex voucher near expiry sends one combined alert and does not suppress a confirmed refill', async () => {
  const take = await load()
  const before = reading(1000, [window(20, 4000)])
  const after = reading(1180, [window(100, 4000)], {}, { availableCount:1, nextExpiry:1400 })
  const events = take(before, after, settings, 1200)
  assert.deepEqual(events.map(event => event.type), ['quotaEarlyReset','quotaResetSoon'])
  assert.equal(events[0].percent, 100)
  assert.equal(events[1].amount, 1)
  assert.deepEqual(take(before, after, settings, 1201), [])
  const more = reading(1210, [], {}, { availableCount:2, nextExpiry:1400 })
  assert.deepEqual(take(undefined, more, settings, 1210).map(event => event.type), ['quotaEarlyReset'])
  const later = reading(1210, [], { number:2, key:'b'.repeat(16) }, { availableCount:1, nextExpiry:1400 })
  assert.deepEqual(take(undefined, later, { ...settings, quotaResetSoon:false }, 1210).map(event => event.type), ['quotaEarlyReset'])
})

test('unavailable storage preserves session deduplication and separate account identities', async t => {
  t.mock.method(localStorage, 'getItem', () => { throw Error('unavailable') })
  t.mock.method(localStorage, 'setItem', () => { throw Error('unavailable') })
  const take = await load()
  for (const key of ['a'.repeat(16), 'b'.repeat(16)]) {
    const snap = reading(1000, [window(50, 1450)], { key, id: 'mmx', plan: null })
    assert.equal(take(undefined, snap, settings, 1100).length, 1)
    assert.equal(take(undefined, snap, settings, 1100).length, 0)
  }
})

test('same-login windows share one message, vouchers stay separate, all languages hide identifiers', async () => {
  const take = await load()
  const snap = reading(1000, [window(13, 1610), window(29, 1610, 10080)], {}, { availableCount:1, nextExpiry:3600 })
  const events = take(undefined, snap, settings, 1100)
  const before = reading(1000, [window(13, 1700), window(7, 1150, 10080)])
  const after = reading(1180, [window(100, 1700), window(95, 605950, 10080)])
  events.push(...confirmedResets(before, after, 1180))
  for (const lng of ['zh','en','zh-tw','ja','ko','es','fr']) {
    const translation = JSON.parse(readFileSync(new URL('../src/i18n/locales/' + lng + '.json', import.meta.url)))
    const i18n = i18next.createInstance()
    await i18n.init({ lng, lowerCaseLng:true, resources:{ [lng]:{ translation } }, fallbackLng:false })
    const messages = resetMessages(events, i18n.t, lng)
    assert.equal(new Set(messages.map(m => m.title)).size, 4)
    assert.equal(messages.length, 4)
    assert.match(messages[0].body, /5h.*7d/)
    assert.doesNotMatch(JSON.stringify(messages), /settings\.|private|xyz|0123456789abcdef|\{\{/)
    if (lng === 'zh') {
      assert.match(messages[0].body, /预计.*13%.*29%/)
      assert.match(messages[1].body, /手动.*到期/)
      assert.match(messages[2].body, /13% → 100%/)
    }
  }
})

test('Claude resumes after a wait for the next prompt and does not reuse a different login', async () => {
  const take = await load()
  const old = reading(1000, [window(0, 1030)], { id:'claude' })
  const next = reading(1250, [window(92, 19200)], { id:'claude' })
  assert.deepEqual(confirmedResets(old, next, 1250).map(e => e.type), ['quotaRefresh'])
  assert.deepEqual(confirmedResets(old, reading(1250, [window(92, 19200)], {id:'claude',key:'a'.repeat(16)}), 1250), [])
  const [regular] = take(old, next, settings, 1250)
  assert.equal(regular.name, 'Claude Code #1 · 5h')
  const [early] = take(next, reading(1300, [window(100, 19200)], { id:'claude' }), settings, 1300)
  assert.equal(early.type, 'quotaEarlyReset')
})

test('Claude idle deadlines need a recent identity check, show no cached percentage and cannot confirm a reset', async () => {
  const take = await load()
  const snap = (patch = {}) => reading(5000, [window(0, 5550)], { id:'claude', cached:true, checked:1000, ...patch })
  for (const sample of [snap({ current:false }), snap({ id:'minimax' }), snap({ key:undefined }), snap({ checked:6000 })]) {
    assert.deepEqual(take(undefined, sample, settings, 5100), [])
  }
  assert.deepEqual(take(undefined, snap(), settings, 5241), [])
  const events = take(undefined, snap(), settings, 5100)
  assert.equal(events.length, 1)
  assert.equal(events[0].percent, undefined)
  const [message] = resetMessages(events, (key, args) => key + JSON.stringify(args), 'zh')
  assert.match(message.body, /resetClaudeEstimate.*Claude Code/)
  assert.doesNotMatch(message.body, /%/)
  assert.deepEqual(take(undefined, snap(), settings, 5120), [])
  assert.deepEqual(confirmedResets(snap(), reading(5160, [window(100, 5550)], { id:'claude' }), 5160), [])
})

test('Claude readings are attributed only to matching local subscription traffic', async () => {
  const { applyLocalConfig } = await import('../src/lib/localChannels.ts')
  const { quotaRows } = await import('../src/lib/quota.ts')
  const data = reading(1000, [window(75, 1400)], { id:'claude', plan:null })
  data.quota.accountPeriods = [{ id:'claude', number:1, start:900, end:1000 }]
  const base = { timestampSecs:950, agentType:'claude', provider:'anthropic', planType:'subscription', totalTokens:2 }
  const [sub, api, relay, unknown] = applyLocalConfig([base, { ...base, planType:'api' },
    { ...base, provider:'custom' }, { ...base, planType:undefined }], data)
  assert.equal(sub.subscriptionNumber, 1)
  for (const log of [api, relay, unknown]) assert.equal(log.subscriptionNumber, undefined)
  const rows = quotaRows(data, [], [], { accounts:[], assignments:[] }, 1000)
  assert.equal(rows[0].detail, 'Anthropic')
  assert.equal(rows[0].windows[0].remaining, 75)
})
