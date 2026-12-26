import test from 'node:test'
import assert from 'node:assert/strict'
import { agentOverlap, changeMetrics, contributionBars } from '../src/pages/Stats/changeMetrics.ts'

const log=(totalTokens,projectId='a',agentName='A',timestampSecs=60)=>({
  totalTokens,projectId,projectName:'project',agentName,timestampSecs,model:'m'
})

test('whole-token changes split into call volume and per-call effects, excluding unmetered rows',()=>{
  const current=Array(150).fill(log(1200))
  const previous=Array(100).fill(log(1000))
  const change=changeMetrics([...current,{usageAvailable:false,totalTokens:1000}],previous)
  assert.equal(change.delta,80000)
  assert.equal(change.volumeEffect,50000)
  assert.equal(change.sizeEffect,30000)
  assert.equal(change.currentCalls,150)
  assert.equal(changeMetrics([{usageAvailable:false}],previous),null)
  assert.equal(changeMetrics(current,[]),null)
})

test('contribution bars reconcile across prior-only, unassigned, and other groups',()=>{
  const many=(prefix,n)=>Array.from({length:8},(_,i)=>log(i+n,prefix+i))
  const now=[...many('grow',7),log(10,null)]
  const prior=many('drop',4)
  const change=changeMetrics(now,prior)
  const shown=contributionBars(change.rows)
  assert.equal(shown.length,8)
  assert.equal(shown.find(r=>r.other).delta,15)
  assert.equal(shown.find(r=>r.id==='drop7').calls,0)
  assert.equal(shown.reduce((n,r)=>n+r.delta,0),change.delta)
  assert.equal(changeMetrics(now,prior,'model').rows.length,1)
  assert.equal(changeMetrics(now,prior,'agent').rows.length,1)
})

test('counts each minute and exact combination once, ignores collectors',()=>{
  const rows=['A','B','A','B','CC Switch','A','Magpie'].map((a,i)=>log(1,'a',a,i<4?60+i:120+i))
  assert.deepEqual(agentOverlap(rows),{minutes:2,overlap:1,combinations:[{agents:['A','B'],minutes:1}]})
  assert.deepEqual(agentOverlap([]),{minutes:0,overlap:0,combinations:[]})
})

test('session change uses local linked identities and retains unlinked usage in the total',()=>{
  const a={...log(200),sessionId:'run',agentType:'codex'}
  const b={...a,projectId:'b',totalTokens:300}
  const data=changeMetrics([a,b,{...a,sources:['magpie']}],[{...a,totalTokens:100}],'session')
  assert.equal(data.rows.length,3)
  assert.equal(data.rows.find(r=>!r.id).current,200)
  assert.equal(data.rows.reduce((n,r)=>n+r.delta,0),600)
})

test('two-period table keeps unknown and reconciles both totals after truncation',async()=>{
  const {comparisonRows}=await import('../src/pages/Stats/changeMetrics.ts')
  const current=Array.from({length:14},(_,i)=>log(i+10,'p'+i))
  const data=changeMetrics([...current,log(1,null)],[log(500,'gone')])
  const table=comparisonRows(data.rows,'unknown','other')
  assert.equal(table.length,12)
  assert.equal(table[0].prior,500)
  assert.equal(table.find(r=>r.name==='unknown').tokens,1)
  assert.equal(table.reduce((n,r)=>n+r.tokens,0),232)
  assert.equal(table.reduce((n,r)=>n+r.delta,0),data.delta)
})
