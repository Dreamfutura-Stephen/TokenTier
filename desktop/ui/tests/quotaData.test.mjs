import test from 'node:test'
import assert from 'node:assert/strict'
import { quotaData } from '../src/pages/Stats/quotaData.ts'

const now = 1800000000
const reset = now + 7200
const weekly = { minutes: 10080, remaining: 18, reset }
const short = { minutes: 300, remaining: 65, reset: now+4200 }
const snapshot = {
  channels: [{agentType:'claude', provider:'Anthropic', planType:'subscription', planLabel:'Claude Max'}],
  codexMode:'subscription', quota:{checked:now,plan:'ChatGPT Pro',windows:[weekly],installed:[
    {id:'codex',name:'Codex'}, {id:'minimax',name:'MiniMax Code',plan:'Explore',windows:[short,weekly]},
    {id:'mmx',name:'MiniMax CLI',windows:[short]}, {id:'workbuddy',name:'WorkBuddy'},
  ]},
}
const history = {'codex:10080':[[now-1800,28,reset],[now-900,23,reset]]}
const config = {accounts:[], assignments:[]}
const read = (s, h=history) => quotaData(s,h,now,[],config,new Map())

test('all measured sources and cycles appear, even before the latest observation is stored', () => {
  const {rows, unavailable} = read(snapshot)
  assert.deepEqual(rows.map(r=>r.id), ['codex:10080','minimax:300','minimax:10080','mmx:300','claude'])
  assert.deepEqual(rows.map(r=>r.current), [18,65,18,65,undefined])
  assert.deepEqual(rows.map(r=>r.plan), ['ChatGPT Pro','Explore','Explore',undefined,'Claude Max'])
  assert.equal(rows[0].forecast.depletion,now+3240)
  assert.equal(rows[1].forecast.state,'insufficient')
  assert.equal(rows[4].status,'missing')
  assert.deepEqual(unavailable,['WorkBuddy'])
  assert.equal(history['codex:10080'].length,2)
})

test('an interrupted refresh shows the previous reading as such and never estimates through reset', () => {
  const s = structuredClone(snapshot)
  s.quota.installed[1].windows = []
  s.quota.installed[1].issue = 'network'
  const {rows} = read(s, {'minimax:300':[[now-60,55,reset]],'minimax:10080':[[now-600,0,now-1]]})
  const prev=rows.find(r=>r.id==='minimax:300'), expired=rows.find(r=>r.id==='minimax:10080')
  assert.equal(prev.status,'last')
  assert.equal(prev.current,55)
  assert.equal(prev.checked,now-60)
  assert.equal(prev.issue,'network')
  assert.equal(prev.forecast,undefined)
  assert.equal(expired.status,'expired')
  assert.equal(expired.current,undefined)
  assert.equal(expired.points.at(-1)[1],0)
  assert.equal(expired.forecast,undefined)
})

test('configured subscriptions retain their units, while manual API snapshots stay separate', () => {
  const apikey = {id:1,name:'API',status:'ACTIVE',planType:'api'}
  const ch = {id:2,name:'Team',status:'ACTIVE',billingAccountId:'a',quotaUnit:'requests',quotaLimit:100,quotaUsed:30}
  const prefix = 'balance:'+'0'.repeat(32)+':'
  const {rows} = quotaData(undefined,{[prefix+'USD']:[[now-10,42,null]]},now,[apikey,ch],
    { ...config, accounts:[{id:'a',name:'Dev',mode:'subscription',plan:'Pro',rules:[]}] },new Map([[apikey,prefix]]))
  assert.equal(rows.length,2)
  assert.equal(rows[0].current,70)
  assert.equal(rows[0].unit,'requests')
  assert.equal(rows[0].percent,70)
  assert.equal(rows[0].forecast,undefined)
  assert.equal(rows[1].current,42)
  assert.equal(rows[1].unit,'USD')
  assert.equal(rows[1].subscription,false)
})

test('an API login does not re-activate cached Codex subscription limits', () => {
  const s = structuredClone(snapshot)
  s.codexMode = 'api'
  s.quota.plan = 'OpenAI API'
  const {rows} = read(s)
  assert.equal(rows.some(r=>r.id.startsWith('codex')),false)
  assert.equal(rows.filter(r=>r.name==='MiniMax Code').length,2)
})

test('a missing Grok Build CLI keeps the quota row and its reason', () => {
  const s = {channels:[],quota:{checked:now,windows:[],installed:[{id:'grokbuild',name:'Grok Build',issue:'client'}]}}
  const {rows, unavailable} = read(s,{})
  assert.equal(rows.length,1)
  assert.equal(rows[0].name,'Grok Build')
  assert.equal(rows[0].device,'grokbuild')
  assert.equal(rows[0].status,'missing')
  assert.equal(rows[0].issue,'client')
  assert.equal(rows[0].current,undefined)
  assert.deepEqual(unavailable,[])
})

test('a failed initial MiniMax lookup has a reason, never a made-up zero balance', () => {
  const s = {channels:[],quota:{checked:now,windows:[],installed:[{id:'minimax',name:'MiniMax Code',issue:'network'}]}}
  const {rows} = read(s,{})
  assert.equal(rows.length,1)
  assert.equal(rows[0].status,'missing')
  assert.equal(rows[0].issue,'network')
  assert.equal(rows[0].current,undefined)
  assert.equal(rows[0].forecast,undefined)
})

test('changing Pro tiers does not carry a previous quota or consumption rate into the new plan', () => {
  const s = structuredClone(snapshot)
  s.quota.plan = 'ChatGPT Pro 500'
  const prior = { 'codex:10080': [[now-1800,28,reset,100],[now-900,23,reset,100]] }
  const [row] = read(s, prior).rows
  assert.equal(row.plan, 'ChatGPT Pro 500')
  assert.equal(row.current, 18)
  assert.equal(row.forecast.state, 'insufficient')
  s.quota.windows = []
  const missing = read(s, prior).rows.find(r => r.id === 'codex:10080')
  assert.equal(missing.status, 'missing')
  assert.equal(missing.current, undefined)
})
