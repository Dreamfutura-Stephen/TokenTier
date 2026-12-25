import assert from 'node:assert/strict'
import test from 'node:test'
import { canQueryBalance, channelQuota, quotaRows } from '../src/lib/quota.ts'

const api = { id: 1, name: 'DeepSeek', status: 'ACTIVE', planType: 'api', baseUrl: 'https://api.deepseek.com/v1/', apiKey: 'fixture' }
const empty = { accounts: [], assignments: [] }
const now = 1_790_000_000
const snapshot = {
  channels: [{ agentType: 'codex', provider: 'openai', planType: 'subscription' }],
  codexMode: 'subscription',
  quota: { checked: now, windows: [
    { minutes: 300, remaining: 0, reset: now + 100 },
    { minutes: 10080, remaining: 30, reset: now + 2000 },
  ] },
}

test('only an active and unambiguous official API channel can request a balance', () => {
  for (const suffix of ['', '/', '/v1', '/beta/', '/anthropic']) {
    const ch = { ...api, baseUrl: 'https://api.deepseek.com' + suffix }
    assert.equal(canQueryBalance(ch, [ch]), true)
  }
  for (const props of [
    { baseUrl: 'https://api.deepseek.com.example.org/v1' }, { baseUrl: 'https://api.deepseek.com/v1?x' },
    { baseUrl: 'http://api.deepseek.com' }, { status: 'INACTIVE' }, { planType: 'codingplan' }, { apiKey: ' ' }, { apiKey: 'a b' },
  ]) {
    const ch = { ...api, ...props }
    assert.equal(canQueryBalance(ch, [ch]), false)
  }
  assert.equal(canQueryBalance(api, [api, api]), false)
})

test('balance, capacity and percentages distinguish zero, missing and expired readings', () => {
  assert.equal(channelQuota({ quotaUnit:'balance' }, now).remaining, undefined)
  assert.equal(channelQuota({ balance:0, balanceLimit:100 }, now).percent, 0)
  assert.equal(channelQuota({ balance:42 }, now).percent, undefined)
  assert.equal(channelQuota({ quotaUnit:'credits', quotaUsed:1, quotaLimit:4 }, now).remaining, 3)
  assert.equal(channelQuota({ quotaUnit:'tokens', quotaUsed:5, quotaLimit:4 }, now).remaining, 0)
  assert.equal(channelQuota({ quotaUnit:'requests', quotaLimit:50 }, now).remaining, undefined)
  assert.equal(channelQuota({ quotaUnit:'percent', usedPercent:12 }, now).percent, 88)
  const expired = channelQuota({ balance:12, expiresAt:'2025-10-03' }, now)
  assert.equal(expired.expired, true)
  assert.equal(expired.remaining, undefined)
})

test('show multiple Codex limits once per account and never guess API spend from DeepSeek Harness', () => {
  const local = { agentType:'codex', provider:'OpenAI', planType:'subscription', totalTokens:140 }
  const logs = [local, { ...local, totalTokens:60 }, { ...local, usageAvailable:false },
    { agentType:'dsh', provider:'deepseek', totalTokens:80 }]
  const placeholder = { id: 1, status:'ACTIVE', name:'OpenAI 官方', baseUrl:'', apiKey:'' }
  const rows = quotaRows(snapshot, [placeholder], logs, empty, now)
  assert.equal(rows.length, 2)
  assert.equal(rows[1].name, 'DeepSeek Harness')
  assert.equal(rows[1].mode, 'unknown')
  assert.equal(rows[1].tokens, 80)
  assert.equal(rows[1].quota, undefined)
  assert.equal(rows[0].mode, 'subscription')
  assert.equal(rows[0].tokens, 200)
  assert.deepEqual(rows[0].windows.map(w => w.remaining), [0,30])
  assert.equal(quotaRows(snapshot, [], logs, empty, now + 241)[0].windows.length, 0)
})

test('combine an explicit billing account and its channel without repeating usage, never apply monthly fees or exchange rates to balances', () => {
  const channels = [{ ...api, billingAccountId:'a' }]
  const config = { accounts:[{id:'a', mode:'api', name:'Office', rules:[{ paid:'100', credited:'300', from:1 }] },
    {id:'b',mode:'subscription',name:'Pro',monthly:'20',rules:[]}],
    assignments:[{ agentType:'dsh', from:1, accountId:'a' }] }
  const logs = [{ agentType:'dsh',timestampSecs:20,provider:'deepseek',totalTokens:500 }]
  const rows = quotaRows(undefined, channels, logs, config, now)
  assert.equal(rows.length, 2)
  const row = rows.find(r => r.mode === 'api')
  assert.equal(row.tokens, 500)
  assert.equal(row.channel.id, 1)
  assert.equal(row.quota.remaining, undefined)
  assert.equal(rows.find(r => r.mode === 'subscription').tokens, undefined)
  const shared = quotaRows(undefined, [...channels, { ...channels[0], id: 2 }], logs, config, now)
  assert.equal(shared.filter(r => r.tokens != null).length, 1)
})

test('installed tools appear without a gateway and do not imply a subscription or zero credits', () => {
  const device = { channels: [], quota: { checked: now, windows: [], installed: [
    { id: 'minimax', name: 'MiniMax Code' }, { id: 'workbuddy', name: 'WorkBuddy' },
    { id: 'codebuddy', name: 'CodeBuddy CN' }, { id: 'minimax', name: 'MiniMax Code' },
  ] } }
  const logs = [{ agentType: 'minimax', provider: 'minimax', totalTokens: 140 }]
  const rows = quotaRows(device, [], logs, empty, now)
  assert.deepEqual(rows.map(r => r.name), ['MiniMax Code', 'WorkBuddy', 'CodeBuddy CN'])
  assert.equal(rows[0].tokens, 140)
  assert.equal(rows[1].tokens, undefined)
  assert.ok(rows.every(r => r.mode === 'unknown' && !r.quota && !r.windows?.length))
})

test('mmx limits stay separate from MiniMax Code and do not revive expired or invalid windows', () => {
  const device = { ...snapshot, quota: { ...snapshot.quota, installed: [
    { id: 'codex', name: 'Codex' }, { id: 'minimax', name: 'MiniMax Code' },
    { id: 'mmx', name: 'MiniMax Token Plan · mmx', windows: [
      { minutes: 300, remaining: 0, reset: now + 20 }, { minutes: 60, remaining: 300 },
      { minutes: 10080, remaining: 12, reset: now - 1 },
    ] },
  ] } }
  const rows = quotaRows(device, [], [], empty, now)
  assert.equal(rows.length, 3)
  assert.deepEqual(rows.find(r => r.name === 'Codex').windows.map(w => w.remaining), [0, 30])
  assert.equal(rows.find(r => r.name === 'MiniMax Code').windows, undefined)
  assert.deepEqual(rows.find(r => r.name.includes('mmx')).windows.map(w => w.remaining), [0])
  for (const time of [now - 1, now + 241]) {
    assert.ok(quotaRows(device, [], [], empty, time).every(r => !r.windows?.length))
  }
})

test('Codex readings without a plan flag stay visible outside the unmetered device list', () => {
  const rows = quotaRows({ channels: [], quota: { ...snapshot.quota, installed: [{ id: 'codex', name: 'Codex' }] } }, [], [], empty, now)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].device, undefined)
  assert.equal(rows[0].windows.length, 2)
})

const mini = { agentType: 'minimax', provider: 'minimax', totalTokens: 140 }
const limits = [
  { minutes: 300, remaining: 0, reset: now + 60 },
  { minutes: 10080, remaining: 72, reset: now + 3600 },
]
const desktop = { channels: [], quota: { checked: now, windows: [], installed: [
  { id: 'minimax', name: 'MiniMax Code', windows: limits },
  { id: 'mmx', name: 'MiniMax CLI', windows: [{ minutes: 300, remaining: 44 }] },
] } }

test('today’s API and unattributed usage cannot hide MiniMax Code limits or be billed to its subscription', () => {
  const logs = [mini, { ...mini, planType: 'api', totalTokens: 6 }]
  const rows = quotaRows(desktop, [], logs, empty, now)
  const plan = rows.find(row => row.device === 'minimax' && row.mode === 'subscription')
  assert.deepEqual(plan?.windows, limits)
  assert.equal(plan.tokens, undefined)
  assert.equal(rows.find(row => row.device === 'mmx').windows[0].remaining, 44)
  assert.deepEqual(rows.filter(row => row.tokens != null).map(r => [r.mode, r.tokens, r.windows]),
    [['unknown', 140, undefined], ['api', 6, undefined]])
  const afterReset = quotaRows(desktop, [], logs, empty, now + 60)
  assert.deepEqual(afterReset.find(r => r.device === 'minimax').windows, [limits[1]])
  assert.ok(quotaRows(desktop, [], logs, empty, now + 241).every(r => !r.windows?.length))
})

test('match only a unique local subscription independently of provider row order', () => {
  const paid = { ...mini, planType: 'subscription' }
  const calls = [paid, { ...paid, provider: 'MINIMAX' }, mini]
  for (const logs of [calls, [...calls].reverse()]) {
    const rows = quotaRows(desktop, [], logs, empty, now)
    assert.equal(rows.length, 3)
    const plan = rows.find(row => row.device === 'minimax')
    assert.deepEqual(plan?.windows, limits)
    assert.equal(plan.tokens, 280)
    assert.equal(rows.find(r => r.mode === 'unknown').tokens, 140)
  }
  const ambiguous = quotaRows(desktop, [], [paid, { ...paid, provider: 'other' }], empty, now)
  assert.deepEqual(ambiguous.find(r => r.device === 'minimax').windows, limits)
  assert.ok(ambiguous.filter(r => r.windows?.length).every(r => r.tokens == null))
})

test('show observed MiniMax Code device usage beside its two windows once, without assigning a bill', () => {
  const logs = [{ ...mini, eventId: 'minimax:a' }, { ...mini, eventId: 'minimax:b' }]
  const rows = quotaRows(desktop, [], logs, empty, now)
  const matches = rows.filter(r => r.name === 'MiniMax Code')
  assert.equal(matches.length, 1)
  assert.deepEqual(matches[0].windows, limits)
  assert.equal(matches[0].deviceTokens, 280)
  assert.equal(matches[0].tokens, undefined)
  assert.equal(logs[0].planType, undefined)
  for (const extra of [{ ...mini, eventId: 'other:a' }, { ...mini, planType: 'api', eventId: 'minimax:c' }]) {
    const mixed = quotaRows(desktop, [], [...logs, extra], empty, now)
    assert.ok(mixed.every(r => r.deviceTokens == null))
    assert.equal(mixed.reduce((sum,r) => sum + (r.tokens ?? 0), 0), 420)
  }
})

test('Grok Build remaining quota uses the CLI window and keeps a missing CLI visible', () => {
  const grok = { channels: [], quota: { checked: now, windows: [], installed: [
    { id: 'grokbuild', name: 'Grok Build', plan: 'Premium', checked: now,
      windows: [{ minutes: 10080, remaining: 58, reset: now + 400 }] },
  ] } }
  const [row] = quotaRows(grok, [], [], empty, now)
  assert.equal(row.name, 'Grok Build')
  assert.equal(row.windows[0].remaining, 58)
  const missing = quotaRows({ channels: [], quota: { checked: now, windows: [],
    installed: [{ id: 'grokbuild', name: 'Grok Build', issue: 'client' }] } }, [], [], empty, now)
  assert.equal(missing[0].issue, 'client')
  const fork = quotaRows({ channels: [], quota: { checked: now, windows: [],
    installed: [{ id: 'grokbuild', name: 'Grok Build', issue: 'fork' }] } }, [], [], empty, now)
  assert.equal(fork[0].issue, 'fork')
})

test('MiniMax failure, loading, reset and a true zero have distinct states', () => {
  const snapshotFor = (issue, checked = now) => ({ channels: [], quota: { checked, windows: [],
    installed: [{id: 'minimax', name: 'MiniMax Code', issue}] } })
  for (const issue of ['client','login','incompatible','failed','network','noLimit']) {
    const [row] = quotaRows(snapshotFor(issue), [], [mini], empty, now)
    assert.equal(row.issue, issue)
    assert.equal(row.tokens, 140)
    assert.ok(!row.windows?.length)
  }
  assert.equal(quotaRows(snapshotFor(undefined, 0), [], [], empty, now)[0].issue, 'loading')
  assert.equal(quotaRows(desktop, [], [], empty, now + 241)[0].issue, 'expired')
  assert.equal(quotaRows(desktop, [], [], empty, now)[0].windows[0].remaining, 0)
})

test('the current Codex tier alone owns the quota windows after a plan change', () => {
  const device = { ...snapshot, quota: { ...snapshot.quota, plan: 'ChatGPT Pro 200' } }
  const logs = [100, 200, 500].map(tier => ({
    agentType: 'codex', provider: 'OpenAI', planType: 'subscription', planLabel: 'ChatGPT Pro ' + tier, totalTokens: tier,
  }))
  const rows = quotaRows(device, [], logs, empty, now)
  assert.equal(rows.length, 3)
  for (const log of logs) {
    const row = rows.find(r => r.detail === log.planLabel)
    assert.equal(row.tokens, log.totalTokens)
    assert.equal(row.windows?.length ?? 0, log.totalTokens === 200 ? 2 : 0)
  }
  const api = quotaRows({ ...device, codexMode: 'api' }, [], [], empty, now)
  assert.equal(api[0].detail, 'OpenAI')
  assert.equal(api[0].windows.length, 0)
})
