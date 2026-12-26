import test from 'node:test'
import assert from 'node:assert/strict'
import { followUp,makeGoal,scopedLogs } from '../src/pages/Stats/followUpData.ts'
import { createUsagePlanResolver } from '../src/lib/usagePlan.ts'

const config = {accounts:[],assignments:[]}
const at = day => new Date(day+'T12:00')
const event = (day,overrides={}) => ({timestampSecs:+at(day)/1000,totalTokens:20,promptTokens:20,completionTokens:0,
  model:'gpt-4o',agentName:'Codex',agentType:'codex',provider:'OpenAI',projectId:'p',...overrides})
const scope = {start:'2024-02-01',end:'2024-02-07',projectId:'p',model:'gpt-4o',agent:'Codex'}
const entry = {scope,access:'local',asOf:at(scope.end).toISOString(),result:{recommendations:['first','second']},
  evidence:{E1:{current:{calls:4,days:2,measured:3,tokens:120,prices:{pricedCalls:2}}}}}
const goal = makeGoal(entry,1,'perCall',at('2024-02-28'))
const logs = [event('2024-02-28'),event('2024-02-29'),event('2024-03-06',{usageAvailable:false}),
  event('2024-03-01',{projectId:null}),event('2024-03-02',{model:'other'}),event('2024-03-07')]
test('one recommendation uses frozen measured baseline and seven local dates after enrollment',()=>{
  assert.equal(goal.start,'2024-02-29')
  assert.equal(goal.end,'2024-03-06')
  assert.equal(goal.suggestion,'second')
  assert.deepEqual(goal.baseline,{calls:4,days:2,measured:3,priced:2,value:40})
  const check = day => followUp(JSON.parse(JSON.stringify(goal)),logs,config,'local',at(day))
  assert.equal(check('2024-02-28').status,'waiting')
  assert.equal(check('2024-02-29').current.calls,1)
  assert.equal(check('2024-03-06').delta,null)
  const result = check('2024-03-07')
  assert.equal(result.status,'complete')
  assert.equal(result.delta,-20)
  assert.equal(result.current.calls,2)
  assert.equal(result.current.measured,1)
  assert.equal(result.current.days,2)
  assert.equal(typeof result.current.priced,'number')
})
test('no pricing when omitted, no missing-day imputation or empty comparison',()=>{
  const current = {...entry.evidence.E1.current,prices:undefined}
  const goal = makeGoal({...entry,evidence:{E1:{current}}},0,'callsPerDay',at('2024-02-28'))
  assert.equal(goal.baseline.value,2)
  const result = followUp(goal,logs,config,'local',at('2024-03-07'))
  assert.equal(result.current.priced,undefined)
  assert.equal(result.delta,-1)
  assert.equal(followUp(goal,[],config,'local',at('2024-03-07')).delta,null)
})
test('changed authorization, time zone or metric version cannot expose a comparison',()=>{
  const check = (goal,access) => followUp(goal,logs,config,access,at('2024-03-07'))
  assert.equal(check(goal,'other'),null)
  assert.equal(check({...goal,access:''},''),null)
  assert.equal(check({...goal,version:2},'local'),null)
  assert.equal(check({...goal,zone:'other'},'local'),null)
})
test('scope honors unassigned projects, account, plan, agent, model, unavailable filters',()=>{
  const row = logs[0]
  assert.deepEqual(scopedLogs(logs,{...scope,projectId:''},config),[logs[3]])
  const plan = createUsagePlanResolver(config)(row).id
  assert.deepEqual(scopedLogs([row],{...scope,plan},config),[row])
  for(const filter of [{plan:'deleted'},{agent:'other'},{billing:{mode:'all',account:'gone'}},{bucket:0},{source:'excluded'}]) {
    assert.deepEqual(scopedLogs(logs,{...scope,...filter},config),[])
  }
})
test('scope keeps a single billing account and separates missing from zero measured usage',()=>{
  const one = {...logs[0],billingAccountId:'one'}, two = {...logs[0],billingAccountId:'two'}
  const config = {accounts:['one','two'].map(id=>({id,name:id,mode:'api',rules:[]})),assignments:[]}
  const selected = {...scope,billing:{mode:'api',account:'one'}}
  assert.deepEqual(scopedLogs([one,two],selected,config),[one])
  const measured = [event(goal.end,{totalTokens:0,promptTokens:0})]
  const result = followUp(goal,measured,config,'local',at('2024-03-07'))
  assert.equal(result.delta,-40)
  assert.equal(followUp(goal,[logs[2]],config,'local',at('2024-03-07')).delta,null)
})
