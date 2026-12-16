import test from 'node:test'
import assert from 'node:assert/strict'
import { applyLocalConfig, channelUsage, currentWindows } from '../src/lib/localChannels.ts'

const log = { provider:'OpenAI', agentType:'codex', timestampSecs:20, totalTokens:3 }
const snapshot = {
  channels:[{agentType:'codex',provider:'openai',planType:'subscription',since:10}],
  quota:{checked:10, windows:[{minutes:300,remaining:0,reset:25},{minutes:10080,remaining:90,reset:400}]}
}

test('local defaults apply only after configuration and never override recorded routes', () => {
  const rows = [log,{...log,planType:'api'},{...log,timestampSecs:9},{...log,provider:'alternative'},
    {...log,agentType:'claude'},{...log,channelId:1},{...log,billingAccountId:'manual'}]
  const result = applyLocalConfig(rows,snapshot)
  assert.equal(result[0].planType,'subscription')
  assert.deepEqual(result.slice(1), rows.slice(1))
  assert.deepEqual(applyLocalConfig(rows),rows)
})

test('separate API and subscription even under a broad API assignment', () => {
  const config = {accounts:[{id:'a',name:'API account',mode:'api',rules:[]}], assignments:[{agentType:'codex',accountId:'a',from:1}]}
  const rows = channelUsage(applyLocalConfig([log,log,{...log,planType:'api'}],snapshot),config)
  assert.deepEqual(rows.map(r=>[r.mode,r.provider,r.tokens]),[['subscription','OpenAI',6],['api','API account',3]])
})

test('remaining zero is a real reading, expired or stale windows are omitted', () => {
  assert.deepEqual(currentWindows(snapshot,20).map(w=>w.remaining),[0,90])
  assert.deepEqual(currentWindows(snapshot,25).map(w=>w.remaining),[90])
  assert.deepEqual(currentWindows(snapshot,251),[])
  assert.deepEqual(currentWindows(undefined,10),[])
})
