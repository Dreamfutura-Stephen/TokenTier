import test from 'node:test'
import assert from 'node:assert/strict'
import { quotaRows } from '../src/lib/quota.ts'
import { quotaData } from '../src/pages/Stats/quotaData.ts'

const now = 1800000000
const empty = { accounts: [], assignments: [] }
const account = { id: 'a', mode: 'api', name: 'API', rules: [] }
const relay = { platform: 'new-api', scope: 'key', checked: now, remaining: 2, limit: 3, unit: 'USD', historyId: 'test', usedCredits: 500000, accountUsedCredits: 720000 }
function views({ channels = [], accounts = [], snapshot, deductions }) {
  const config = { ...empty, accounts }
  return [quotaRows(snapshot, channels, [], config, now, deductions), quotaData(snapshot, {}, now, channels, config, new Map(), deductions).rows]
}
test('key and account credits are independent even when the displayed balance is USD or unlimited', () => {
  for (const unlimited of [false, true]) {
    for (const [row] of views({ accounts: [{ ...account, relay: { ...relay, unlimited } }] })) {
      assert.equal(row.creditUsage.used, 500000)
      assert.equal(row.creditUsage.accountUsed, 720000)
      assert.equal(row.creditUsage.kind, 'key')
    }
  }
})
test('never derive points from old relay readings, cash, expired balances or invalid values', () => {
  for (const patch of [{ platform: 'openrouter' }, { expiresAt: now }, { usedCredits: -1, accountUsedCredits: null },
    { usedCredits: undefined, accountUsedCredits: undefined, unit: 'credits' }, { usedCredits: '100', accountUsedCredits: NaN }]) {
    for (const [row] of views({ accounts: [{ ...account, relay: { ...relay, ...patch } }] })) assert.equal(row.creditUsage, undefined)
  }
  const billing = { ...relay, platform: 'one-api', scope: 'billing', usedCredits: 0 }
  for (const [row] of views({ accounts: [{ ...account, relay: billing }] })) {
    assert.equal(row.creditUsage.used, 0)
    assert.equal(row.creditUsage.accountUsed, undefined)
  }
})
test('a channel may report a debit without a cap or above the cap', () => {
  for (const quotaLimit of [undefined, 8]) {
    const ch = { id: 3, name: 'Service', status: 'ACTIVE', planType: 'api', quotaUnit: 'credits', quotaUsed: 10, quotaLimit }
    for (const [row] of views({ channels: [ch] })) assert.equal(row.creditUsage.used, 10)
    for (const [row] of views({ channels: [{ ...ch, quotaUnit: 'tokens' }] })) assert.equal(row?.creditUsage, undefined)
  }
})
test('manual credit estimates keep the baseline separate from post-snapshot debits', () => {
  const deductions = new Map([['a', { remaining: 45, spent: 5, counted: 1, skipped: 0 }]])
  const apiQuota = { unit: 'credits', remaining: 50, limit: 80 }
  for (const [row] of views({ accounts: [{ ...account, apiQuota }], deductions })) {
    assert.equal(row.creditUsage.used, 35)
    assert.equal(row.creditUsage.kind, 'estimated')
  }
  for (const [row] of views({ accounts: [{ ...account, apiQuota: { ...apiQuota, limit: undefined } }] })) assert.equal(row.creditUsage, undefined)
})
test('Codex credit usage is per active account, once across windows and expires independently', () => {
  const windows = [300, 10080].map(minutes => ({ minutes, remaining: 95, reset: now + 300 }))
  const active = { id: 'codex', plan: 'Pro', number: 1, checked: now, current: true, windows, creditUsage: { used: 3.25, resetsAt: now + 10 } }
  const old = { ...active, number: 2, current: false, cached: true, creditUsage: undefined }
  const quota = { checked: now, windows, accounts: [old, active], creditUsage: { used: 65 } }
  const snapshot = { channels: [], codexMode: 'subscription', quota }
  for (const rows of views({ snapshot })) {
    assert.deepEqual(rows.flatMap(row => row.creditUsage ?? []), [{ kind: 'account', used: 3.25, resetsAt: now + 10 }])
  }
  for (const patch of [{ signedOut: true }, { cached: true }, { checked: now - 241 }, { creditUsage: { used: 3, resetsAt: now } }]) {
    for (const rows of views({ snapshot: { ...snapshot, quota: { ...quota, accounts: [], ...patch } } })) assert(rows.every(r => !r.creditUsage))
  }
  for (const rows of views({ snapshot: { ...snapshot, quota: { ...quota, accounts: [], windows: [] } } })) assert.equal(rows[0].creditUsage.used, 65)
})

test('only a scoped account may retain an unexpired credit reading offline', () => {
  const cached = { id: 'codex', number: 2, checked: now - 300, current: false, cached: true,
    creditUsage: { used: 12, resetsAt: now + 60 }, windows: [] }
  const snapshot = { channels: [], quota: { checked: now, windows: [], accounts: [cached] } }
  for (const [row] of views({ snapshot })) {
    assert.equal(row.creditUsage.used, 12)
    assert.equal(row.cachedAt ?? row.checked, cached.checked)
  }
  delete cached.creditUsage.resetsAt
  for (const rows of views({ snapshot })) assert.equal(rows.length, 0)
})
