import assert from 'node:assert/strict'
import test from 'node:test'
import { apiDeductions } from '../src/lib/billing.ts'
import { quotaRows } from '../src/lib/quota.ts'
import { appendReadings, balanceHistoryPrefix, decodeHistory, subscriptionReadings } from '../src/lib/quotaHistory.ts'
import { quotaData } from '../src/pages/Stats/quotaData.ts'
import { agentSubscription } from '../src/pages/Agents/agentSubscription.ts'

const now = 1_800_000_000
const historyId = 'balance:' + 'a'.repeat(32) + ':credits'
const relay = { platform: 'new-api', checked: now-10, historyId, remaining: 0, unit: 'credits', limit: 20, unlimited: false }
const account = { id: 'acct', name: 'Relay', mode: 'api', rules: [], relay,
  apiQuota: { remaining: 20, unit: 'tokens' }, apiQuotaFrom: now-500 }
const config = { accounts: [account], assignments: [] }
const log = { eventId: 'magpie:42', status: '200', sources: ['local','magpie','cc_switch'],
  timestampSecs: now-50, agentType:'codex', billingAccountId:'acct', totalTokens: 7 }

test('a relay snapshot never creates calls or reapplies a merged debit, even on repeated checks', () => {
  const logs = [log]
  for (const platform of ['one-api','new-api']) {
    const cfg = { ...config, accounts: [{ ...account, relay: { ...relay, platform } }] }
    assert.equal(apiDeductions(logs, cfg, now).size, 0)
    const [row] = quotaRows(undefined, [], logs, cfg, now)
    assert.equal(row.tokens, 7)
    assert.equal(row.quota.remaining, 0)
    assert.equal(row.quota.percent, 0)
    assert.equal(row.relay.platform, platform)
    assert.equal(quotaRows(undefined, [], [], cfg, now)[0].tokens, undefined)
  }
  const manual = { ...config, accounts: [{...account, relay: undefined}] }
  assert.equal(apiDeductions([log,log], manual, now).get('acct').remaining, 13)
  assert.equal(account.apiQuota.remaining, 20)
})

test('balance series separate keys and keep credits, unlimited keys and expiry distinct', async () => {
  const prefix = await balanceHistoryPrefix('testkey1')
  assert.notEqual(prefix, await balanceHistoryPrefix('testkey2'))
  assert.doesNotMatch(prefix, /testkey/)
  const reading = { id: historyId, point: [now-10,0,null] }
  const history = appendReadings({}, [reading,reading], now)
  assert.deepEqual(decodeHistory(JSON.stringify(history)),history)
  const read = changes => quotaData(undefined,history,now,[],{
    ...config, accounts: [{...account, relay:{...relay,...changes}}],
  },new Map()).rows[0]
  assert.equal(read({}).points.length,1)
  assert.equal(read({}).current,0)
  assert.equal(read({expiresAt:now}).status,'expired')
  assert.equal(read({expiresAt:now}).current,undefined)
  assert.equal(read({unlimited:true}).unlimited,true)
  assert.equal(read({unlimited:true}).current,undefined)
})

test('a cold start and offline refresh preserve source timestamps without generating new samples', () => {
  const codexChecked = now - 4000
  const mini = { id:'minimax', name:'MiniMax Code', cached:true, checked:now-1800, plan:'MiniMax Build',
    windows:[{minutes:300,remaining:92,reset:now+100},{minutes:10080,remaining:41,reset:now+900}] }
  for (const checked of [0, now]) {
    const snapshot = { channels:[], quota:{checked,cached:true,codexChecked,plan:'ChatGPT Pro',
      windows:[{minutes:10080,remaining:0,reset:now+400}],installed:[mini]} }
    assert.deepEqual(subscriptionReadings(snapshot,now),[])
    const table = quotaRows(snapshot,[],[],{accounts:[],assignments:[]},now)
    assert.deepEqual(table.map(r=>r.cachedAt),[codexChecked,mini.checked])
    assert.deepEqual(table.map(r=>r.mode),['subscription','subscription'])
    assert.equal(agentSubscription('codex_desktop',snapshot,now).cachedAt,codexChecked)
    assert.equal(agentSubscription('minimax',snapshot,now).cachedAt,mini.checked)
    const rows = quotaData(snapshot,{},now,[],{accounts:[],assignments:[]},new Map()).rows
    assert.deepEqual(rows.map(r=>r.current),[0,92,41])
    assert.ok(rows.every(r=>r.status==='last' && !r.forecast && r.checked < now))
    assert.deepEqual(subscriptionReadings(snapshot,now+400,true).map(r=>r.id),['minimax:10080'])
    assert.deepEqual(subscriptionReadings(snapshot,now+901,true),[])
  }
})

test('signed-out sources retain historical charts but not an active balance', () => {
  const history = { 'codex:10080': [[now-5,45,now+500]], 'minimax:300': [[now-5,31,now+500]] }
  const snapshot = { channels:[],quota:{checked:now,signedOut:true,windows:[],
    installed:[{id:'minimax',name:'MiniMax Code',issue:'login'}]} }
  const { rows } = quotaData(snapshot,history,now,[],{accounts:[],assignments:[]},new Map())
  assert.equal(rows.length,2)
  assert.ok(rows.every(r=>r.current === undefined && r.status === 'missing' && r.points.length===1))
})
