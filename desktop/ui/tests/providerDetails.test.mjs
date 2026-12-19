import assert from 'node:assert/strict'
import test from 'node:test'
import { cleanApiAddress, unlinkedApis } from '../src/lib/providerDetails.ts'
import { quotaRows } from '../src/lib/quota.ts'
import { quotaData } from '../src/pages/Stats/quotaData.ts'

test('only HTTP(S) API labels without embedded credentials or parameters are retained', () => {
  assert.equal(cleanApiAddress(' https://EXAMPLE.com/v1/ '), 'https://example.com/v1')
  assert.equal(cleanApiAddress('http://127.0.0.1:8000/v1'), 'http://127.0.0.1:8000/v1')
  for (const invalid of ['https://secret@host/v1','https://host/?key=bad','https://host/#private','file:///tmp','javascript:alert(1)','not a URL']) {
    assert.equal(cleanApiAddress(invalid), undefined)
  }
})

const account = {id:'a', mode:'api', name:'Partner', rules:[], apiQuota:{unit:'USD', remaining:0, limit:10}}
const config = {accounts:[account],assignments:[]}
test('a zero balance stays visible on the provider, overview and insights rows without being counted as consumption', () => {
  const [row] = quotaRows(undefined, [], [], config, 1000)
  assert.equal(row.quota.remaining,0)
  assert.equal(row.quota.percent,0)
  assert.equal(row.manualUnit,'USD')
  assert.equal(row.tokens,undefined)
  const {rows} = quotaData(undefined,{},1000,[],config,new Map())
  assert.equal(rows[0].current,0)
  assert.equal(rows[0].unit,'USD')
  assert.equal(rows[0].status,'manual')
})

test('only active matching API assignments hide the unlinked API suggestion', () => {
  const snapshot = {channels:[],codexMode:'api'}
  const [api] = unlinkedApis(snapshot, config, 10)
  assert.equal(api.provider, 'openai')
  const a = {from:10, until:20, provider:'openai', agentType:'codex', accountId:'a'}
  const withAssignment = {...config, assignments:[a]}
  assert.deepEqual(unlinkedApis(snapshot,withAssignment,10),[])
  assert.deepEqual(unlinkedApis(snapshot,withAssignment,20),[api])
  assert.deepEqual(unlinkedApis(undefined,config,10),[])
  assert.deepEqual(unlinkedApis({...snapshot,codexMode:'subscription'},config,10),[])
})
