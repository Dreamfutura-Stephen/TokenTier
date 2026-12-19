import test from 'node:test'
import assert from 'node:assert/strict'
import { apiDeductions } from '../src/lib/billing.ts'
import { quotaRows } from '../src/lib/quota.ts'
import { quotaData, groupSubscriptions } from '../src/pages/Stats/quotaData.ts'

const price = {model:'*',input:'2',output:'8',read:'0.5',write:'4'}
const rule = {from:1,kind:'model',unit:'USD',currency:'CNY',paid:'6',credited:'1',multiplier:'1.5',prices:[price]}
const account = {id:'a', name:'A', mode:'api', rules:[rule],apiQuota:{unit:'CNY', remaining:100,limit:200},apiQuotaFrom:10}
const config = {accounts:[account],assignments:[{id:'bind',accountId:'a',agentType:'codex',from:1}]}
const row = {timestampSecs:11,agentType:'codex',eventId:'x',planType:'api',model:'custom',status:'200',totalTokens:1e6,promptTokens:6e5,completionTokens:1e5,cacheReadTokens:2e5,cacheWriteTokens:1e5}
const balance = (logs, changes={}) => apiDeductions(logs,{...config,accounts:[{...account,...changes}]},100).get('a')
test('one deduplicated usage stream, rate revisions and a stable opening balance across views',()=>{
  const logs = [row,row,{...row,eventId:'old',timestampSecs:9},{...row,eventId:'bad',status:'500'},{...row,eventId:'sub',planType:'subscription'},{...row,eventId:'future',timestampSecs:101}]
  assert.equal(balance(logs).remaining,77.5)
  assert.equal(balance(logs).remaining,77.5)
  assert.equal(balance(logs,{apiQuotaFrom:12}).remaining,100)
  assert.equal(balance([row,{...row,eventId:'y',timestampSecs:13}],{rules:[rule,{...rule,from:12,multiplier:'1'}]}).remaining,62.5)
  const view=quotaRows(undefined,[],[],config,100,apiDeductions(logs,config,100))[0]
  assert.equal(view.quota.remaining,77.5)
  assert.equal(view.tokens,undefined)
  assert.equal(quotaData(undefined,{},100,[],config,new Map(),apiDeductions(logs,config,100)).rows[0].current,77.5)
  assert.equal(account.apiQuota.remaining,100)
})
test('actual charges take precedence, no double conversions or unsupported currency guesses',()=>{
  assert.equal(balance([{...row,billedAmount:'3.2',billedCurrency:'CNY'}]).remaining,96.8)
  assert.equal(balance([{...row,debit:'1',debitUnit:'USD'}]).remaining,94)
  assert.equal(balance([{...row,billedAmount:'10',billedCurrency:'EUR'}]).skipped,1)
  assert.equal(balance([{...row,billedAmount:'1000',billedCurrency:'CNY'}]).remaining,0)
  assert.equal(balance([row],{rules:[]}).skipped,1)
  assert.equal(balance([row],{apiQuota:{unit:'USD',remaining:10}}).remaining,6.25)
})
test('counts, tokens and credits never silently convert to money',()=>{
  assert.equal(balance([row],{apiQuota:{unit:'requests',remaining:12}}).remaining,11)
  assert.equal(balance([row],{apiQuota:{unit:'tokens',remaining:2e6}}).remaining,1e6)
  assert.equal(balance([row],{apiQuota:{unit:'credits',remaining:50}}).skipped,1)
  assert.equal(balance([row],{apiQuota:{unit:'credits',remaining:50},rules:[{...rule,unit:'积分'}]}).remaining,46.25)
})
test('same subscription keeps all periods but identically named accounts remain distinct',()=>{
 const groups=groupSubscriptions([{id:'minimax:300',subscription:true,minutes:300,name:'MiniMax'},{id:'minimax:10080',subscription:true,minutes:10080,name:'MiniMax'},{id:'account-2',name:'MiniMax',subscription:true},{id:'api',subscription:false}])
 assert.deepEqual(groups.map(group=>group.map(r=>r.id)),[['minimax:300','minimax:10080'],['account-2']])
})
test('an unambiguous configured API channel links usage without matching by model or account name', () => {
  const linked = {...account,channelId:42}
  const data = {accounts:[linked],assignments:[]}
  const log = {...row,channelId:42}
  assert.equal(apiDeductions([log],data,100).get('a').remaining,77.5)
  assert.equal(apiDeductions([{...log,planType:'subscription'}],data,100).get('a').remaining,100)
  assert.equal(apiDeductions([row],data,100).get('a').remaining,100)
  const ambiguous = {...data,accounts:[linked,{...linked,id:'b'}]}
  assert.equal(apiDeductions([log],ambiguous,100).get('a').remaining,100)
})
