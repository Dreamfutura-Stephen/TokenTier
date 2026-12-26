import { test } from 'node:test'
import assert from 'node:assert/strict'
import { prepareReport, validAnalysis } from '../src/pages/Stats/aiReport.ts'

const config = {accounts:[],assignments:[]}
const scope = {start:'2026-05-10',end:'2026-05-10',projectId:'secret-id',billing:{mode:'all',account:'secret-account'}}
const now = new Date('2026-05-10T12:00')
const fields = {groups:false,prices:false,sessions:false,projects:false,quota:false}
const call=(date,n)=>({timestampSecs:new Date(date).getTime()/1000,totalTokens:n,completionTokens:0,
  promptTokens:n,sessionId:'secret-session',projectId:'secret-id',projectName:'secret-project',
  eventId:'secret-event',agentName:'secret-agent',agentType:'secret-agent',model:'secret-model',user:'secret-user'})
const rows=[call('2026-05-10T08:00',20),call('2026-05-09T10:00',12),call('2026-05-09T13:00',52),call('2026-05-10T15:00',50)]
const run=(selection)=>prepareReport(rows,scope,config,selection,'summary',true,now)

test('preview aligns both partial periods and excludes private context and disabled fields',()=>{
  const packet=run(fields)
  assert.equal(packet.calls,1)
  assert.equal(packet.tokens,20)
  assert.equal(packet.evidence.E1.previous.tokens,12)
  assert.equal(packet.evidence.E1.change.delta,8)
  assert.deepEqual(packet.ids,['E1','E2'])
  assert.doesNotMatch(packet.prompt,/secret|sessions|[pP]rices|topProjects|topAgents|topModels|multiAgentMinutes|cacheReadSavings/)
  assert.deepEqual(JSON.parse(packet.prompt.split('\n\n').at(-1)).evidence,JSON.parse(JSON.stringify(packet.evidence)))
})
test('explicit permissions add only anonymous summaries and never account or session IDs',()=>{
  const packet=run({...fields,projects:true,groups:true,sessions:true,prices:true})
  assert.deepEqual(packet.ids,['E1','E2','E3','E4','E5'])
  assert.equal(packet.evidence.E3.linkedCalls,1)
  assert.equal(packet.evidence.E4[0].name,'Project 1')
  assert.doesNotMatch(packet.prompt+packet.manual,/secret|sessionId|eventId|projectId/)
})
test('results must reference included evidence only',()=>{
  const base={title:'Usage',analysis:'Check the dates',evidenceIds:['E1']}
  const result={summary:'Week',findings:[base],recommendations:[],limitations:[]}
  assert.equal(validAnalysis(result,['E1']),true)
  for(const value of [null,{}, {...result,findings:[]},{...result,summary:[]},{...result,findings:[{...base,evidenceIds:[]}]}])
    assert.equal(validAnalysis(value,['E1']),false)
  assert.equal(validAnalysis(result,['E2']),false)
})

test('weekly report distinguishes days with records from calendar days',()=>{
  const report=prepareReport(rows,{...scope,start:'2026-05-04'},config,fields,'summary',true,now)
  assert.equal(report.evidence.E1.calendarDays,7)
  assert.equal(report.evidence.E1.current.days,2)
  assert.match(report.prompt,/无记录日/)
})

test('cache coverage includes zero readings but positive reads exclude zeros and missing values',()=>{
  const log=rows[0]
  const report=prepareReport([log,{...log,cacheReadTokens:0},{...log,cacheReadTokens:4}],scope,config,fields,'summary',true,now)
  assert.equal(report.evidence.E1.cacheReadFieldPresent,2)
  assert.equal(report.evidence.E1.callsWithPositiveCacheRead,1)
})

test('frozen handoff matches direct materials and never opts back into disabled fields',()=>{
  const packet=run({...fields,sessions:true})
  assert.equal(packet.manual.split('\n\n').at(-1),packet.prompt.split('\n\n').at(-1))
  assert.doesNotMatch(packet.manual,/secret|topModels|topAgents|costAnalysis|proratedPlans|actualAPI/)
  assert.ok(packet.evidence.E3)
})
test('numeric assertions cannot be introduced through valid evidence IDs or advice',()=>{
  const item={title:'Calls',analysis:'999999999 tokens',evidenceIds:['E1']}
  const result={summary:'Usage',findings:[item],recommendations:[],limitations:[]}
  assert.equal(validAnalysis(result,['E1']),false)
  item.analysis='Check usage'
  assert.equal(validAnalysis({...result,recommendations:['Save ９９%']},['E1']),false)
})
test('project comparison retains exited and unknown projects and additive remainder',()=>{
  const events=[{...rows[1],totalTokens:1000},{...rows[0],totalTokens:1},
    {...rows[1],projectId:'gone',totalTokens:500},{...rows[0],projectId:null,totalTokens:1},
    ...Array.from({length:15},(_,i)=>({...rows[0],projectId:'private-'+i,totalTokens:100-i}))]
  const packet=prepareReport(events,scope,config,{...fields,projects:true},'summary',true,now)
  const list=packet.evidence.E4
  assert.equal(list[0].delta,-999)
  assert.ok(list.some(r=>r.prior===500&&r.tokens===0))
  assert.ok(list.some(r=>r.name==='Other'))
  assert.ok(list.some(r=>r.name==='Unassigned'))
  assert.equal(list.reduce((n,r)=>n+r.delta,0),packet.evidence.E1.change.delta)
  assert.doesNotMatch(packet.prompt,/private-|secret|gone/)
})

test('a changed local session invalidates drill-down even when all totals remain equal',async()=>{
  const {frozenRows,traceKey}=await import('../src/pages/Stats/reportTrace.ts')
  const original=await traceKey(frozenRows(rows,scope,now))
  assert.equal(original,await traceKey(frozenRows([...rows,rows[3]],scope,now)))
  assert.notEqual(original,await traceKey(frozenRows(rows.map(r=>({...r,sessionId:'other'})),scope,now)))
  assert.doesNotMatch(run({...fields,sessions:true}).prompt,new RegExp(original))
})
