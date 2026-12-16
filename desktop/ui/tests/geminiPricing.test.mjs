import test from 'node:test'
import assert from 'node:assert/strict'
import { parseGemini } from '../src/lib/pricing/gemini.ts'

function section(id, input, output, cache) {
  const row = (label, price) => `<tr><td>${label}</td><td>Free</td><td>${price}</td></tr>`
  return `## Gemini Model {#${id}}
Standard
<table>
<tr><th>Feature</th><th>Free Tier</th><th>Paid Tier, per 1M tokens in USD</th></tr>
${row('Input price', input)}
${row('Output price (including thinking tokens)', output)}
${row('Context caching price', cache)}
${row('Other', '$99')}
</table>
`
}

test('Gemini reads the standard paid text row only, excluding audio, tools and storage', () => {
  const source = section('gemini-2.5-flash-lite', '$0.10 (text / image / video) $0.30 (audio)', '$0.40',
    '$0.01 (text / image / video) $0.03 (audio) $1.00 / 1,000,000 tokens per hour (storage price)')
  const other = section('gemini-4-neon', '$3', '$15', '$0.15 Implicit caching only (explicit caching is not supported).')
  assert.deepEqual(parseGemini(source + other + section('gemini-4-live', '$2', '$3', '$0.1')), {
    'gemini-2.5-flash-lite': { input: '0.10', output: '0.40', read: '0.01' },
    'gemini-4-neon': { input: '3', output: '15', read: '0.15' },
  })
  for (const bad of [source.replace('Standard', 'Batch'), source.replace('USD', 'EUR'),
    source.replace('$0.40', '-$0.40'), source.replace('$0.40', '$0.40 (audio)'),
    source.replace('Context caching price', 'Other'), source.replace('</table>', '')]) {
    assert.deepEqual(parseGemini(bad), {})
  }
})

test('Gemini long-context rates require three matching input thresholds', () => {
  const tier = (low, high) => `$${low}, prompts <= 200k tokens  $${high}, prompts > 200k`
  const source = section('gemini-3.1-pro-preview', tier('2', '4'), tier('12', '18'), tier('0.2', '0.4'))
  assert.deepEqual(parseGemini(source)['gemini-3.1-pro-preview'], {
    input: '2', output: '12', read: '0.2', above: 200000, long: { input: '4', output: '18', read: '0.4' },
  })
  assert.deepEqual(parseGemini(source.replace('> 200k', '> 300k')), {})
  assert.deepEqual(parseGemini(source.replace(tier('2', '4'), '$2')), {})
})

test('Gemini promotional prices switch together when a new standard rate takes effect', () => {
  const promo = (a, b) => `$${a} through December 31, 2026. $${b} starting January 1, 2027.`
  const source = section('gemini-3.8-flash', promo(1, 2), promo(3, 6), promo(0.1, 0.2))
  const at = Date.UTC(2027, 0, 1)
  assert.deepEqual(parseGemini(source, at - 1)['gemini-3.8-flash'], { input: '1', output: '3', read: '0.1' })
  assert.deepEqual(parseGemini(source, at)['gemini-3.8-flash'], { input: '2', output: '6', read: '0.2' })
  assert.deepEqual(parseGemini(source.replace('January 1', 'January 2'), at), {})
})
