import assert from 'node:assert/strict'
import test from 'node:test'
import { parseMoonshot } from '../src/lib/pricing/moonshot.ts'

const header = 'columns:[{title:`Model`},{title:`Input`},{title:`Output`},{title:_jsx(Tooltip,{tip:`TTL`,children:`Cached Input`})}'
const page = [
  'Model Inference Pricing',
  header + ',{title:`5m writes`},{title:`1h writes`}],rows:[[' +
    '_jsx(_components.a,{href:`/example`,children:`kimi-k3.1-pro`}),`$1.00 / MTok`,`$5 / MTok`,`$0.10 / MTok`,`$1 / MTok`,`$2 / MTok`]]',
  header + '],rows:[[`kimi-k2.7-code`,`$0.75 / MTok`,`$3 / MTok`,`$0.15 / MTok`]]',
  '1 MTok = 1,000,000 tokens',
].join('\n')

test('Moonshot reads Kimi cache durations and leaves unsupported write prices absent', () => {
  assert.deepEqual(parseMoonshot(page), {
    'kimi-k3.1-pro': { input: '1.00', output: '5', read: '0.10', write: '1', longWrite: '2' },
    'kimi-k2.7-code': { input: '0.75', output: '3', read: '0.15' },
  })
  assert.equal(parseMoonshot(page.replace('$0.10', '$0.0125'))['kimi-k3.1-pro'].read, '0.0125')
})

test('Moonshot rejects broken documents, duplicate IDs, currency and schema changes', () => {
  for (const [old, replacement] of [
    ['1,000,000', '1,000'], ['Input`},{title:`Output', 'Output`},{title:`Input'],
    ['$0.75', '¥0.75'], ['$0.75', '$0'], ['kimi-k2.7-code', 'kimi-k3.1-pro'],
    ['`$2 / MTok`', ''], ['1h writes', '2h writes'],
  ]) assert.deepEqual(parseMoonshot(page.replace(old, replacement)), {})
})
