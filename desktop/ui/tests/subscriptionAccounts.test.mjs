import test from 'node:test'
import assert from 'node:assert/strict'
import { accountLabel, applyLocalConfig } from '../src/lib/localChannels.ts'
import { appendReadings, decodeHistory, subscriptionReadings } from '../src/lib/quotaHistory.ts'
import { groupSubscriptions, quotaData } from '../src/pages/Stats/quotaData.ts'
import { agentSubscription } from '../src/pages/Agents/agentSubscription.ts'
import { quotaRows } from '../src/lib/quota.ts'
import { planCosts } from '../src/pages/Stats/planCosts.ts'
import { createUsagePlanResolver } from '../src/lib/usagePlan.ts'

const now = 1800000000
const config = { accounts: [], assignments: [] }
const quota = (remaining, minutes = 300) => ({ remaining, minutes, reset: now + 3600 })
const plan = 'ChatGPT Pro 200'
const one = { id: 'codex', number: 1, key: '0123456789abcdef', multiple: true, current: false, cached: true, checked: now - 600, plan, windows: [quota(44), quota(62,10080)] }
const two = { ...one, number: 2, key: 'abcdef0123456789', current: true, cached: false, checked: now, windows: [quota(0), quota(77,10080)] }
const snapshot = { channels: [], codexMode: 'subscription', quota: {
  checked: now, windows: two.windows, plan, accounts: [one, two],
  accountPeriods: [{ id: 'codex', number: 1, start: now - 900, end: now - 600 }, { id: 'codex', number: 2, start: now - 300, end: now }],
} }
const log = { model:'gpt-4o', timestampSecs: now, agentType: 'codex', provider: 'OpenAI', planType: 'subscription', planLabel: plan, totalTokens: 10 }

test('different logins with the same Pro tier keep separate histories, forecasts and windows', () => {
  const measurements = subscriptionReadings(snapshot, now)
  assert.deepEqual(measurements.map(m => m.id), ['codex@2-abcdef0123456789:300','codex@2-abcdef0123456789:10080'])
  assert.equal(measurements[0].point[3], 200)
  const previous = { 'codex:300': [[now-1800,90,now+3600,200]], 'codex@2-aabbccddeeff0011:300': [[now-1800,55,now+3600,200]] }
  const history = appendReadings(previous, subscriptionReadings(snapshot, now, true), now)
  assert.deepEqual(decodeHistory(JSON.stringify(history)), history)
  const { rows } = quotaData(snapshot, history, now, [], config, new Map())
  const groups = groupSubscriptions(rows)
  assert.equal(groups.length, 2)
  assert.deepEqual(groups.map(group => group.map(row => row.current)), [[44,62],[0,77]])
  assert.deepEqual(groups.map(group => group[0].accountNumber), [1,2])
  assert.deepEqual(groups.map(group => group[0].status), ['last','live'])
  assert.equal(groups[0][0].forecast, undefined)
  assert.ok(rows.every(row => row.points.length === 1))
  const active = agentSubscription('codex', snapshot, now)
  assert.equal(active.accountNumber, 2)
  assert.deepEqual(active.windows, two.windows)
})

test('only matching observed periods label a subscription and totals are not copied between accounts', () => {
  const rows = [log, {...log,timestampSecs:now-600,totalTokens:20}, {...log,timestampSecs:now-500,totalTokens:30}]
  const logs = applyLocalConfig(rows, snapshot)
  assert.deepEqual(logs.map(item => item.subscriptionNumber), [2,1,null])
  assert.ok(logs.every(item => item.planLabel === plan))
  const plans = logs.map(createUsagePlanResolver(config))
  assert.equal(new Set(plans.map(p => p.id)).size, 3)
  assert.match(plans[0].name, /#2/)
  assert.deepEqual(logs.map(createUsagePlanResolver(config,true)).map(p => p.name),
    ['ChatGPT Pro 200（2号）', 'ChatGPT Pro 200（1号）', 'ChatGPT Pro 200（未归属）'])
  const quotas = quotaRows(snapshot, [], logs, config, now)
  assert.equal(quotas.length, 3)
  assert.deepEqual(quotas.map(row => [row.accountNumber, row.tokens, row.windows?.[0].remaining]), [[1,20,44],[2,10,0],[null,30,undefined]])
  const other = [{...log,planType:'api'}, {...log,routeAccount:'test'}, {...log,provider:'Other'}, {...log,billingAccountId:'manual'}, {...log,sources:['magpie']}]
  assert.deepEqual(applyLocalConfig(other, snapshot), other)
})

test('identical plan names price each verified account once, without adding a fee for unmatched calls', () => {
  const logs = applyLocalConfig([log, log, {...log,timestampSecs:now-600}, {...log,timestampSecs:now-500}], snapshot)
  const costs = planCosts(logs, {start:'2027-01-01',end:'2027-01-31'}, config, new Date(now*1000), snapshot)
  assert.equal(costs.subscriptions.length, 2)
  assert.equal(costs.total.USD, 400)
  assert.equal(costs.excluded, 1)
  assert.deepEqual(costs.subscriptions.map(s => s.calls), [2,1])
  assert.equal(new Set(costs.subscriptions.map(s => s.name)).size,2)
})

test('ambiguous periods, expired caches and a conflicting tier never borrow another login', () => {
  const data = structuredClone(snapshot)
  data.quota.accountPeriods[0].end = now
  const rows = applyLocalConfig([log,{...log,timestampSecs:now-900,planLabel:'ChatGPT Plus'}],data)
  assert.deepEqual(rows.map(l => l.subscriptionNumber), [null,null])
  const history = appendReadings({}, subscriptionReadings(snapshot, now, true), now)
  data.quota.accounts[0].windows = []
  data.quota.accounts[1].windows = []
  assert.equal(quotaRows(data,[],[],config,now).length,1)
  const expired = applyLocalConfig([{...log, timestampSecs: now - 900}], data)
  assert.equal(quotaRows(data,[],expired,config,now).find(r => r.tokens)?.accountNumber,1)
  const cached = quotaData(data,history,now,[],config,new Map()).rows
  assert.equal(cached.length, 2)
  assert.ok(cached.every(r => r.id.startsWith('codex@2-') && r.accountNumber === undefined && r.status === 'last'))
})

test('single numbered login uses its own history without displaying an ordinal', () => {
  const data = structuredClone(snapshot)
  data.quota.accounts = [{ ...two, multiple:false }]
  const [row] = quotaRows(data, [], applyLocalConfig([log], data), config, now)
  assert.equal(row.tokens, 10)
  assert.equal(row.accountNumber, undefined)
  assert.equal(createUsagePlanResolver(config)(applyLocalConfig([log],data)[0]).name, plan)
  assert.equal(subscriptionReadings(data,now)[0].id,'codex@2-abcdef0123456789:300')
})

test('MiniMax usage retains its own region and independent subscription price', () => {
  const data = structuredClone(snapshot)
  const tier = 'M Plan · Build'
  data.quota.accounts = [one, two].map(a => ({...a, id:'minimax', plan:tier, region:a.current ? 'cn' : 'en'}))
  data.quota.accountPeriods = data.quota.accountPeriods.map(p => ({...p,id:'minimax'}))
  const minimax = {...log, eventId:'minimax:1', model:'MiniMax-M4', agentType:'minimax', provider:'minimax', planType:undefined, planLabel:undefined}
  const logs = applyLocalConfig([minimax, {...minimax,timestampSecs:now-600}], data)
  assert.deepEqual(logs.map(item => item.subscriptionNumber), [2,1])
  const costs = planCosts(logs, {start:'2027-01-01',end:'2027-01-31'}, config, new Date(now*1000), data)
  assert.deepEqual(costs.total, { CNY:469, USD:132 })
  const rows = quotaRows(data, [], logs, config, now).filter(r => r.detail === tier)
  assert.deepEqual(rows.map(row => [row.accountNumber,row.tokens]), [[1,10],[2,10]])
})

test('quota labels use the safe prefix, keep numbers for collisions and never show a raw email', () => {
  const data = structuredClone(snapshot)
  const [a,b] = data.quota.accounts
  a.maskedName = 'amy***'
  b.maskedName = 'ken***'
  const labels = () => quotaRows(data, [], applyLocalConfig([log], data), config, now)
    .map(r => accountLabel(r.detail, r.accountNumber, true, r.maskedName))
  assert.deepEqual(labels(), [plan + '（amy***）', plan + '（ken***）'])
  assert.equal(agentSubscription('codex', data, now).maskedName, 'ken***')
  b.maskedName = a.maskedName
  assert.deepEqual(labels(), [plan + '（amy*** · 1号）', plan + '（amy*** · 2号）'])
  a.maskedName = 'private@example.com'
  delete b.maskedName
  assert.deepEqual(labels(), [plan + '（1号）', plan + '（2号）'])
})

test('only visible distinct subscription accounts of the same provider reveal a hint', () => {
  const data = structuredClone(snapshot)
  const [old, current] = data.quota.accounts
  old.windows = [{ ...quota(20), reset: now }]
  old.maskedName = current.maskedName = 'amy***'
  data.quota.accounts.push({ ...current, id: 'minimax', number: 1, plan: 'M Plan · Build' })
  const views = () => [
    quotaRows(data, [], applyLocalConfig([log], data), config, now),
    quotaData(data, {}, now, [], config, new Map()).rows,
    [agentSubscription('codex', data, now)],
  ]
  for (const mask of ['amy***', undefined]) {
    current.maskedName = mask
    for (const rows of views()) {
      assert.ok(rows.length)
      assert.ok(rows.every(row => row.maskedName === undefined && row.accountNumber === undefined))
    }
  }
  current.maskedName = 'amy***'
  data.quota.accounts.push({ ...old, number: 3, windows: [quota(50)], maskedName: 'pat***' })
  for (const rows of views()) {
    assert.ok(rows.some(row => row.maskedName === 'amy***'))
    assert.ok(rows.every(row => row.accountNumber === undefined))
  }
})

test('one local Pro fee covers numbered and merged subscription records in either order', () => {
  const data = structuredClone(snapshot)
  data.quota.accounts = [{...two, multiple:false}]
  data.quota.accountPeriods = data.quota.accountPeriods.slice(1)
  const rows = applyLocalConfig([log, {...log, sources:['local','magpie'], routeAccount:'gateway'}], data)
  for (const logs of [rows, [...rows].reverse()]) {
    const costs = planCosts(logs, {start:'2027-01-01',end:'2027-01-31'}, config, new Date(now*1000), data)
    assert.deepEqual(costs.subscriptions.map(s => [s.calls,s.period]), [[2,200]])
  }
})

test('live regional MiniMax fee counts once without claiming prior unobserved calls', () => {
  const account = {...two, id:'minimax', multiple:false, region:'cn', plan:'M Plan · Build'}
  const data = {channels:[], quota:{checked:now,windows:[],accounts:[account],
    accountPeriods:[{id:'minimax', number:2, start:now-60,end:now}]}}
  const mm = {eventId:'minimax:1',model:'MiniMax-M4',agentType:'minimax',provider:'minimax',timestampSecs:now-7200,totalTokens:10}
  const compute = (rows, date = now) => planCosts(applyLocalConfig(rows,data), {start:'2026-12-01',end:'2027-01-20'}, config, new Date(date*1000), data)
  const costs = compute([mm])
  assert.equal(costs.total.CNY,469*(20/31))
  assert.equal(costs.excluded,1)
  assert.equal(costs.subscriptions[0].calls,0)
  assert.deepEqual(compute([mm,{...mm,timestampSecs:now}]).subscriptions.map(s => s.calls),[1])
  assert.equal(compute([mm],now+241).subscriptions.length,0)
  assert.equal(compute([{...mm,planType:'api'}]).subscriptions.length,0)
  assert.equal(compute([{...mm,timestampSecs:now-31*86400}]).subscriptions.length,0)
})

const astra = { ...log, model:'gpt-6.3-astra', sessionAccount:'1111111111111111' }
const otherAstra = { ...astra, sessionAccount:'2222222222222222' }
const single = { ...snapshot, quota:{...snapshot.quota,accounts:[{...two,multiple:false}],accountPeriods:snapshot.quota.accountPeriods.slice(1)} }
const groupCosts = (rows, data) => planCosts(rows, {start:'2027-01-01',end:'2027-01-31'}, config, new Date(now*1000), data)

test('Astra history follows the same session account across polling gaps and session imports', () => {
  const rows = applyLocalConfig([astra, {...astra,timestampSecs:now-400}, {...astra,timestampSecs:now-1200,
    sources:['local','cc_switch'], routed:false}, {...log,timestampSecs:now-500}], single)
  assert.deepEqual(rows.map(r=>r.subscriptionNumber), [2,2,2,null])
  const plans = rows.map(createUsagePlanResolver(config,true))
  assert.equal(new Set(plans.slice(0,3).map(p=>p.id)).size,1)
  assert.ok(plans.slice(0,3).every(p=>p.name===plan))
  assert.ok(!JSON.stringify(plans).includes(astra.sessionAccount))
  assert.deepEqual(groupCosts(rows,single).subscriptions.map(s=>[s.calls,s.period]),[[3,200]])
  assert.equal(quotaRows(single,[],rows,config,now).find(r=>r.windows)?.tokens,30)
})

test('different session IDs sharing a polling period never share fees or borrow that quota', () => {
  for (const data of [undefined,single]) {
    const rows = applyLocalConfig([astra,otherAstra,{...astra,timestampSecs:now-800}],data)
    const plans = rows.map(createUsagePlanResolver(config,true))
    assert.equal(plans[0].id,plans[2].id)
    assert.notEqual(plans[0].id,plans[1].id)
    assert.notEqual(plans[0].name,plans[1].name)
    assert.equal(groupCosts(rows,data).total.USD,400)
    if (data) assert.ok(rows.every(r=>r.subscriptionNumber!==two.number))
  }
})

test('session identity preserves historical tiers, rejects route overrides and survives login switches', () => {
  const exceptions = [{planType:'api'}, {billingAccountId:'manual'}, {routeAccount:'gateway'}, {channelId:2},
    {provider:'other'}, {sources:['local','cc_switch'],routed:true}].map(fields=>({...astra,...fields}))
  assert.deepEqual(applyLocalConfig(exceptions,snapshot),exceptions)
  const rows = applyLocalConfig([astra,{...astra,timestampSecs:now-700},{...astra,planLabel:'ChatGPT Plus'}],snapshot)
  const plans = rows.map(createUsagePlanResolver(config))
  assert.equal(plans[0].id,plans[1].id)
  assert.notEqual(plans[0].id,plans[2].id)
  assert.ok(rows.every(r=>r.subscriptionNumber>2))
})
