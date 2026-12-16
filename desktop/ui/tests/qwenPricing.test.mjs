import test from 'node:test'
import assert from 'node:assert/strict'
import { parseQwen } from '../src/lib/pricing/qwen.ts'

function section(rows, family = 'QwenCoder') {
  return `K indicates 1,000 and M indicates 1,000,000
### ${family} <span id="api" />
<Tab title="Singapore">
<table><thead>
<tr><th>Model ID</th><th>Service Deployment Scope</th>
${family === 'Qwen Max' ? '<th>Mode</th><th>Number of input tokens per request</th>' : '<th>Input token range per request</th>'}
<th>Input unit price (per million tokens)</th><th>Output unit price (per million tokens)</th><th>Free quota</th></tr>
${family === 'Qwen Plus' ? '<tr><th>Non-thinking mode</th><th>Thinking mode (chain-of-thought + response)</th></tr>' : ''}
</thead><tbody>${rows}</tbody></table>
</Tab>`
}

const coder = section(String.raw`
<tr><td rowSpan={4}>qwen3-coder-flash</td><td rowSpan={4}>International</td>
<td>0\<Token≤32K</td><td>\$0.3</td><td>\$1.5</td><td>Free</td></tr>
<tr><td>32K\<Token≤128K</td><td>\$0.5</td><td>\$2.5</td></tr>
<tr><td>128K\<Token≤256K</td><td>\$0.8</td><td>\$4</td></tr>
<tr><td>256K\<Token≤1M</td><td>\$1.6</td><td>\$9.6</td></tr>
<tr><td>qwen3-coder-flash</td><td>Global</td><td>0\<Token≤1M</td><td>\$9</td><td>\$99</td><td>-</td></tr>`)

test('Qwen preserves all per-request input bands and derives cache rates from each international price', () => {
  const document = coder.replace('Singapore', 'Beijing').replace('$0.3', '$99') + '\n' + coder
  assert.deepEqual(parseQwen(document), {
    'qwen3-coder-flash': {
      input: '0.3', output: '1.5', read: '0.06', explicitRead: '0.03', write: '0.375',
      tiers: [
        { above: 32000, input: '0.5', output: '2.5', read: '0.1', explicitRead: '0.05', write: '0.625' },
        { above: 128000, input: '0.8', output: '4', read: '0.16', explicitRead: '0.08', write: '1' },
        { above: 256000, input: '1.6', output: '9.6', read: '0.32', explicitRead: '0.16', write: '2' },
      ],
    },
  })
})

test('Qwen Plus uses original non-thinking prices and differentiates explicit-only caching', () => {
  const model = id => `<tr><td>${id} > [Context cache](...)</td><td>International</td><td>No tiered pricing</td>
    <td>Original $0.4<strong>(limited-time 20% discount)</strong></td><td>$1.6</td><td>$4</td><td>-</td></tr>`
  const data = section(['qwen-plus', 'qwen3.6-plus'].map(model).join(''), 'Qwen Plus')
  assert.deepEqual(parseQwen(data), {
    'qwen-plus': { input: '0.4', output: '1.6', read: '0.08', explicitRead: '0.04', write: '0.5' },
    'qwen3.6-plus': { input: '0.4', output: '1.6', read: '0.04', write: '0.5' },
  })
  assert.deepEqual(parseQwen(data.replace('Non-thinking mode', 'Batch')), {})
})

test('Qwen Max mode column cannot introduce batch prices or imply console-only cache rates', () => {
  const data = section(`
    <tr><td>qwen4-max</td><td>International</td><td>Non-thinking and thinking modes</td>
    <td>0<Token≤1M</td><td>$1.5</td><td>$4.5</td><td>-</td></tr>
    <tr><td>qwen3.8-max</td><td>International</td><td>Non-thinking and thinking modes</td>
    <td>0<Token≤1M</td><td>$2</td><td>$6</td><td>-</td></tr>`, 'Qwen Max')
  assert.deepEqual(parseQwen(data), {
    'qwen4-max': { input: '1.5', output: '4.5' },
    'qwen3.8-max': { input: '2', output: '6', write: '2.5' },
  })
  assert.deepEqual(parseQwen(data.replace('Non-thinking and thinking modes', 'Batch')), {})
})

test('Qwen rejects changed units, currencies, malformed ranges and partial tiers', () => {
  for (const [before, after] of [
    ['1,000,000', '1,048,576'], ['per million', 'per thousand'], ['Singapore', 'Beijing'],
    ['$0.3', '¥0.3'], ['≤32K', '≤31K'], ['rowSpan={4}', 'rowSpan={2}'], ['$9.6', 'N/A'],
  ]) assert.deepEqual(parseQwen(coder.replace(before, after)), {}, before)
})
