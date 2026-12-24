import assert from 'node:assert/strict'
import test from 'node:test'
import { officialRelay, relayAddresses, relayLabel, relayPlatforms, unlimitedLabel } from '../src/lib/relayPlatforms.ts'
import { apiDeductions } from '../src/lib/billing.ts'
import { quotaRows, relayMeter } from '../src/lib/quota.ts'
import { appendReadings, balanceHistoryPrefix, decodeHistory, relayHistoryId, subscriptionReadings } from '../src/lib/quotaHistory.ts'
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
  for (const [platform, { name }] of Object.entries(relayPlatforms)) {
    const cfg = { ...config, accounts: [{ ...account, relay: { ...relay, platform } }] }
    assert.equal(apiDeductions(logs, cfg, now).size, 0)
    const [row] = quotaRows(undefined, [], logs, cfg, now)
    assert.equal(row.tokens, 7)
    assert.equal(row.quota.remaining, 0)
    assert.equal(row.quota.percent, 0)
    assert.equal(row.relay.platform, platform)
    assert.equal(quotaData(undefined,{},now,[],cfg,new Map()).rows[0].plan, name)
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

test('unlimited keys show a usage bar only when account remaining and used share a unit', () => {
  const unlimited = { ...relay, unit: 'USD', unlimited: true, remaining: null, limit: null, accountRemaining: 19.973468, accountUsed: 30.026532, accountUsedCredits: 15013266 }
  const [row] = quotaRows(undefined, [], [], { ...config, accounts: [{ ...account, relay: unlimited }] }, now)
  assert.equal(row.quota.remaining, 19.973468)
  assert.equal(row.quota.limit, 50)
  assert.equal(row.quota.percent, 19.973468 / 50 * 100)
  assert.equal(quotaData(undefined, {}, now, [], { ...config, accounts: [{ ...account, relay: unlimited }] }, new Map()).rows[0].percent, row.quota.percent)
  assert.equal(relayMeter({ ...unlimited, accountUsed: undefined }, now).percent, undefined)
  assert.equal(relayMeter({ ...unlimited, unit: 'credits', accountUsed: undefined, accountRemaining: 10, accountUsedCredits: 5 }, now).limit, 15)
  assert.equal(relayMeter({ ...relay, remaining: 8, limit: 20 }, now).percent, 40)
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

test('official profiles accept only canonical gateway URLs and approved path aliases', () => {
  for (const [id, url] of Object.entries(relayAddresses)) assert.equal(officialRelay(url), id)
  for (const path of ['', '/v1/', '/api', '/api/v1/']) assert.equal(officialRelay('https://openrouter.ai' + path), 'openrouter')
  for (const path of ['', '/v1/']) assert.equal(officialRelay('https://ai-gateway.vercel.sh' + path), 'vercel')
  for (const url of ['https://openrouter.ai.example.org', 'http://openrouter.ai/api/v1', 'https://ai-gateway.vercel.sh/api',
    'https://openrouter.ai:3000/v1', 'https://openrouter.ai/path', 'https://openrouter.ai?key=example']) {
    assert.equal(officialRelay(url), undefined)
  }
})

test('scope labels distinguish a key from shared funds and keep legacy snapshots readable', () => {
  assert.equal(unlimitedLabel('subscription', true), '订阅不限额')
  assert.equal(unlimitedLabel('key', true), '令牌不限额')
  assert.equal(unlimitedLabel(undefined, false), 'Unlimited key')
  assert.equal(relayLabel(relay, true), 'New API')
  assert.equal(relayLabel({ platform:'openrouter', scope:'key' }, true), 'OpenRouter · 密钥额度')
  assert.equal(relayLabel({ platform:'vercel', scope:'team' }, false), 'Vercel AI Gateway · Team balance')
  assert.equal(relayLabel({ platform:'sub2api', scope:'account' }, true), 'Sub2API · 账户余额')
  const cfg = { ...config, accounts: [{ ...account, relay: { ...relay, platform:'sub2api', scope:'subscription' } }] }
  assert.equal(quotaData(undefined,{},now,[],cfg,new Map()).rows[0].relayScope, 'subscription')
})

test('same Sub2API key cannot join wallet and subscription trends, older gateway histories keep their IDs', async () => {
  const args = ['account', 'https://relay.test/v1', 'private-key']
  const id = (platform, scope) => relayHistoryId(...args, { ...relay, platform, scope })
  const wallet = await id('sub2api', 'account')
  assert.notEqual(wallet, await id('sub2api', 'subscription'))
  assert.notEqual(wallet, await id('sub2api', 'key'))
  assert.doesNotMatch(wallet, /private-key/)
  const legacy = JSON.stringify([args[0], args[1], 'new-api', args[2]])
  assert.equal(await id('new-api', 'key'), await balanceHistoryPrefix(legacy) + relay.unit)
})

test('manual relay balances deduct local usage until a site reading replaces them', () => {
  const manual = { ...account, relayPlatform: 'new-api', relay: undefined }
  const cfg = { ...config, accounts: [manual] }
  assert.equal(apiDeductions([log], cfg, now).get(account.id).remaining, 13)
  assert.equal(apiDeductions([log], { ...cfg, accounts: [{ ...manual, relay }] }, now).size, 0)
})
