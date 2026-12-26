import test from 'node:test'
import assert from 'node:assert/strict'
import { monthlyRate } from '../src/lib/pricing/subscriptions.ts'
import { rankingData } from '../src/pages/Workbench/rankingData.ts'
import { costInsights } from '../src/pages/Stats/costMetrics.ts'
import { bundled } from '../src/lib/pricing/bundled.ts'
import { bundledMedia } from '../src/lib/pricing/mediaRates.ts'
import { appendChanges, loadChanges } from '../src/lib/pricing/history.ts'

const now = new Date(2026, 3, 5, 12)
const range = { start: '2026-03-07', end: '2026-04-05' }
const day = d => new Date(2026, 3, d, 10).getTime() / 1000
const config = {
  accounts: [{ name: 'Plan', id: 'sub', mode: 'subscription', currency: 'USD', monthly: '2', rules: [] }],
  assignments: [],
}
const log = {
  agentType: 'codex', model: 'gpt-4o', promptTokens: 600000, completionTokens: 0,
  cacheReadTokens: 400000, totalTokens: 1000000, timestampSecs: day(1), billingAccountId: 'sub',
}
const api = { ...log, billingAccountId: undefined, planType: 'api', billedAmount: '3.6', billedCurrency: 'USD', sessionId: 'AA' }
const compute = (logs, dates = range, cfg = config) => costInsights(logs, dates, cfg, now)

test('prorates each observed calendar month and compares the entire inclusive range', () => {
  const { subscriptions, savings, forecast, perMillion } = compute([log, { ...log, timestampSecs: day(0) }])
  const fee = 2 * (25 / 31 + 5 / 30)
  assert.equal(subscriptions[0].period, fee)
  assert.equal(subscriptions[0].multiple, 4 / fee)
  assert.equal(subscriptions[0].equivalentCount, 2)
  assert.equal(subscriptions[0].monthly, 2)
  assert.equal(savings.usd, 1)
  assert.equal(forecast, null)
  assert.equal(perMillion, null)
})

test('partial date ranges are prorated, but incomplete pricing, different currencies and missing fees cannot yield a multiple', () => {
  const record = { ...log, timestampSecs: day(3) }
  assert.equal(compute([record], { ...range, start: '2026-04-02' }).subscriptions[0].multiple, 7.5)
  assert.equal(compute([log, { ...log, model: 'unpriced' }]).subscriptions[0].multiple, null)
  for (const fields of [{ currency: 'CNY' }, { monthly: '0' }, { monthly: 'not a price' }]) {
    const cfg = { ...config, accounts: [{ ...config.accounts[0], ...fields }] }
    assert.equal(compute([log], range, cfg).subscriptions[0].multiple, null)
  }
})

test('takes current catalog rates for cache read estimates, excluding incomplete and media rows', () => {
  const catalog = { ...bundled, openai: { 'gpt-4o': { input: '3', output: '10', read: '1' } } }
  const { savings } = compute([log, { ...log, totalTokens: 1 }, { ...log, media: { generatedImages: 1 } }],
    range, { ...config, catalog })
  assert.deepEqual(savings, { usd: 0.8, priced: 1, calls: 2 })
  assert.equal(compute([{ ...log, model: 'unknown' }]).savings.usd, null)
})

test('session average and unit cost use actual API spend, only metered text for the latter', () => {
  const other = { ...api, projectId: 'project', billedAmount: '2', media: { generatedImages: 1 } }
  const { perMillion, perSession } = compute([log, api, api, other, { ...api, sessionId: undefined }])
  assert.deepEqual(perMillion, { currency: 'USD', value: 3.6 })
  assert.deepEqual(perSession, { currency: 'USD', value: 4.6 })
  assert.equal(compute([{ ...api, sessionId: undefined }]).perSession, null)
  assert.equal(compute([{ ...api, usageAvailable: false }]).perMillion, null)
  assert.equal(compute([api, { ...api, billedCurrency: 'CNY' }]).perMillion, null)
  assert.equal(compute([api, { ...api, billedAmount: undefined }]).perSession, null)
})

test('month-end projection uses complete days, honors actual spend today and requires enough history', () => {
  const logs = [1, 2, 3, 4].map(d => ({ ...api, timestampSecs: day(d), billedAmount: '1' }))
  assert.deepEqual(compute(logs).forecast, { USD: 30 })
  const today = { ...api, billedAmount: '10', timestampSecs: day(5) }
  assert.deepEqual(compute([...logs, today]).forecast, { USD: 39 })
  assert.equal(compute(logs, { ...range, start: '2026-04-02' }).forecast, null)
  assert.equal(compute([...logs, { ...today, billedAmount: undefined }]).forecast, null)
  assert.equal(compute([api]).forecast, null)
  assert.equal(compute(logs, { ...range, end: '2026-04-04' }).forecast, null)
})

test('price history records local changes only, including tier and media units, excluding formatting differences', () => {
  const previous = bundled.openai['gpt-5.4']
  const fresh = {
    ...bundled,
    openai: { ...bundled.openai, 'gpt-5.4': { ...previous, input: '2.5', long: { ...previous.long, read: '1.2' } } },
    media: { openai: { ...bundledMedia.openai, 'gpt-live-transcribe': { minute: '0.123' } } },
  }
  const changes = appendChanges([], bundled, fresh, now.getTime())
  assert.equal(changes.length, 2)
  assert.equal(changes.find(c => c.item === 'minute').after, '0.123')
  assert.equal(changes.find(c => c.item === 'read').before, previous.long.read)
  assert.equal(appendChanges(changes, fresh, fresh, now.getTime()), changes)
  assert.deepEqual(loadChanges(JSON.stringify(changes)), changes)
  assert.deepEqual(loadChanges('not JSON'), [])
  assert.deepEqual(loadChanges('[null,{},{"foo":"x"}]'), [])
})

const auto = { ...log, planLabel: 'ChatGPT Plus', planType: 'subscription', billingAccountId: undefined }
const month = { start: '2026-04-01', end: '2026-04-30' }

test('one list fee per account and month, no double charge for model or API equivalents', () => {
  const rows = [auto, { ...auto, model: 'gpt-5.4' }, api, { ...api, billedAmount: undefined }, { ...api, billedAmount: '0' }]
  const data = compute(rows, month)
  assert.deepEqual(data.planAmounts, { USD: 20 })
  assert.equal(data.subscriptions.length, 1)
  assert.equal(data.subscriptions[0].calls, 2)
  assert.equal(data.bill.actualCount, 2)
  assert.equal(data.bill.apiFallbackCount, 1)
  assert.equal(Number(data.bill.apiCostAmounts.USD), 5.6)
  assert.equal(Number(data.bill.actualAmounts.USD), 3.6)
  assert.deepEqual(data.total, { USD: 25.6 })
  assert.equal(data.excluded, 0)
  assert.equal(rankingData(rows, 'model', 'apiCost', config).covered, 3)
  assert.equal(rankingData(rows, 'model', 'official', config).covered, data.bill.officialCount)
  const linked = compute([{ ...auto, billingAccountId:'sub' }], month)
  assert.equal(linked.subscriptions[0].monthly, 20)
  assert.equal(linked.subscriptions[0].basis, 'official')
})

test('no inferred private or cross-currency amounts and no duplicate charges on a mid-month upgrade', () => {
  const changed = compute([auto, { ...auto, planLabel: 'ChatGPT Pro 200' }], month)
  assert.equal(changed.subscriptions[0].basis, 'conflict')
  assert.deepEqual(changed.total, {})
  assert.equal(changed.excluded, 2)
  const mixed = compute([auto, { ...api, billedCurrency: 'CNY' }, { ...auto, planType: 'unknown' }], month)
  assert.deepEqual(mixed.total, { USD: 20, CNY: 3.6 })
  assert.equal(mixed.excluded, 1)
  assert.equal(compute([{ ...auto, planLabel: 'ChatGPT Team' }]).excluded, 1)
  assert.equal(compute([{ ...auto, planLabel: 'ChatGPT Free' }]).total.USD, 0)
  const leap = {start:'2024-02-29', end:'2024-02-29'}
  assert.equal(compute([{...auto, timestampSecs: +new Date(2024,1,29)/1000}], leap).total.USD, 20 * (1/29))
})

test('current device pricing is reference only for unassigned usage and cannot override history or API billing', () => {
  const snapshot = { channels: [], codexMode: 'subscription', quota: { checked: +now/1000, plan:'ChatGPT Pro 200',
    windows: [], installed: [{ id: 'mmx', plan: 'M Plan · Go', region: 'en' },
      { id: 'minimax', plan: 'M Plan · Build', region: 'cn' }] } }
  const mm = { ...auto, eventId: 'minimax:1', provider: 'minimax', agentType: 'minimax', planType: undefined, planLabel: undefined }
  const result = costInsights([mm, auto, api], range, config, now, snapshot)
  const ref = result.subscriptions.find(r => r.reference)
  assert.equal(ref.monthly, 469)
  assert.equal(ref.currency, 'CNY')
  assert.equal(ref.multiple, null)
  assert.equal(result.subscriptions.find(r => !r.reference).monthly, 20)
  assert.deepEqual(result.total, { USD: 20 * (5/30) + 3.6 })
  assert.equal(result.excluded, 1)
  assert.equal(costInsights([{ ...mm, planType: 'api' }], range, config, now, snapshot).subscriptions.length, 0)
  assert.equal(costInsights([mm], range, config, new Date(+now + 241000), snapshot).subscriptions.length, 0)
  assert.equal(costInsights([mm], { ...range, end:'2026-04-03' }, config, now, snapshot).subscriptions.length, 0)
  const current = costInsights([{ ...auto, planLabel: undefined, provider:'Unknown' }], range, config, now, snapshot)
  assert.equal(current.subscriptions[0].monthly, 200)
  assert.equal(current.subscriptions[0].basis, 'current')
})

test('monthly lists distinguish regional plans, individual tiers and unknown rates', () => {
  for (const [name, price] of [['ChatGPT Pro Lite',100], ['ChatGPT Pro Max',500], ['Claude Pro',20], ['Claude Max 20x',200]]) {
    assert.equal(monthlyRate(name, '').monthly, price)
  }
  for (const price of [100, 200, 500]) {
    assert.equal(monthlyRate('ChatGPT Pro ' + price, 'codex').monthly, price)
  }
  assert.equal(monthlyRate('Pro', 'other'), undefined)
  assert.equal(monthlyRate('M Plan · Go', 'minimax'), undefined)
  assert.equal(monthlyRate('M Plan · Go', 'minimax', 'en').monthly, 22)
  assert.equal(monthlyRate('Token Plan · Plus', 'minimax', 'cn').monthly, 49)
  assert.equal(monthlyRate('Token Plan · Starter', 'minimax', 'cn'), undefined)
})

test('configured exchange rules outrank list estimates and partial debits remain unpriced', () => {
  const rule = { from:0, kind:'tokens', packSize:'1000000', unit:'credits', currency:'CNY', credited:'1', paid:'12', prices:[] }
  const cfg = { assignments:[], accounts:[{id:'api', mode:'api', rules:[rule]}] }
  const row = { ...api, billingAccountId:'api', billedAmount:undefined }
  const data = compute([row, {...row, debit:'2', debitUnit:'credits'}, {...row, debit:'2', debitUnit:'other'}], month, cfg)
  assert.equal(data.bill.actualCount, 1)
  assert.equal(data.bill.estimated, 1)
  assert.equal(data.bill.apiFallbackCount, 0)
  assert.deepEqual(data.total, {CNY:36})
  assert.equal(Number(data.bill.estimatedAmounts.CNY), 12)
  assert.equal(Number(data.bill.actualAmounts.CNY), 24)
  assert.equal(data.excluded, 1)
  assert.equal(Number(data.bill.officialAmounts.USD), 6)
})

test('unknown local calls are never silently added to the same device subscription', () => {
  const snapshot = { channels: [], codexMode: 'subscription', quota: { checked: +now/1000, plan:'ChatGPT Plus', windows:[] } }
  const unknown = { ...auto, planType:undefined, planLabel:undefined }
  const data = costInsights([auto, unknown], range, config, now, snapshot)
  assert.equal(data.subscriptions.length, 1)
  assert.equal(data.subscriptions[0].calls, 1)
  assert.equal(data.excluded, 1)
  assert.equal(data.subscriptions[0].reference, false)
  const expired = costInsights([unknown], range, config, now, { ...snapshot, codexMode:'api' })
  assert.equal(expired.subscriptions.length, 0)
})

test('two linked accounts sharing one product cost two fees, while a price change across months is prorated', () => {
  const cfg = {accounts:[{...config.accounts[0],plan:'ChatGPT Plus'}, {...config.accounts[0],id:'second',plan:'ChatGPT Plus'}], assignments:[]}
  assert.equal(compute([log, {...log,billingAccountId:'second'}],month,cfg).total.USD, 40)
  const data = compute([auto, {...auto, timestampSecs:day(0),planLabel:'ChatGPT Pro Lite'}])
  assert.equal(data.subscriptions.length, 2)
  assert.equal(data.total.USD, 20*(5/30)+100*(25/31))
  const claude = {...auto, agentType:'claude',planLabel:'Claude Max'}
  assert.equal(compute([claude]).subscriptions[0].monthly, null)
})

test('cost report and CSV separate list values from prorated and API costs without leaking account details to AI', async () => {
  const { costExport } = await import('../src/pages/Stats/costView.ts')
  const { reportData } = await import('../src/pages/Stats/reportData.ts')
  const cfg = {accounts:[{...config.accounts[0], name:'private-contract', plan:'private-tier'}], assignments:[]}
  const logs = [log, api]
  const data = compute(logs, month, cfg)
  const csv = costExport(data, 'zh')
  assert.equal(csv[0][1], 'USD 5.60')
  assert.equal(csv[2][1], 'USD 3.60')
  assert.equal(csv[3][1], 'USD 4.00')
  assert.ok(csv.some(row=>row.includes('配置月费')))
  const report = reportData(logs, [], cfg, month, { prices:true, groups:false, projects:false })
  assert.deepEqual(report.costAnalysis.estimatedCost, data.total)
  assert.deepEqual(report.costAnalysis.proratedPlans, data.planAmounts)
  assert.deepEqual(report.costAnalysis.apiCost, data.bill.apiCostAmounts)
  assert.doesNotMatch(JSON.stringify(report), /private-|subscriptionMonth/)
})

test('a confirmed tier change starts on its first observed local date, without overlapping fees', () => {
  const later = {...auto, timestampSecs: day(16), planLabel:'ChatGPT Pro 200'}
  const earlier = {...auto, timestampSecs: day(12)}
  const data = compute([later, earlier, {...earlier, planLabel:undefined}], month)
  assert.equal(data.total.USD, 110)
  assert.equal(data.subscriptions.length, 2)
  assert.equal(data.subscriptions.find(x=>x.monthly===20).period, 10)
  assert.equal(data.subscriptions.find(x=>x.monthly===200).period, 100)
  assert.equal(data.excluded, 0)
})

test('native M Plan history contributes only to comparison, with editable CNY per USD', async () => {
  const { costView, costExport } = await import('../src/pages/Stats/costView.ts')
  const checked = +now / 1000
  const account = { id:'minimax', number:1, plan:'M Plan · Build', region:'cn', current:true, checked, windows:[] }
  const snapshot = { channels:[], quota:{checked, windows:[], accounts:[account]} }
  const native = {...log, billingAccountId:undefined, agentType:'minimax', provider:'minimax', eventId:'minimax:a', model:'MiniMax-M4'}
  const confirmed = {...native, eventId:'minimax:b', planType:'subscription', planLabel:account.plan, subscriptionNumber:1}
  const price = rows => costInsights(rows, range, config, now, snapshot)
  const data = price([native, confirmed, auto, {...native,routeAccount:'relay'}, {...native,model:'other'}, {...native,debit:'1'}])
  const row = data.subscriptions[0]
  assert.equal(row.calls,1)
  assert.equal(row.inferredCalls,1)
  assert.equal(row.equivalentCount,2)
  assert.equal(data.excluded,4)
  const view = costView(data,'zh',7)
  assert.equal(view.readings[0][1],'USD 14.50')
  assert.equal(view.rows[0].cells[3],'USD 11.17')
  assert.equal(view.rows[0].multiple,Number(row.equivalentAmounts.USD)/(row.period/7))
  assert.match(view.rows[0].cells[5],/≈/)
  assert.match(view.inferenceNote,/推定/)
  assert.equal(costExport(data,'zh',7)[0][1],view.readings[0][1])
  assert.notEqual(costView(data,'zh',6).readings[0][1],view.readings[0][1])
  assert.equal(price([native]).subscriptions[0].equivalentCount,1)
  const synced = {...native,sources:['local','cc_switch'],routed:false}
  assert.equal(price([synced]).subscriptions[0]?.inferredCalls,1)
  assert.equal(price([{...synced,routed:true}]).subscriptions.length,0)
  assert.equal(price([{...synced,routed:undefined}]).subscriptions.length,0)
  snapshot.quota.accounts.push({...account,number:2})
  assert.equal(price([native]).subscriptions.length,0)
})

test('filtered scope treats the shared plan as context while API charges add across projects', async () => {
  const { costExport, costView } = await import('../src/pages/Stats/costView.ts')
  const { reportData } = await import('../src/pages/Stats/reportData.ts')
  const cfg = { ...config, accounts:[{ ...config.accounts[0], monthly:'31' }] }
  const dates = { start:'2026-01-05', end:'2026-01-05' }
  const timestampSecs = +new Date(2026, 0, 5, 12)/1000
  const projects = ['private-a','private-b'].map((projectId,i) => [
    { ...log, projectId, timestampSecs },
    { ...api, projectId, timestampSecs, billedAmount:String(i+1) },
    { ...api, projectId, timestampSecs, billedAmount:undefined },
    { ...api, projectId, timestampSecs, billedAmount:undefined, model:'custom-unpriced' },
  ])
  const report = (rows, scope) => reportData(rows, [], cfg, dates, {prices:true}, undefined, now, scope).costAnalysis
  for (const [i,rows] of projects.entries()) {
    const filtered = report(rows, { projectId:rows[0].projectId })
    assert.deepEqual(filtered.scopeTypes, ['project'])
    assert.equal(filtered.planTreatment, 'context_only_do_not_sum_across_filters')
    assert.equal(filtered.estimatedCost, undefined)
    assert.equal(filtered.subscriptions[0].multiple, null)
    assert.equal(filtered.proratedPlans.USD, 1)
    assert.equal(Number(filtered.actualAPI.USD), i+1)
    assert.equal(Number(filtered.estimatedAPI.USD), 2)
    assert.equal(filtered.unpricedAPICalls, 1)
    assert.doesNotMatch(JSON.stringify(filtered), /private-/)
    const data = costInsights(rows, dates, cfg, now, undefined, true)
    const view = costView(data,'zh')
    assert.deepEqual(view.readings.map(r => r[1]), ['USD '+(i+1)+'.00','USD 2.00','1'])
    assert.equal(view.rows[0].multiple, null)
    const csv = costExport(data,'zh').flat().join(' ')
    assert.match(csv, /不可跨项目/)
    assert.doesNotMatch(csv, /预估总成本|已知成本估算|价值倍数/)
  }
  assert.equal(report(projects.flat(), {model:'secret-model'}).estimatedCost, undefined)
  assert.deepEqual(report(projects.flat(), {projectId:''}).scopeTypes, ['project'])
  const account = report(projects.flat())
  assert.equal(account.estimatedCost.USD, 8)
  assert.equal(account.proratedPlans.USD, 1)
  assert.equal(Number(account.actualAPI.USD), 3)
  assert.equal(Number(account.estimatedAPI.USD), 4)
})
