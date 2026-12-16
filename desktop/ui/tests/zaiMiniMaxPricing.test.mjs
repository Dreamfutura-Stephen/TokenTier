import test from 'node:test'
import assert from 'node:assert/strict'
import { parseZai, parseMiniMax } from '../src/lib/pricing/vendorTables.ts'

const zaiHeader = [
  'Prices per 1M tokens.', '',
  '| Model | Input | Cached Input | Cached Input Storage | Output |',
  '| :- | :- | :- | :- | :- |',
]
const zai = [
  'All prices are in USD.', '',
  '### Latest Models', ...zaiHeader,
  '| GLM-5.3-FlashX | \\$1 | \\$0.05 | Limited-time Free | \\$3 |', '',
  ...['### Text Models', ...zaiHeader,
    '| GLM-4.5-Flash | Free | Free | Free | Free |',
    '| GLM-4-32B-0414-128K | $0.1 | - | - | $0.1 |',
  ].map(line => '> ' + line), '',
  '### Vision Models', ...zaiHeader,
  '| GLM-4.6V | $5 | $4 | Free | $20 |',
].join('\n')

test('Z.ai prices text and legacy models without charging for storage or inventing a cache rate', () => {
  assert.deepEqual(parseZai(zai), {
    'glm-5.3-flashx': { input: '1', output: '3', read: '0.05' },
    'glm-4.5-flash': { input: '0', output: '0', read: '0' },
    'glm-4-32b-0414-128k': { input: '0.1', output: '0.1' },
  })
})

test('Z.ai rejects different columns, units, corrupt prices and ambiguous model IDs', () => {
  for (const [from, to] of [
    ['USD', 'CNY'], ['1M', '1K'], ['Cached Input |', 'Output |'], ['$0.05', '$0'],
    ['$0.05', '$1 / hour'], ['GLM-4.5-Flash', 'glm-5.3-flashx'], ['Free | Free |', 'Free | $2 |'],
  ]) assert.deepEqual(parseZai(zai.replace(from, to)), {})
})

const miniHeader = [
  '| **Model** | **Input** \\$ / M tokens | **Output** \\$ / M tokens | **Prompt caching Read** \\$ / M tokens |',
  '| :- | :-: | :-: | :-: |',
]
const mini = [
  '## LLM', '', '### Official Models', '', ...miniHeader,
  '| **MiniMax-M4-Highspeed** | $1 | $4 | $0.2 |', '',
  '### Third-Party Models', '', ...miniHeader, '| **Other** | $9 | $4 | $1 |', '',
  '> [accordion] Legacy Models', '>',
  ...['[tab] Standard', '', ...miniHeader,
    '| **MiniMax-M3** ≤ 512k input tokens Permanent 50% off | ~~\\$2~~ \\$1 | $4 | $0.1 |',
    '| **MiniMax-M3** > 512k input tokens\\* Permanent 50% off | $2 | $8 | $0.2 |',
    '', '[tab] Priority', '', ...miniHeader, '| **MiniMax-M3** | $10 | $20 | $1 |',
  ].map(line => '> > ' + line), '',
  '## Video', '### Official Models', ...miniHeader, '| MiniMax-M8 | $1 | $10 | $1 |',
].join('\n')

test('MiniMax selects current standard rates, including both legacy M3 tiers', () => {
  assert.deepEqual(parseMiniMax(mini.replaceAll('\n', '\r\n')), {
    'minimax-m4-highspeed': { input: '1', output: '4', read: '0.2' },
    'minimax-m3': {
      input: '1', output: '4', read: '0.1', above: 512000,
      long: { input: '2', output: '8', read: '0.2' },
    },
  })
})

test('MiniMax rejects priority-only, unmatched tiers, stale units and malformed rows', () => {
  for (const [from, to] of [
    ['[tab] Standard', '[tab] Priority'], ['> 512k', '> 128k'], ['M tokens', '1K tokens'],
    ['~~\\$2~~ \\$1', '~~\\$2~~'], ['$0.2', '$0.2 | $0.1'], ['$4', '-'],
  ]) assert.deepEqual(parseMiniMax(mini.replace(from, to)), {})
  assert.deepEqual(parseMiniMax(mini.split('| **MiniMax-M3** >')[0]), {})
})
