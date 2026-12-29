import test from 'node:test'
import assert from 'node:assert/strict'
import { quotaRows, creditProgress } from '../src/lib/quota.ts'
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
test('manual credit balances and local debits do not confirm spending', () => {
  const deductions = new Map([['a', { remaining: 45, spent: 5, counted: 1, skipped: 0 }]])
  const apiQuota = { unit: 'credits', remaining: 50, limit: 80 }
  for (const [row] of views({ accounts: [{ ...account, apiQuota }], deductions })) {
    assert.equal(row.creditUsage, undefined)
  }
  for (const [row] of views({ accounts: [{ ...account, apiQuota: { ...apiQuota, limit: undefined } }] })) assert.equal(row.creditUsage, undefined)
})
const week = { daily: [1, 0, 0, 0, 0, 0, 2], estimated: false }

test('keep balances and official counters independently of invalid or estimated history', () => {
  for (const invalid of [undefined, {}, { daily: [0, 0, 0, 800, 0, 800, 0], estimated: true }, { daily: [1], estimated: true }, { daily: Array(7).fill(0), estimated: true },
      { daily: week.daily }, ...[-1, NaN, Infinity, '3', null].map(value => ({ daily: [value, 1, 1, 1, 1, 1, 1], estimated: false }))]) {
    const reading = { balance: 800, balanceChange: -800, changedAt: now, week: invalid }
    assert.equal(creditProgress(reading), undefined)
    const snapshot = { channels: [], quota: { checked: now, windows: [], creditUsage: reading } }
    for (const [row] of views({ snapshot })) assert.deepEqual(row.creditUsage, { kind: 'account', balance: 800 })
    snapshot.quota.accounts = [{ id: 'codex', number: 1, current: true, multiple: true, checked: now, windows: [], creditUsage: { ...reading, used: 10, limit: 100 } }]
    snapshot.quota.installed = [{ id: 'minimax', name: 'MiniMax Code', creditUsage: reading }]
    for (const rows of views({ snapshot })) {
      assert.equal(rows.length, 2)
      assert.deepEqual(rows.find(r => r.creditUsage?.used === 10).creditUsage, { kind: 'account', balance: 800, used: 10, limit: 100 })
      assert.deepEqual(rows.find(r => r.creditUsage?.used == null).creditUsage, { kind: 'account', balance: 800 })
    }
  }
})

test('weekly consumption uses current balance first, a cap only as fallback and no fake denominator', () => {
  const cap = { week, used: 8, limit: 20 }
  assert.deepEqual(creditProgress({ ...cap, balance: 9 }), { total: 3, ratio: 0.25 })
  assert.deepEqual(creditProgress({ ...cap, balance: 0 }), { total: 3, ratio: 1 })
  assert.deepEqual(creditProgress(cap), { total: 3, ratio: 0.2 })
  assert.deepEqual(creditProgress({ week, used: 2 }), { total: 3, ratio: undefined })
})

test('a scoped plan can show only recorded spend while its balance is offline', () => {
  const prior = { id: 'minimax', number: 1, plan: 'M Plan · Build', current: false, cached: true, checked: now - 600,
    windows: [], creditUsage: { balance: 300, used: 88, limit: 100, week } }
  const snapshot = { channels: [], quota: { checked: now, windows: [], accounts: [prior] } }
  for (const [row] of views({ snapshot })) assert.deepEqual(row.creditUsage, { kind: 'account', week })
  delete prior.plan
  for (const rows of views({ snapshot })) assert.equal(rows.length, 0)
})

test('Codex credit usage is per active account, once across windows and expires independently', () => {
  const windows = [300, 10080].map(minutes => ({ minutes, remaining: 95, reset: now + 300 }))
  const active = { id: 'codex', plan: 'Pro', number: 1, checked: now, current: true, windows, creditUsage: { week, used: 3.25, resetsAt: now + 10 } }
  const old = { ...active, number: 2, current: false, cached: true, creditUsage: undefined }
  const quota = { checked: now, windows, accounts: [old, active], creditUsage: { week, used: 65 } }
  const snapshot = { channels: [], codexMode: 'subscription', quota }
  for (const rows of views({ snapshot })) {
    assert.deepEqual(rows.flatMap(row => row.creditUsage ?? []), [{ kind: 'account', week, used: 3.25, resetsAt: now + 10 }])
  }
  for (const patch of [{ signedOut: true }, { cached: true }, { checked: now - 241 }, { creditUsage: { week, used: 3, resetsAt: now } }]) {
    for (const rows of views({ snapshot: { ...snapshot, quota: { ...quota, accounts: [], ...patch } } })) assert(rows.every(r => !r.creditUsage))
  }
  for (const rows of views({ snapshot: { ...snapshot, quota: { ...quota, accounts: [], windows: [] } } })) assert.equal(rows[0].creditUsage.used, 65)
})

test('only a scoped account may retain an unexpired credit reading offline', () => {
  const cached = { id: 'codex', number: 2, checked: now - 300, current: false, cached: true,
    creditUsage: { week, used: 12, resetsAt: now + 60 }, windows: [] }
  const snapshot = { channels: [], quota: { checked: now, windows: [], accounts: [cached] } }
  for (const [row] of views({ snapshot })) {
    assert.equal(row.creditUsage.used, 12)
    assert.equal(row.cachedAt ?? row.checked, cached.checked)
  }
  delete cached.creditUsage.resetsAt
  for (const rows of views({ snapshot })) assert.equal(rows.length, 0)
})

test('wallet balances stay separate from spending caps even at zero or after the counter resets', () => {
  const quota = { checked: now, windows: [], creditUsage: { week, balance: 0, used: 35, limit: 30, resetsAt: now + 5 } }
  const snapshot = { channels: [], codexMode: 'subscription', quota }
  for (const [row] of views({ snapshot })) {
    assert.deepEqual(row.creditUsage, { kind: 'account', ...quota.creditUsage })
  }
  quota.creditUsage.resetsAt = now
  for (const [row] of views({ snapshot })) {
    assert.deepEqual(row.creditUsage, { kind: 'account', week, balance: 0 })
  }
  for (const patch of [{ signedOut: true }, { cached: true }, { checked: now - 241 }]) {
    for (const rows of views({ snapshot: { ...snapshot, quota: { ...quota, ...patch } } })) assert(rows.every(r => !r.creditUsage))
  }
  for (const rows of views({ snapshot: { ...snapshot, codexMode: 'api' } })) assert(rows.every(r => !r.creditUsage))
})

test('MiniMax wallet alone can appear without windows, never mixed with Codex, other clients, or cached accounts', () => {
  const agent = { id: 'minimax', name: 'MiniMax Code', creditUsage: { week, balance: 120.5 } }
  const quota = { checked: now, windows: [], installed: [agent, { id: 'other', name: 'Other', creditUsage: { week, balance: 500 } }] }
  const snapshot = { channels: [], quota }
  for (const rows of views({ snapshot })) {
    const result = rows.filter(r => r.creditUsage)
    assert.equal(result.length, 1)
    assert.equal(result[0].name, 'MiniMax Code')
    assert.deepEqual(result[0].creditUsage, { kind: 'account', week, balance: 120.5 })
  }
  for (const patch of [{ cached: true }, { checked: now - 241 }, { issue: 'login' }, { creditUsage: { week, balance: -2, used: '12', limit: Infinity } }]) {
    for (const rows of views({ snapshot: { channels: [], quota: { ...quota, installed: [{ ...agent, ...patch }] } } })) {
      assert(rows.every(r => !r.creditUsage))
    }
  }
})

test('MiniMax account readings replace installed values, one per subscription and independent of Codex sign-out', () => {
  const windows = [300, 10080].map(minutes => ({ minutes, remaining: 80, reset: now + 60 }))
  const active = { id: 'minimax', number: 1, current: true, multiple: true, plan: 'M Plan · Build', checked: now,
    windows, creditUsage: { week, used: 0, limit: 50, balance: 7 } }
  const prior = { ...active, number: 2, current: false, cached: true, windows: [],
    creditUsage: { week, used: 12, limit: 70, balance: 999, resetsAt: now + 60 } }
  const quota = { checked: now, windows: [], signedOut: true, creditUsage: { week, balance: 1000 }, accounts: [active, prior],
    installed: [{ id: 'minimax', name: 'MiniMax Code', windows, creditUsage: { week, balance: 900 } }] }
  for (const rows of views({ snapshot: { channels: [], quota } })) {
    const readings = rows.filter(r => r.creditUsage)
    assert.equal(readings.length, 2)
    assert.deepEqual(readings.find(r => r.accountNumber === 1).creditUsage, { kind: 'account', week, used: 0, limit: 50, balance: 7 })
    assert.deepEqual(readings.find(r => r.accountNumber === 2).creditUsage, { kind: 'account', week, used: 12, limit: 70, resetsAt: now + 60 })
  }
})

test('wallet changes are not displayed as consumption', () => {
  const verify = (reading, expected) => {
    const snapshot = { channels: [], quota: { checked: now, windows: [], creditUsage: reading } }
    for (const [row] of views({ snapshot })) assert.deepEqual(row.creditUsage, { kind: 'account', week, ...expected })
  }
  const wallet = { week, balance: 800 }
  for (const balanceChange of [45, -20.125]) {
    const reading = { ...wallet, balanceChange, changedAt: now - 1 }
    verify(reading, wallet)
  }
  verify({ week, used: 2, balanceChange: -4, changedAt: now }, { used: 2 })
  for (const changedAt of [undefined,now+1,now-86401,NaN]) verify({ ...wallet, balanceChange:-4, changedAt }, wallet)
  for (const balanceChange of [undefined,NaN,-Infinity,0,'-4']) verify({ ...wallet, balanceChange, changedAt:now }, wallet)
})

test('a new MiniMax balance can accompany older windows only for the current account', () => {
  const entry = { id: 'minimax', current: true, cached: true, number: 1, checked: now - 600, plan: 'M Plan · Build',
    windows: [{ minutes: 10080, remaining: 40, reset: now + 300 }], creditUsage: { week, balance: 800, checkedAt: now } }
  const snapshot = { channels: [], quota: { checked: now, windows: [], accounts: [entry] } }
  for (const [row] of views({ snapshot })) assert.equal(row.creditUsage.balance, 800)
  entry.current = false
  for (const [row] of views({ snapshot })) assert.deepEqual(row.creditUsage, { kind: 'account', week })
  entry.current = true
  entry.creditUsage.checkedAt = now - 241
  for (const [row] of views({ snapshot })) assert.equal(row.creditUsage, undefined)
})

test('MiniMax unexpired grants report actual zero and fractional spend outside weekly totals', () => {
  for (const [value, end, expected] of [[0, now+1, 0], [3.25, now+1, 3.25], [4, now, undefined], [-1, now+1, undefined]]) {
    const creditUsage = { balance: 800, activeGrantUsed: value, grantExpiresAt: end }
    const snapshot = { channels: [], quota: { checked: now, windows: [], installed: [{ id: 'minimax', name: 'MiniMax Code', creditUsage }] } }
    for (const rows of views({ snapshot })) {
      const reading = rows.find(row => row.creditUsage).creditUsage
      assert.equal(reading.activeGrantUsed, expected)
      assert.equal(reading.balance, 800)
      assert.equal(creditProgress(reading), undefined)
    }
  }
})
