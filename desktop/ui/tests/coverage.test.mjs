import test from 'node:test'
import assert from 'node:assert/strict'
import { coverage, coverageExport, coverageNote } from '../src/pages/Stats/coverage.ts'
import { comparisonLogs, previousRange } from '../src/pages/Stats/insights.ts'
import { sessionStats } from '../src/pages/Stats/projectSessionData.ts'

const range = {start:'2026-01-08',end:'2026-01-14'}
const now = new Date('2026-01-14T12:30:00')
const day = (date, extra={})=>({
  timestampSecs:+new Date(2026,0,date,12,30)/1000,totalTokens:100,...extra,
})

test('7 vs 2 observed days keeps averages separate from recorded totals and in the export',()=>{
  const rows=[8,9,10,11,12,13,14].map(n=>day(n))
  const previous=comparisonLogs([day(1),day(7),day(7,{timestampSecs:day(7).timestampSecs+1})],range,now)
  const stats=coverage(rows,previous,{...range,projectId:'secret'},now)
  assert.equal(stats.current.cutoff,'12:30:00')
  assert.equal(stats.previous.cutoff,stats.current.cutoff)
  assert.equal(stats.current.tokens,700)
  assert.equal(stats.previous.tokens,200)
  assert.equal(stats.current.tokensPerMeteredDay,100)
  assert.equal(stats.previous.tokensPerMeteredDay,100)
  assert.equal(stats.unequalDays,true)
  assert.match(coverageNote(stats,true),/不代表使用强度/)
  assert.doesNotMatch(JSON.stringify(stats),/secret/)
  const csv=coverageExport(stats,true)
  assert.deepEqual(csv[2].slice(1,6),['2026-01-01','2026-01-07','12:30:00','2','2'])
  assert.equal(csv[2][9],'100')
})

test('missing readings are distinct from measured zero and the denominators stay explicit',()=>{
  const rows=[day(8,{cacheReadTokens:40,promptTokens:10}),day(8,{cacheReadTokens:0,promptTokens:50}),day(9,{usageAvailable:false})]
  const {current,previous}=coverage(rows,[],range,new Date('2026-01-15T01:00'))
  assert.equal(current.cutoff,'23:59:59')
  assert.equal(current.recordedDays,2)
  assert.equal(current.meteredDays,1)
  assert.equal(current.tokensPerMeteredDay,200)
  assert.equal(current.tokensPerMeteredCall,100)
  assert.equal(current.cacheReadOfTotal,.2)
  assert.equal(current.cacheReadOfInput,.4)
  assert.equal(current.positiveCacheReadsOfCalls,1/3)
  assert.equal(current.cacheReadReportedCalls,2)
  assert.equal(previous.tokensPerMeteredDay,null)
  assert.equal(previous.cacheReadOfInput,null)
  assert.equal(previous.positiveCacheReadsOfCalls,null)
  const zero=coverage([day(8,{cacheReadTokens:0,totalTokens:0})],[],range,now).current
  assert.equal(zero.positiveCacheReadsOfCalls,0)
  assert.equal(zero.tokensPerMeteredDay,0)
})

test('calendar windows remain aligned across leap day and offset changes',()=>{
  assert.deepEqual(previousRange({start:'2024-03-01',end:'2024-03-02'}),{start:'2024-02-28',end:'2024-02-29'})
  assert.deepEqual(previousRange({start:'2026-03-09',end:'2026-03-15'}),{start:'2026-03-02',end:'2026-03-08'})
})

test('top session concentration separates linked tokens from total tokens',()=>{
  const linked=day(8,{sessionId:'one',agentType:'codex'})
  const stats=sessionStats([linked,day(9)])
  assert.equal(stats.topShare,.5)
  assert.equal(stats.topShareOfLinked,1)
  assert.equal(sessionStats([day(9)]).topShareOfLinked,null)
})
