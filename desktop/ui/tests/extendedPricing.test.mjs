import test from 'node:test'
import assert from 'node:assert/strict'
import { summarizeBilling } from '../src/lib/billing.ts'
import { bundled } from '../src/lib/pricing/bundled.ts'
import { findModel, quote } from '../src/lib/pricing/quote.ts'
import { checkSheet, loadPrices, updatePrices } from '../src/lib/pricing/sync.ts'
import { parseBytePlus, parseGrok, parseMistral } from '../src/lib/pricing/vendorTables.ts'

const config = { accounts: [], assignments: [] }
function log(model, input, read = 0, write = 0, extended = 0) {
  return {
    model, timestampSecs: 1797386400, planType: 'subscription', agentType: 'codex',
    promptTokens: input, completionTokens: 1000, cacheReadTokens: read,
    cacheWriteTokens: write, cacheWriteLongTokens: extended, totalTokens: input + read + write + 1000,
  }
}

test('offline prices use exact API IDs, documented aliases and matching namespaces only', () => {
  for (const [source, sheet] of Object.entries(bundled)) {
    for (const id of Object.keys(sheet)) assert.equal(quote(log(id, 100))?.source, source, id)
  }
  for (const [name, id] of [
    ['Z-AI/GLM-5.4', 'glm-5.4'], ['minimax/MiniMax-M4', 'minimax-m4'],
    ['moonshotai/kimi-k3', 'kimi-k3'], ['dashscope/qwen-plus', 'qwen-plus'],
    ['x-ai/grok-4.7-latest', 'grok-4.7'], ['mistralai/mistral-large-latest', 'mistral-large-4-0'],
    ['ministral-8b-2512', 'ministral-3-8b-25-12'], ['bytedance/seed-2-0-pro-260328', 'seed-2-0-pro-260328'],
  ]) assert.deepEqual(findModel(name), findModel(id), name)
  for (const name of ['thirdparty/glm-5.4', 'openai/qwen-plus', 'xai/grok-4.7-unknown', 'moonshot-v1-8k',
    'glm-4-flash', 'doubao-seed-2-0-pro-260328', 'mistral-large-2402', 'qwen-plus-batch']) {
    assert.equal(findModel(name), undefined, name)
  }
})

test('free GLM prices are covered, missing prices stay unpriced and official rates do not override a bill', () => {
  const free = log('glm-4.7-flash', 1000, 200)
  const unknown = log('glm-unknown', 1000)
  const result = summarizeBilling([free, unknown], config)
  assert.deepEqual(result.equivalentAmounts, { USD: '0.00' })
  assert.equal(result.equivalentCount, 1)
  assert.deepEqual(result.actualAmounts, {})
  const paid = { ...log('glm-5.4', 10000, 5000), planType: 'api', billedAmount: '0.11', billedCurrency: 'CNY' }
  const bill = summarizeBilling([paid], config, 4)
  assert.deepEqual(bill.equivalentAmounts, { USD: '0.0197' })
  assert.deepEqual(bill.actualAmounts, { CNY: '0.1100' })
  assert.equal(quote(log('mistral-small-2603', 5000, 3000)), undefined)
})

test('Kimi cache durations and inclusive or exclusive context thresholds are per call', () => {
  const kimi = log('kimi-k3.1-pro', 1000, 2000, 1000, 300)
  assert.deepEqual(quote(kimi).counts, [1000, 1000, 2000, 700, 300])
  assert.equal(summarizeBilling([kimi], config, 5).equivalentAmounts.USD, '0.01500')
  for (const [id, edge, low, high] of [
    ['grok-4.7', 199999, '2.00', '4.00'], ['minimax-m3', 512000, '0.30', '0.60'],
    ['seed-2-0-lite-260428', 128000, '0.25', '0.50'],
    ['qwen3-coder-flash', 32000, '0.3', '0.5'], ['qwen3-coder-flash', 128000, '0.5', '0.8'],
    ['qwen3-coder-flash', 256000, '0.8', '1.6'],
  ]) {
    assert.equal(quote(log(id, edge - 100, 100)).prices[0], low)
    assert.equal(quote(log(id, edge - 100, 101)).prices[0], high)
  }
  assert.equal(quote(log('qwen3-coder-flash', 31999, 1)).prices[2], '0.06')
  assert.deepEqual(quote(log('qwen3-coder-flash', 31999, 1, 1)).prices.slice(0, 4), ['0.5', '2.5', '0.05', '0.625'])
})

test('bad prices, lost cache columns, partial tiers and unsorted limits never replace known rates', () => {
  for (const [source, id, patch] of [
    ['zai', 'glm-5.4', { input: '0', output: '0', read: '0' }],
    ['zai', 'glm-4.7-flash', { read: '0.1' }], ['moonshot', 'kimi-k3', { longWrite: undefined }],
    ['qwen', 'qwen-plus', { explicitRead: '-1' }], ['qwen', 'qwen-plus', { tiers: [] }],
    ['qwen', 'qwen3-coder-flash', { tiers: [...bundled.qwen['qwen3-coder-flash'].tiers].reverse() }],
  ]) {
    const copy = structuredClone(bundled[source])
    Object.assign(copy[id], patch)
    assert.equal(checkSheet(source, copy), false, id)
  }
})

test('Grok requires complete price pairs and ignores the image section', () => {
  const text = [
    '### Text API Pricing', '', '| Model | Context | Input / 1M tokens | Cached input / 1M tokens | Output / 1M tokens |',
    '|---|---|---|---|---|', '| grok-test (< 90k prompt tokens) | 200k | $2 | $0.2 | $8 |',
    '| grok-test (≥ 90k prompt tokens) | 200k | $3 | $0.3 | $10 |', '', '### Image & Video Pricing',
  ].join('\n')
  assert.deepEqual(parseGrok(text)['grok-test'], {
    above: 89999, input: '2', read: '0.2', output: '8', long: { input: '3', read: '0.3', output: '10' },
  })
  assert.deepEqual(parseGrok(text.replace('≥ 90k', '≥ 91k')), {})
  assert.deepEqual(parseGrok(text.replace('Cached input', 'Storage')), {})
})

test('Mistral accepts USD per million only and skips third-party model cards', () => {
  const text = [
    '## Generalist models', '', '| Model | Input | Cached input | Output |', '|---|---|---|---|',
    ...['mistral-new', 'other-new'].map(id => '| [Name](/llms/models/' + id + '/llms.txt) | $5 (4€) /M Tokens | - | $10 (8€) /M Tokens |'),
  ].join('\n')
  assert.deepEqual(parseMistral(text), { 'mistral-new': { input: '5', output: '10' } })
  assert.deepEqual(parseMistral(text.replace('/M Tokens', '/K Tokens')), {})
})

test('BytePlus reads only standard Seed token prices and excludes hourly storage', () => {
  const body = [
    'Token prices are **USD per million tokens**', '#### Non\\-audio input', '', '**Standard**', '',
    '|Provider|Model ID|Prompt length (K tokens)|Input|Cached input|Cache storage|Output|',
    '|---|---|---|---|---|---|---|',
    '|ByteDance|\x60seed-test\x60|[0, 32]|$1|$0.2|$0.003|$3|',
    '|||(32, 64]|$2|$0.4|$0.003|$6|', '|Other|foo|[0, 32]|$8|$2|$1|$12|',
  ].join('\n')
  const doc = JSON.stringify({ MDContent: body })
  assert.deepEqual(parseBytePlus(doc), { 'seed-test': {
    input: '1', read: '0.2', output: '3', above: 32000, long: { input: '2', read: '0.4', output: '6' },
  } })
  assert.deepEqual(parseBytePlus(doc.replace('USD', 'CNY')), {})
  assert.deepEqual(parseBytePlus(doc.replace('(32,', '(33,')), {})
})

test('failed vendor refresh retains the last valid sheet while an independent source updates', async () => {
  const initial = loadPrices()
  const text = [
    '## Generalist models', '', '| Model | Input | Cached input | Output |', '|---|---|---|---|',
    ...Object.keys(bundled.mistral).map(id => '| [Name](/llms/models/' + id + '/llms.txt) | $2 (1€) /M Tokens | $0.1 (0.08€) /M Tokens | $3 (2€) /M Tokens |'),
  ].join('\n')
  const result = await updatePrices(initial, ['mistral', 'qwen'], async v => v === 'mistral' ? text : 'invalid', 1234)
  assert.equal(result.failed.qwen, 1234)
  assert.equal(result.catalog.qwen, initial.catalog.qwen)
  assert.equal(result.checked.mistral, 1234)
  assert.equal(quote(log('mistral-large-latest', 50), result.catalog).prices[0], '2')
})
