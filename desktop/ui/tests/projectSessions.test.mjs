import test from 'node:test'
import assert from 'node:assert/strict'
import { sessionStats, projectRows, callSeries, sessionRows } from '../src/pages/Stats/projectSessionData.ts'

const row = (sessionId,totalTokens,changes={})=>({
  agentType:'codex',model:'test',timestampSecs:100,projectId:'a',projectName:'test',
  sessionId,totalTokens,promptTokens:totalTokens,...changes,
})

test('concentration denominator includes unlinked usage without manufacturing extra sessions',()=>{
  const logs=[20000,20000,20000,20000,19000,10000].map((n,i)=>row(String(i),n))
  logs.push(row(null,70000),row('third-party',1000,{sources:['cc_switch']}))
  const s=sessionStats(logs)
  assert.equal(s.topTokens,99000)
  assert.equal(s.topShare,0.55)
  assert.equal(s.sessions,6)
  assert.equal(s.linkedCalls,6)
  assert.equal(s.linkedTokens,109000)
  assert.equal(sessionStats([row('media',0,{usageAvailable:false})]).topShare,null)
})
test('distribution, median and nearest rank across projects and agents',()=>{
  const counts=[1,5,6,21,101,501]
  const rows=counts.flatMap((n,i)=>Array.from({length:n},()=>row('same',5,{projectId:String(i>>1),agentType:i%2?'claude':'codex'})))
  const s=sessionStats(rows)
  assert.equal(s.median,13.5)
  assert.equal(s.p95,501)
  assert.deepEqual(s.distribution,[1,1,1,1,1,1])
})
test('project labels and minutes deduplicate, missing comparison does not imply growth',()=>{
  const [a,b,c]=projectRows([row('x',20),row('y',10),row('x',5,{projectId:'b'}),row(null,50,{projectId:null})],[row('x',40)])
  assert.notEqual(a.name,b.name)
  assert.equal(a.minutes,1)
  assert.equal(a.delta,-10)
  assert.equal(b.delta,null)
  assert.equal(c.sessions,0)
  assert.equal(c.tokens,50)
})
test('call detail orders oldest first and preserves peak index and absent measurements across zoom',()=>{
  const rows=Array.from({length:50000},(_,i)=>row('test',20,{timestampSecs:50000-i,cacheReadTokens:i===1?100:0}))
  const ordered=sessionRows([rows])[0].rows
  assert.equal(ordered[0].timestampSecs,1)
  assert.equal(rows[0].timestampSecs,50000)
  const all=callSeries(ordered)
  assert.equal(all.peak,49998)
  assert.equal(all.maxInput,120)
  assert.equal(all.maxOutput,null)
  assert.equal(all.bins.length,200)
  const last=all.bins.at(-1)
  assert.equal(last.input,20.4)
  assert.equal(callSeries(ordered,last.start,last.end).peak,all.peak)
})
