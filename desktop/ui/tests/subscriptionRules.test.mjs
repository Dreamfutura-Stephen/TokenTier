import assert from 'node:assert/strict'
import test from 'node:test'
import { applyLocalConfig } from '../src/lib/localChannels.ts'
import { resolveBilling } from '../src/lib/billing.ts'
import { createUsagePlanResolver } from '../src/lib/usagePlan.ts'
import { usageSeries } from '../src/lib/usageSeries.ts'
import { monthlyRate } from '../src/lib/pricing/subscriptions.ts'
import { quotaCycle } from '../src/lib/subscriptionRules.ts'

const now = 1_800_000_000
const weekly = { minutes:10080, remaining:40, reset:now + 3600 }
const short = { minutes:300, remaining:100, reset:now + 600 }
const account = { id:'minimax', number:1, current:true, multiple:false, checked:now,
  plan:'M Plan · Build', windows:[weekly, short] }
const snapshot = { channels:[], quota:{ checked:now, accounts:[account], windows:[] } }
const log = { eventId:'minimax:1', agentType:'minimax', provider:'minimax', timestampSecs:now-7200,
  model:'MiniMax-M4', totalTokens:50 }
const config = { accounts:[], assignments:[] }
const resolve = createUsagePlanResolver(config)
const read = (extra, patch, at=now) => applyLocalConfig([{...log,...extra}],
  {...snapshot, quota:{...snapshot.quota,accounts:[{...account,...patch}]}},at)[0]

test('MiniMax native legacy usage gets a display-only plan and its applicable quota windows', () => {
  for (const model of ['MiniMax-M4','minimax/DeepSeek-Flash','DeepSeek-V4.1-Flash-1017','MiniMax-H3-Video']) {
    const row = read({model},{windows:[weekly,{...short,remaining:0}]})
    const plan = resolve(row)
    assert.equal(plan.name,'MiniMax Build')
    assert.equal(plan.inferred,true)
    assert.equal(plan.cycle,'weekly')
    assert.equal(resolveBilling(row,config).mode,'unknown')
    assert.equal(row.subscriptionNumber,undefined)
    const series = usageSeries([row], config, x=>x,true,key=>key)
    assert.match(series.label(series.modelKey(row)), /MiniMax Build.*inferred.*weekly/)
  }
  const m3 = {model:'MiniMax-M3.1-Flash'}
  assert.equal(resolve(read(m3)).cycle,'fiveWeekly')
  assert.equal(resolve(read(m3,{windows:[weekly]})).kind,'unknown')
  assert.equal(resolve(read(m3,{windows:[weekly],plan:'M Plan · Scale'})).cycle,'weekly')
  assert.equal(resolve(read({...m3,timestampSecs:now-20000})).kind,'unknown')
  const installed = {...snapshot,quota:{checked:now,installed:[account]}}
  assert.equal(resolve(applyLocalConfig([log],installed)[0]).inferred,true)
})

test('inference never outranks a known route or handles ambiguous, expired or exhausted windows', () => {
  for (const patch of [{provider:'deepseek'}, {agentType:'claude'}, {model:'MiniMax-M4-new'}, {planType:'api'},
    {routeAccount:'test'}, {billingAccountId:'test'}, {sources:['local','magpie']}, {sources:['cc_switch']},
    {timestampSecs:now-604800},{timestampSecs:now+1},{debit:'1'},{billedAmount:'0'},{eventId:'api:1'},
    {excludedReason:'failed'},{media:{}},{planLabel:'other'}]) {
    assert.equal(read(patch).inferredPlan,undefined,JSON.stringify(patch))
  }
  for (const patch of [{multiple:true},{current:false},{cached:true},{expiresAt:now},{plan:'Token Plan · Plus'},
    {windows:[short]},{windows:[{...weekly,remaining:0}]},{windows:[{...weekly,reset:now}]}]) {
    assert.equal(read({},patch).inferredPlan,undefined,JSON.stringify(patch))
  }
  assert.equal(read({}, {}, now+241).inferredPlan,undefined)
  const api = {agentType:'minimax',provider:'minimax',planType:'api'}
  assert.equal(applyLocalConfig([log],{...snapshot,channels:[api]})[0].inferredPlan,undefined)
  const two = {...snapshot,quota:{...snapshot.quota, accounts:[account,{...account,number:2}]}}
  assert.equal(applyLocalConfig([log],two)[0].inferredPlan,undefined)
  const manual = {accounts:[{id:'a',mode:'api',rules:[],name:'A'}],assignments:[{eventId:log.eventId,accountId:'a'}]}
  assert.equal(createUsagePlanResolver(manual)(read({})).kind,'official')
})

test('observed and inferred calls stay distinct, including when mixed with API or direct DeepSeek', () => {
  const logged = {...snapshot,quota:{...snapshot.quota,accountPeriods:[
    {id:'minimax',number:1,start:log.timestampSecs,end:log.timestampSecs+10}]}}
  const rows = applyLocalConfig([log,{...log,timestampSecs:now},{...log,planType:'api'},{...log,provider:'deepseek'}],logged)
  assert.equal(rows[0].subscriptionNumber,1)
  assert.equal(resolve(rows[0]).cycle,'weekly')
  assert.ok(!resolve(rows[0]).inferred)
  assert.equal(new Set(rows.map(x=>resolve(x).id)).size,4)
  assert.equal(resolve(rows[2]).kind,'official')
  assert.equal(resolve(rows[3]).kind,'unknown')
})

test('documented product editions determine limits only on subscription routes', () => {
  for (const [label, expected] of [
    ['ChatGPT Plus','fiveWeekly'],['ChatGPT Business Standard','fiveWeekly'],['ChatGPT Business Premium','weekly'],
    ['ChatGPT Pro 100','weekly'],['ChatGPT Pro 200','weekly'],['ChatGPT Pro 500','weekly'],
    ['Claude Max 5x','fiveWeekly'],['Claude Ultra','weekly'],['Kimi Code Plus','fiveMonthly'],
    ['ChatGPT Go','monthly'],['Kimi Allegro','fiveMonthly'],['GLM Coding Plan Pro','fiveWeekly'],
    ['Qwen Coding Plan Lite','fiveWeeklyMonthly'],['Alibaba Cloud Token Plan','monthly'],
    ['Gemini Code Assist Enterprise','daily'],['Kimi Go',undefined],['Pro',undefined],['Google AI Pro',undefined],
  ]) {
    assert.equal(quotaCycle(label,'gpt'),expected,label)
    assert.equal(resolve({...log,planType:'api',planLabel:label}).cycle,undefined)
  }
  assert.equal(quotaCycle('Claude Max 20x','claude-fable-5'),'fiveWeeklyFable')
  assert.equal(monthlyRate('ChatGPT Pro','codex'),undefined)
  assert.equal(resolve({...log,agentType:'codex',planType:'subscription',planLabel:'ChatGPT Pro 200'}).name,'ChatGPT Pro 200')
})

test('user-entered plans retain their correct edition and grouped labels', () => {
  const bound = (plan, monthly, currency) => createUsagePlanResolver({
    accounts:[{id:'a',mode:'subscription',name:plan,plan,monthly,currency}], assignments:[]
  })({...log, billingAccountId:'a'})
  for (const monthly of ['100','200','500']) {
    assert.equal(bound('ChatGPT Pro', monthly,'USD').name,'ChatGPT Pro '+monthly)
  }
  assert.equal(bound('ChatGPT Pro','200','CNY').name,'ChatGPT Pro')
  assert.equal(bound('Alibaba Cloud Token Plan Personal').cycle,'monthly')
  assert.equal(bound('Kimi Code Pro').cycle,'fiveMonthly')
  const claude = {agentType:'claude',provider:'anthropic',planType:'subscription',planLabel:'Claude Max 5x',since:now-10}
  const call = {timestampSecs:now,agentType:'claude',provider:'anthropic',model:'claude-fable-5'}
  const result = applyLocalConfig([call,{...call,timestampSecs:now-30},{...call,sources:['local','magpie']}],{...snapshot,channels:[claude]})
  assert.deepEqual(result.map(x=>resolve(x).cycle),['fiveWeeklyFable',undefined,undefined])
})
