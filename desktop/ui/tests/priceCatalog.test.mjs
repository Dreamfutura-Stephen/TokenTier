import assert from 'node:assert/strict'
import test from 'node:test'
import { resolveBilling, summarizeBilling } from '../src/lib/billing.ts'
import { billingDisplay } from '../src/lib/billingDisplay.ts'
import { rankingData } from '../src/pages/Workbench/rankingData.ts'
import { bundled } from '../src/lib/pricing/bundled.ts'
import { findModel, quote } from '../src/lib/pricing/quote.ts'
import { parseAnthropic, parseOpenAI } from '../src/lib/pricing/standard.ts'
import { checkSheet, dueSources, loadPrices, updatePrices } from '../src/lib/pricing/sync.ts'

const empty = { accounts: [], assignments: [] }
const call = {
  agentType: 'codex', planType: 'subscription', model: 'openai/gpt-6.3-astra',
  timestampSecs: Date.parse('2026-12-15T02:00:00Z') / 1000,
  promptTokens: 10000, cacheReadTokens: 200000, completionTokens: 1000, totalTokens: 211000,
}

test('an unconfigured subscription gets list price without API spend', () => {
  const cost = billingDisplay([call], empty)
  assert.equal(cost.equivalentText, 'USD 0.20')
  assert.equal(cost.actualText, '—')
  assert.equal(cost.apiCount, 0)
  assert.equal(cost.priced, 0)
  assert.equal(rankingData([call], 'model', 'equivalent', empty).rows[0].values.USD, 0.2)
  for (const model of ['gpt-6.3-astra-2026-12-11', 'GPT-6.3-ASTRA']) {
    assert.equal(billingDisplay([{ ...call, model, planType: undefined }], empty).equivalentText, 'USD 0.20')
  }
})

test('long input tiers include cache and exclude output, per call before aggregation', () => {
  const edge = { ...call, cacheReadTokens: 262000, totalTokens: 273000 }
  const long = { ...edge, cacheReadTokens: 262001, totalTokens: 273001 }
  assert.equal(summarizeBilling([edge, edge], empty, 7).equivalentAmounts.USD, '0.4496000')
  assert.equal(summarizeBilling([long], empty, 7).equivalentAmounts.USD, '0.4296008')
  assert.equal(quote({ ...edge, model: 'models/gemini-3.1-pro-preview' }).prices[0], '4.00')
  assert.equal(quote({ ...edge, model: 'claude-haiku-5-5' }).prices[0], '0.50')
})

test('cache writes split short and long tokens exactly once', () => {
  const log = { ...call, model: 'anthropic/claude-sonnet-4-5-20250929', agentType: 'claude',
    cacheWriteTokens: 10000, cacheWriteLongTokens: 4000, totalTokens: 221000 }
  assert.deepEqual(quote(log).counts, [10000, 1000, 200000, 6000, 4000])
  assert.equal(billingDisplay([log], empty, 4).equivalentText, 'USD 0.1515')
  assert.equal(quote({ ...log, cacheWriteLongTokens: 12000 }), undefined)
  assert.equal(billingDisplay([{ ...log, cacheWriteLongTokens: null }], empty, 4).equivalentText, 'USD 0.1425')
})

test('peak changes the equivalent only, including tiny cache charges', () => {
  const log = { ...call, model: 'deepseek-flash', planType: 'api', agentType: 'dsh', billedAmount: '1.77', billedCurrency: 'CNY' }
  const off = { ...log, timestampSecs: log.timestampSecs + 12 * 3600 }
  const result = summarizeBilling([log, off], empty, 6)
  assert.equal(result.equivalentAmounts.USD, '0.008100')
  assert.equal(result.actualAmounts.CNY, '3.540000')
  assert.equal(billingDisplay([{ ...off, promptTokens: 0, completionTokens: 0, cacheReadTokens: 1, totalTokens: 1 }], empty, 4).equivalentText, 'USD 0.000000003')
})

test('MiniMax Code keeps a separate DeepSeek channel but shares only its public reference price', () => {
  const direct = { ...call, model: 'DeepSeek-Flash', agentType: 'dsh', provider: 'deepseek',
    planType: 'api', billedAmount: '1.77', billedCurrency: 'CNY' }
  const local = { ...call, model: 'minimax/DeepSeek-Flash', agentType: 'minimax', provider: 'minimax',
    eventId: 'minimax:abcd1234', planType: undefined }
  assert.equal(resolveBilling(local, empty).mode, 'unknown')
  assert.deepEqual(quote(local), quote(direct))
  const config = { ...empty, catalog: { ...bundled, deepseek: { 'deepseek-flash': { input: '1', output: '5', read: '0.01' } } } }
  const result = summarizeBilling([local, direct], config, 4)
  assert.deepEqual(result.equivalentAmounts, { USD: '0.0340' })
  assert.deepEqual(result.actualAmounts, { CNY: '1.7700' })
  assert.equal(result.apiCount, 1)
  const { rows } = rankingData([local, direct], 'model', 'equivalent', config)
  assert.deepEqual(rows.map(r => [r.label, r.values.USD]), [[local.model, 0.017], [direct.model, 0.017]])
  assert.equal(findModel(local.model), undefined)
  for (const patch of [{ provider: 'deepseek' }, { agentType: 'claude' }, { channelId: 1 },
    { eventId: undefined }, { eventId: 'gateway:1' }, { model: 'minimax/gpt-6.3-astra' },
    { model: 'minimax/deepseek/deepseek-flash' }, { model: 'minimax/deepseek-unknown' }]) {
    assert.equal(quote({ ...local, ...patch }), undefined)
  }
})

test('official reference rates never apply the recharge multiplier, debit or monthly fee', () => {
  const rule = { kind: 'tokens', from: 1, unit: 'points', packSize: '1000', paid: '2', credited: '5', currency: 'CNY' }
  const config = { ...empty, accounts: [{ id: 'a', mode: 'api', rules: [rule] }] }
  const row = { ...call, billingAccountId: 'a' }
  const cost = summarizeBilling([row], config)
  assert.deepEqual(cost.equivalentAmounts, { USD: '0.20' })
  assert.deepEqual(cost.amounts, { CNY: '84.40' })
  assert.equal(cost.actualCount, 0)
  const withDebit = { ...row, debit: '5', debitUnit: 'points' }
  const updated = { ...bundled, openai: { 'gpt-6.3-astra': { input: '9', output: '40', read: '0.4' } } }
  const priced = billingDisplay([withDebit], { ...config, catalog: updated })
  assert.equal(priced.equivalentText, 'USD 0.21')
  assert.equal(priced.actualText, 'CNY 2.00')
  assert.equal(rankingData([withDebit], 'model', 'equivalent', { ...config, catalog: updated }).rows[0].values.USD, 0.21)
})

test('an unknown SKU, incomplete breakdown or inconsistent total never inflates coverage', () => {
  const bad = [{model:'codex-auto-review'}, {model:'gpt-6.3-astra-other'}, {model:'unknown/gpt-6.3-astra'},
    {totalTokens: 2}, {promptTokens: null}, {completionTokens: -1}, {usageAvailable:false}, {cacheReadTokens:null}]
  const result = summarizeBilling([call, ...bad.map(change => ({ ...call, ...change }))], empty)
  assert.equal(result.equivalentCount, 1)
  assert.equal(result.equivalentAmounts.USD, '0.20')
})

const openai = [
  'Prices per 1M tokens.', '### Standard pricing data',
  '| Model | Short context input | Short context output | Short context cached input | Short context 30m write | Short context 12h write | Long context input | Long context output | Long context cached input | Long context 30m write | Long context 12h write |',
  '| gpt-6.3-astra | $9 | $40 | $0.40 | $10 | $20 | $16 | $60 | $0.8 | $20 | $40 |',
  '| Model | Input | Output | Cached input |',
  ...Array.from({length: 24}, (_, i) => '| gpt-' + i + '-test | $2 | $3 | $0.50 |'),
  '### Fast pricing data', '| gpt-6.3-astra | $100 | $200 | $2 |',
  'Short context: ≤272K input tokens. Long context: >272K input tokens.',
].join('\n')

test('official column labels guard against renamed or swapped fields and additional tiers', () => {
  const next = parseOpenAI(openai)['gpt-6.3-astra']
  assert.equal(next.input, '9')
  assert.equal(next.long.read, '0.8')
  const updated = openai.split('Short context:')[0] + 'Use **Short** for up to 272,000 input tokens. Above that, use **Long** where available.'
  assert.deepEqual(parseOpenAI(updated), parseOpenAI(openai))
  assert.deepEqual(parseOpenAI(updated.replace('272,000', '272')), {})
  assert.deepEqual(parseOpenAI(openai.replace('Short context input', 'Output')), {})
  const claude = [
    'All prices are in USD.', '## Model pricing', '',
    '| Model | Base input tokens | 5m cache writes | 1h cache writes | Cache hits and refreshes | Output tokens |',
    '| --- | --- | --- | --- | --- | --- |',
    '| Claude Sonnet 5.5 | $2 / MTok | $2.5 / MTok | $4 / MTok | $0.1 / MTok<sup>2</sup> | $10 / MTok |',
  ].join('\n')
  assert.deepEqual(parseAnthropic(claude)['claude-sonnet-5-5'], { input:'2', write:'2.5', longWrite:'4', read:'0.1', output:'10' })
  assert.deepEqual(parseAnthropic(claude.replace('5m cache writes','Output')), {})
  for (const [key, sheet] of Object.entries(bundled)) assert.equal(checkSheet(key, sheet), true)
  for (const invalid of [{ input:'-1' }, { read: undefined }, { long: undefined }]) {
    const copy = structuredClone(bundled.openai)
    Object.assign(copy['gpt-6.3-astra'], invalid)
    assert.equal(checkSheet('openai', copy), false)
  }
})

test('refresh isolates failures, retains last good prices offline and schedules checks per provider', async () => {
  const db = new Map()
  const prior = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', {configurable: true, value: {
    getItem: k => db.get(k), setItem: (k,v) => db.set(k,v),
  }})
  try {
    const start = call.timestampSecs * 1000, hour = 3600000
    const initial = loadPrices(start)
    const sources = dueSources(initial, start)
    const result = await updatePrices(initial, sources, async name => {
      if (name === 'openai') return openai
      if (name === 'google') throw Error('offline')
      return '<html>invalid</html>'
    }, start)
    assert.equal(result.checked.openai, start)
    assert.equal(Object.keys(result.failed).length, sources.length - 1)
    assert.equal(result.catalog.anthropic, bundled.anthropic)
    assert.deepEqual(dueSources(result, start + hour - 1), [])
    assert.deepEqual(dueSources(result, start + hour), sources.slice(1))
    assert.deepEqual(dueSources(result, start + 24 * hour), sources)
    const restored = loadPrices(start + 1)
    assert.equal(restored.catalog.openai['gpt-6.3-astra'].input, '9')
    const offline = await updatePrices(restored, ['openai'], async () => '', start + 24 * hour)
    assert.equal(offline.catalog.openai['gpt-6.3-astra'].input, '9')
    assert.equal(offline.checked.openai, start)
    db.set([...db.keys()][0], '{')
    assert.equal(loadPrices(start + 1).catalog.openai, bundled.openai)
  } finally {
    if (prior) Object.defineProperty(globalThis, 'localStorage', prior)
    else delete globalThis.localStorage
  }
})
