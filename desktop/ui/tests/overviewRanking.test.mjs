import test from 'node:test'
import assert from 'node:assert/strict'
import { rankingData, topRanked, modelColorOrder, modelStack, seriesColor } from '../src/pages/Workbench/rankingData.ts'

const config = { accounts: [], assignments: [] }
const modelLogs = Array.from({ length: 6 }, (_, index) => ({
  model: 'model-' + index, totalTokens: index + 1, agentName: 'Codex',
}))

test('top five percentages use all groups and calls include missing token counts', () => {
  const logs = [...modelLogs, { model: 'other', agentName: 'Codex', usageAvailable: false }]
  const top = topRanked(rankingData(logs, 'model', 'tokens', config), '')
  assert.equal(top.length, 5)
  assert.equal(top[0].share, 6 / 21)
  assert.equal(top[4].value, 2)
  assert.equal(topRanked(rankingData(logs, 'agent', 'calls', config), '')[0].value, 7)
})

test('project ranks keep distinct project IDs and separate currencies without inventing missing costs', () => {
  const base = { planType: 'api', model: 'm', projectName: 'app', projectId: 'first', billedCurrency: 'CNY', billedAmount: '4' }
  const data = rankingData([
    base,
    { ...base, projectId: 'second', billedAmount: '5' },
    { ...base, billedCurrency: 'USD', billedAmount: '9' },
    { ...base, projectId: 'third', billedAmount: undefined },
  ], 'project', 'actual', config)
  assert.equal(data.covered, 3)
  assert.deepEqual(data.currencies, ['CNY', 'USD'])
  assert.deepEqual(topRanked(data, 'CNY').map(row => row.value), [5, 4])
  assert.equal(topRanked(data, 'USD')[0].share, 1)
})

test('equivalent price is separate from API charges', () => {
  const account = { id: 'api', mode: 'api', rules: [{
    kind: 'tokens', from: 1, unit: 'tokens', paid: '1', credited: '1', packSize: '1000000', currency: 'USD',
  }] }
  const logs = [{ model: 'demo', totalTokens: 100, billingAccountId: 'api', timestampSecs: 10 }]
  const pricing = { ...config, accounts: [account] }
  assert.equal(topRanked(rankingData(logs, 'model', 'equivalent', pricing), 'USD')[0].value, 0.0001)
  assert.deepEqual(topRanked(rankingData(logs, 'model', 'actual', pricing), 'USD'), [])
})

test('provider totals keep local usage distinct, including missing attribution', () => {
  const logs = [
    { provider: 'deepseek', totalTokens: 25, model: 'a' },
    { provider: 'deepseek', totalTokens: 75, model: 'b' },
    { provider: 'openai', totalTokens: 300, model: 'a' },
    { provider: 'Unknown', totalTokens: 40 },
    { totalTokens: 60 },
  ]
  const data = rankingData(logs, 'provider', 'tokens', config)
  assert.deepEqual(topRanked(data, '').map(r => [r.id, r.share]), [['openai',.6],['deepseek',.2],['',.2]])
})

test('hourly model segments keep identities across periods and metrics, including the sixth model', () => {
  const colors = modelColorOrder(modelLogs)
  const logs = [modelLogs[2], modelLogs[0], modelLogs[5], modelLogs[0]]
  const tokens = modelStack(rankingData(logs, 'model', 'tokens', config), colors, '')
  assert.equal(tokens.total, 11)
  assert.deepEqual(tokens.rows.map(r => [r.id, r.index, r.value, r.calls, r.share]), [
    ['model-5', 0, 6, 1, 6/11], ['model-2', 3, 3, 1, 3/11], ['model-0', 5, 2, 2, 2/11],
  ])
  const calls = modelStack(rankingData(logs, 'model', 'calls', config), colors, '')
  assert.equal(calls.total, 4)
  assert.equal(calls.rows.at(-1).index, 5)
  assert.equal(calls.rows.at(-1).share, .5)
  const all = modelStack(rankingData(modelLogs, 'model', 'tokens', config), colors, '')
  assert.equal(all.rows.length, 6)
  assert.equal(all.total, 21)
  assert.equal(new Set(all.rows.map(row => seriesColor(row.index))).size, 6)
})

test('unreported tokens are distinct from zero and very small shares are not lost', () => {
  const logs = [
    {model:'missing',usageAvailable:false}, {model:' zero ',totalTokens:0},
    {model:'tiny',totalTokens:1}, {model:'big',totalTokens:999999},
  ]
  const colors = modelColorOrder(logs)
  const series = modelStack(rankingData(logs, 'model', 'tokens', config), colors, '')
  assert.equal(series.total, 1000000)
  assert.equal(series.rows.find(r => r.id === 'tiny').share, 1e-6)
  assert.equal(series.rows.find(r => r.id === 'zero').value, 0)
  assert.equal(series.rows.find(r => r.id === 'missing').share, null)
  assert.equal(modelStack(rankingData([logs[0]], 'model', 'tokens', config), colors, '').total, null)
  assert.equal(modelStack(rankingData([logs[1]], 'model', 'tokens', config), colors, '').total, 0)
})

test('a price stack accounts only for the selected currency and does not invent an amount', () => {
  const logs = [
    {model:'one',planType:'api',billedCurrency:'CNY',billedAmount:'0.01'},
    {model:'two',planType:'api',billedCurrency:'USD',billedAmount:'22'},
    {model:'three',planType:'api',billedCurrency:'CNY',billedAmount:'0.03'},
  ]
  const data = rankingData(logs, 'model', 'actual', config)
  const colors = modelColorOrder(logs)
  const cny = modelStack(data, colors, 'CNY')
  assert.equal(cny.total, .04)
  assert.equal(cny.rows.find(r => r.id === 'one').share, .25)
  assert.equal(cny.rows.find(r => r.id === 'two').value, null)
  assert.equal(modelStack(data, colors, 'USD').total, 22)
})
