import test from 'node:test'
import assert from 'node:assert/strict'
import { isDeepSeekPeak, parseDeepSeek } from '../src/lib/pricing/deepseek.ts'

const table = [
  '## Model Details',
  '| MODEL | MODEL | MODEL | deepseek-flash(1) | deepseek-v4-pro |',
  '| MODEL VERSION | MODEL VERSION | MODEL VERSION | DeepSeek-V4.1-Flash-1214 | DeepSeek-V4-Pro-0813 |',
  '| PRICING(2) | 1M INPUT TOKENS / (CACHE HIT) | OFF-PEAK | $0.01 | $0.02 |',
  '| PRICING(2) | 1M INPUT TOKENS / (CACHE HIT) | PEAK | $0.02 | $0.04 |',
  '| PRICING(2) | 1M INPUT TOKENS / (CACHE MISS) | OFF-PEAK | $1 | $3 |',
  '| PRICING(2) | 1M INPUT TOKENS / (CACHE MISS) | PEAK | $2 | $6 |',
  '| PRICING(2) | 1M OUTPUT TOKENS | PEAK | $10 | $20 |',
  '| PRICING(2) | 1M OUTPUT TOKENS | OFF-PEAK | $5 | $10 |',
  'Peak hours are 01:00 - 04:00 and 06:00 - 10:00 UTC, Monday through Friday, excluding Chinese public holidays.',
].join('\n')

test('DeepSeek parses USD per million by model, usage class and time period', () => {
  const rates = parseDeepSeek(table)
  assert.deepEqual(rates['deepseek-flash'], {
    input: '1', output: '5', read: '0.01', peak: { input: '2', output: '10', read: '0.02' },
  })
  assert.equal(rates['deepseek-v4.1-flash-1214'], rates['deepseek-flash'])
  assert.equal(rates['deepseek-v4-pro-0813'], rates['deepseek-v4-pro'])
  assert.equal(rates['deepseek-v4-pro'].peak.output, '20')
  assert.equal(rates['deepseek-chat'], undefined)
  assert.equal(rates['deepseek-v4-flash'], undefined)
  const aliases = parseDeepSeek(table + '\nThe legacy names `deepseek-v4-flash` and `deepseek-v4-flash-vision-exp` are still accepted and billed at the Flash price.')
  assert.equal(aliases['deepseek-v4-flash'], aliases['deepseek-flash'])
  assert.equal(aliases['deepseek-v4-flash-vision-exp'], aliases['deepseek-flash'])
})

test('DeepSeek rejects unknown schedules, ambiguous models and partial or malformed pricing', () => {
  assert.deepEqual(parseDeepSeek(table.replace('$20', '$33') + '\nOff-peak rates are half of the peak rates.'), {})
  for (const [from, to] of [
    ['04:00', '05:00'], ['UTC', 'CST'], ['deepseek-v4-pro', 'deepseek-flash'],
    ['1M OUTPUT', '1K OUTPUT'], ['$20', ''], ['$20', '$3'], ['$20', '¥20'], ['$20', '$20x'],
    ['(CACHE HIT)', '(CACHE MISS)'], ['| OFF-PEAK |', '| PEAK |'],
  ]) assert.deepEqual(parseDeepSeek(table.replace(from, to)), {}, from)
})

test('DeepSeek peak windows use UTC with exclusive ends, weekends and Chinese holidays', () => {
  const peak = (time, day = '2026-12-15') => isDeepSeekPeak(Date.parse(day + 'T' + time + 'Z') / 1000)
  for (const time of ['01:00:00', '03:59:59', '06:00:00', '09:59:59']) assert.ok(peak(time), time)
  for (const time of ['00:59:59', '04:00:00', '05:59:59', '10:00:00']) assert.equal(peak(time), false, time)
  for (const day of ['2026-02-23', '2026-09-25', '2026-10-10', '2026-12-13', '2027-02-05', '2027-06-09', '2027-10-07']) {
    assert.equal(peak('06:00:00', day), false, day)
  }
  assert.ok(peak('06:00:00', '2027-10-08'))
})
