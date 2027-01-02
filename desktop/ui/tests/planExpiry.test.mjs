import test from 'node:test'
import assert from 'node:assert/strict'
import { duePlans, planExpiries, subscriptionWarnings, expiryMessage } from '../src/lib/planExpiry.ts'

const now = new Date(2027, 2, 12, 9)
const end = new Date(2027, 2, 15, 8)
const expiresAt = end.getTime() / 1000
const checked = now.getTime() / 1000
const config = { planExpiry: true, expiryDays: 3, expiryTime: '09:00' }
const snapshot = { channels: [], quota: { checked, windows: [{ minutes: 300, remaining: 15, reset: checked + 60 }],
  installed: [{ id: 'minimax', expiresAt, name: 'private', plan: 'account@private' }],
  accounts: [{ id: 'minimax', expiresAt, current: true, multiple: true, number: 2, checked,
    windows: [{ minutes: 10080, remaining: 0, reset: checked + 3600 }], maskedName: 'abc***' }] } }
const channel = { id: 1, status: 'ACTIVE', name: 'private', vendorType: 'OpenAI', planType: 'codingplan', expiresAt: end.toISOString() }
const account = { name: 'private', id: 'private', mode: 'api', relay: { platform: 'sub2api', checked, expiresAt,
  historyId: 'balance:' + 'a'.repeat(32) + ':USD', scope: 'subscription' } }
const plans = planExpiries(snapshot, [channel], [account], true)
test('expiry sources require a plan end, never a window reset or API key validity', () => {
  assert.equal(plans.length, 3)
  assert.doesNotMatch(JSON.stringify(plans), /private|\*\*\*/)
  assert.deepEqual(planExpiries(undefined, [channel].map(c => ({ ...c, status: 'INACTIVE' })), [account], false), [])
  assert.deepEqual(planExpiries(undefined, [{ ...channel, expiresAt: '2027-02-30' }, { ...channel, planType: 'api' }],
    [{ ...account, relay: { ...account.relay, scope: 'key' } }], true), [])
  assert.deepEqual(planExpiries({ quota: { checked, windows: snapshot.quota.windows } }, [], [], true), [])
  assert.equal(planExpiries({ quota: { installed: snapshot.quota.installed } }, [], [], false).length, 1)
  assert.equal(planExpiries(undefined, [{ ...channel, planType: undefined, billingAccountId: 'linked' }],
    [{ id: 'linked', mode: 'subscription' }], false).length, 1)
})
test('daily at local scheduled time, catch up after wake, never after expiry', () => {
  const due = (date, prior = [], opts = config) => duePlans(plans, opts, date, prior)
  assert.equal(due(new Date(+now - 1)).length, 0)
  const today = due(now)
  assert.equal(today.length, 3)
  const sent = JSON.parse(JSON.stringify(today.map(p => p.stamp)))
  assert.deepEqual(due(new Date(2027, 2, 12, 22), sent), [])
  assert.deepEqual(duePlans([{ ...plans[0], expiresAt: expiresAt + 60 }], config, now, sent), [])
  assert.equal(due(new Date(2027, 2, 13, 22), sent).length, 3)
  assert.deepEqual(due(end, sent), [])
  assert.deepEqual(due(now, [], { ...config, planExpiry: false }), [])
  assert.deepEqual(due(now, [], { ...config, expiryDays: 2 }), [])
  assert.deepEqual(duePlans([], config, now, sent), [])
  const renewal = [{ ...plans[0], expiresAt: expiresAt + 40 * 86400 }]
  assert.deepEqual(duePlans(renewal, config, now, sent), [])
  assert.equal(duePlans(renewal, config, new Date((expiresAt + 40 * 86400) * 1000 - 3600000), sent).length, 0)
  const lastDay = [{ ...plans[0], expiresAt: checked + 60 }]
  assert.equal(duePlans(lastDay, config, now, []).length, 1)
  assert.equal(duePlans(lastDay, config, new Date(+now + 60000), []).length, 0)
})
test('calendar-day math across the fall DST transition', () => {
  const before = new Date(2027, 10, 6, 9)
  const after = new Date(2027, 10, 7, 22)
  const expiry = [{ ...plans[0], expiresAt: after.getTime() / 1000 }]
  assert.equal(duePlans(expiry, { ...config, expiryDays: 1 }, before, []).length, 1)
})
test('fresh quota readings warn per window including zero, never from stale cache', () => {
  const warnings = subscriptionWarnings(snapshot, checked)
  assert.deepEqual(warnings.map(x => x.percent).sort((a,b) => a-b), [0, 15])
  assert.doesNotMatch(JSON.stringify(warnings), /private|\*\*\*/)
  assert.equal(subscriptionWarnings(snapshot, checked + 300).length, 0)
  assert.equal(subscriptionWarnings({ quota: { ...snapshot.quota, cached: true, accounts: [] } }, checked).length, 0)
})
test('each supported language has a local expiry notification', () => {
  const titles = new Set()
  for (const language of ['zh', 'zh-tw', 'en', 'ja', 'ko', 'es', 'fr']) {
    const message = expiryMessage(plans[0], language)
    titles.add(message.title)
    assert.ok(message.body.includes(plans[0].name))
    assert.doesNotMatch(message.body, /private|\*\*\*/)
  }
  assert.equal(titles.size, 7)
})

test('restart, repeated checks and switching reminder time deliver at most once per local day', async t => {
  const saved = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  t.after(() => {
    if (saved) Object.defineProperty(globalThis, 'localStorage', saved)
    else delete globalThis.localStorage
  })
  let storage = 'invalid'
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem() { return storage },
    setItem(_key, data) { storage = data },
  } })
  const { takeReminders } = await import('../src/lib/planExpiry.ts?before-restart')
  assert.equal(takeReminders(plans, config, now).length, 3)
  assert.doesNotMatch(storage, /private|\*\*\*|OpenAI|MiniMax|Sub2API/)
  assert.deepEqual(takeReminders(plans, config, now), [])
  const restarted = await import('../src/lib/planExpiry.ts?after-restart')
  assert.deepEqual(restarted.takeReminders(plans, { ...config, expiryTime: '08:00' }, now), [])
  assert.equal(restarted.takeReminders(plans, config, new Date(2027, 2, 13, 11)).length, 3)
  assert.deepEqual(restarted.takeReminders(plans, config, now), [])
})

test('refresh requires consecutive live reads on the same known plan across a full reset', async () => {
  const { confirmedResets } = await import('../src/lib/quotaResets.ts')
  const reading = (at, remaining, reset, changes = {}) => ({ channels: [], quota: { checked: at, windows: [],
    accounts: [{ id: 'minimax', key: '0123456789abcdef', current: true, cached: false, number: 1,
      checked: at, plan: 'M Plan · Build', windows: [{ minutes: 300, remaining, reset }], ...changes }] } })
  const first = reading(1000, 20, 1100)
  const next = reading(1200, 99, 19100)
  const notices = confirmedResets(first, next, 1200)
  assert.equal(notices.length, 1)
  assert.equal(notices[0].percent, 99)
  assert.equal(confirmedResets(undefined, next, 1200).length, 0)
  assert.equal(confirmedResets(first, next, 1700).length, 0)
  assert.equal(confirmedResets(next, next, 1200).length, 0)
  for (const other of [
    reading(1200, 20, 19100), reading(1200, 10, 19100), reading(1200, 99, null),
    reading(1200, 99, 1300), reading(1200, 99, 191000), reading(1099, 100, 19100),
    reading(1200, 100, 19200), // next deadline rolled forward from this request
    reading(1350, 95, 19100),
    ...[{ cached: true }, { current: false }, { number: 2 }, { key: '1123456789abcdef' },
      { plan: 'M Plan · Scale' }, { key: undefined }].map(x => reading(1200, 100, 19100, x)),
  ]) {
    assert.deepEqual(confirmedResets(first, other, other.quota.checked), [])
  }
  for (const change of [{ cached: true }, { current: false }, { key: undefined }]) {
    assert.deepEqual(confirmedResets(reading(1000, 0, 1100, change), next, 1200), [])
  }
  assert.deepEqual(confirmedResets(reading(1000, 0, null), next, 1200), [])
  const rolling = reading(1200, 100, 19200, { key: undefined })
  assert.deepEqual(confirmedResets(reading(1000, 0, 1100, { key: undefined }), rolling, 1200), [])
})
