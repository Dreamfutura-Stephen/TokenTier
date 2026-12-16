import test from 'node:test'
import assert from 'node:assert/strict'
import { comparisonLogs, behavior, aggregate, attribution, promptCategory } from '../src/pages/Stats/insights.ts'
import { reportData, reportRange } from '../src/pages/Stats/reportData.ts'
import { areaLayers } from '../src/pages/Workbench/areaLayers.ts'

const config = { accounts: [], assignments: [] }
const day = '2026-01-01'
const range = { start: day, end: day }
const event = (time, totalTokens = 10) => ({
  timestampSecs: new Date(time).getTime()/1000, totalTokens, promptTokens: totalTokens, completionTokens: 0,
  model:'gpt-4o', agentName:'Codex', agentType:'codex', provider:'OpenAI', sessionId:'private-session',
})
test('comparison is the preceding equal calendar range, cut off at the same time today', () => {
  const logs = ['2025-12-30T22:15','2025-12-31T00:00','2025-12-31T12:01',day+'T00:00'].map(t=>event(t))
  assert.deepEqual(comparisonLogs(logs, range, new Date(day+'T12:00')), [logs[1]])
  assert.deepEqual(comparisonLogs(logs, range, new Date('2026-01-02T12:00')), logs.slice(1,3))
})
test('activity keeps days and sessions separate, skips missing token measurements', () => {
  const logs = [event(day+'T08:00'),event('2026-01-02T08:00'), {...event('2026-01-04T08:00'),sessionId:null,usageAvailable:false}]
  const result = aggregate(logs,config)
  assert.equal(result.sessions,1)
  assert.equal(result.days,3)
  assert.equal(result.tokens,20)
  assert.equal(aggregate([logs[2]],config).tokens,null)
  assert.equal(behavior(logs).streak,2)
  assert.equal(behavior(logs).hours[3*24+8],1)
  assert.equal(behavior(logs).hours[6*24+8],1)
})
test('attribution includes disappearing groups and does not turn a baseline gap into growth', () => {
  const a = event(day+'T08:00')
  const b = {...a, agentName:'Other',totalTokens:100}
  assert.deepEqual(attribution([a],[a,b]),{agent:'Other',change:-100})
  assert.equal(attribution([a],[]),null)
})
test('area layers keep model identity across time and leave empty periods at baseline',()=>{
  const point = (index,value) => ({total:value,rows:[{index,value,share:1}]})
  const layers = areaLayers([point(1,8),{total:null,rows:[]},point(0,2)],10,true)
  assert.deepEqual(layers.map(l=>l.index),[0,1])
  assert.ok(layers.every(l=>!l.points.includes('NaN')))
  assert.equal(areaLayers([{total:null,rows:[]}],0,false).length,0)
})
test('report dates use local calendar boundaries including leap years',()=>{
  const now = new Date('2024-03-01T02:00')
  assert.deepEqual(reportRange('week',range,now),{start:'2024-02-24',end:'2024-03-01'})
  assert.deepEqual(reportRange('year',range,now),{start:'2024-01-01',end:'2024-03-01'})
  assert.deepEqual(reportRange('month',range,now),{start:'2024-03-01',end:'2024-03-01'})
})
test('model handoff whitelists aggregates, hides identifiers, credentials, custom names and text',()=>{
  const log = {...event(day+'T08:00'), projectId:'private-key',projectName:'private-project', eventId:'private-event',
    agentType:'private-agent',agentName:'private-name',model:'private-model',provider:'private-vendor',user:'private-body',
    billingAccountId:'private-account', media:{resolution:'private-field',generatedImages:2}}
  const payload = reportData([log],[],config,range,{prices:false,groups:true,projects:true})
  const raw = JSON.stringify(payload)
  assert.doesNotMatch(raw,/private|timestampSecs|actualAmounts|billedAmount/)
  assert.equal(payload.current.media.image,2)
  assert.equal(payload.current.calls,1)
  assert.equal(payload.previous,null)
  assert.equal(reportData([{...log,usageAvailable:false}],[],config,range,{prices:true,groups:false,projects:false}).current.tokens,null)
})
test('local prompt categories count matching intent without returning user text',()=>{
  assert.equal(promptCategory('帮我修复这段代码'),'code')
  assert.equal(promptCategory('Translate this text'),'language')
  assert.equal(promptCategory('hi'),'other')
})
import { spike, trendBuckets } from '../src/pages/Stats/insights.ts'
test('usage signal compares only metered days and requires a meaningful baseline',()=>{
 const rows = [1,2,3,4,5,6,7].map(day=>event('2026-01-0'+day+'T11:00'))
 const high = event('2026-01-08T08:00',30)
 assert.equal(spike([high],rows).ratio,3)
 assert.equal(spike([high],rows.slice(0,2)),null)
 assert.equal(spike([{...high,usageAvailable:false}],rows),null)
 assert.equal(spike([high],rows.map(r=>({...r,totalTokens:0}))),null)
})
test('trend partitions keep empty hours, buckets and local day boundaries',()=>{
 const logs = [event(day+'T00:00'),event(day+'T23:59')]
 const hours=trendBuckets(logs,range)
 assert.equal(hours.length,24)
 assert.deepEqual(hours[0],[logs[0]])
 assert.deepEqual(hours[23],[logs[1]])
 const annual=trendBuckets(logs,{start:day,end:'2026-12-31'})
 assert.equal(annual.length,62)
 assert.equal(annual.flat().length,2)
})
test('report covers model and cost indicators while keeping account details private',()=>{
  const log = {...event(day+'T09:00'),billingAccountId:'private-id',planType:'subscription',model:'gpt-5.4'}
  const plans = {accounts:[{id:'private-id',name:'private-name',mode:'subscription',rules:[],currency:'USD',monthly:'20'}], assignments:[]}
  const options={prices:true,groups:true,projects:false}
  const report=reportData([log],[],plans,range,options)
  assert.equal(report.costAnalysis.subscriptions[0].monthly,20)
  assert.equal(report.callsByLocalHour[9],1)
  assert.equal(report.topModels[0].name,'gpt-5.4')
  assert.doesNotMatch(JSON.stringify(report), /private-|topProjects/)
  const minimal=reportData([log],[],plans,range,{...options,prices:false,groups:false})
  assert.doesNotMatch(JSON.stringify(minimal), /private-|costAnalysis|[pP]rices|USD|topAgents|topModels|topProjects/)
})
