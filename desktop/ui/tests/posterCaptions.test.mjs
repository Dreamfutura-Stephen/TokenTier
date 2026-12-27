import assert from 'node:assert/strict'
import { test } from 'node:test'
import { listCoverage, posterContent, priceCoverage, reportStyles, posterTypes, selectPosterReport } from '../src/pages/Stats/posterContent.ts'
import { posterCopy } from '../src/pages/Stats/posterCopy.ts'

const data = {
  start: '2026-12-01', end: '2026-12-31', filtered: true, total: 345678, output: 1001,
  calls: 12, excluded: 3, days: 4, share: 74.23, agents: [{ name: 'Codex', total: 345678 }],
  dailyTokens: [100000, 140000, 100000, 0, null, 5678, ...Array(25).fill(0)],
  habits: { hours: Array.from({ length: 24 }, (_, i) => i === 9 ? 15 : 0), minutes: 14, streak: 3 },
  sessions: { sessions: 2, linkedCalls: 13, median: 6.5, p95: 8, distribution: [0, 1, 1, 0, 0, 0] },
  costs: { apiCalls: 10, billed: 6, estimated: 1, unpriced: 3, listCovered: 12 },
}
const render = (style, snapshot = data) => posterContent(snapshot, posterCopy('zh'), '  小林\n', false, style)

test('summary and dimension captions share only their own metrics and keep scope and signature', () => {
  const cases = [
    ['summary', /累计 Token 345,678 · 活跃天数 4\n计量调用 12 · 输出 1,001\n缓存读取 \/ 输入 74\.2%/],
    ['habits', /用量热力图 · 累计 Token 345,678\n活跃天数 4 · 单日最高 Token 140,000 · 计量调用 12/],
    ['sessions', /关联会话数 2\n已关联调用 13 · 调用中位数 6\.5 · 调用 P95 8/],
    ['costs', /API 计价覆盖率 70% · API 调用 10\n有实付记录 6 · 估算计价 1 · 未定价 3/],
  ]
  for (const [style, expected] of cases) {
    const { caption, scope } = render(style)
    assert.match(caption, /^小林 · 2026-12-01 — 2026-12-31/)
    assert.match(caption, expected)
    assert.doesNotMatch(caption, /Codex|Agent 1|undefined|null|NaN/)
    assert.equal(scope, (style === 'summary' || style === 'habits' ? '仅统计已计量的用量' : '全部记录的调用') + ' · 已筛选')
    assert.ok(caption.endsWith(scope + '  #TokenTier'))
  }
  for (const style of ['mixer', 'receipt']) assert.match(render(style).caption, /Codex 100%/)
})

test('activity uses the frozen metered daily values in all languages, including older reports without a calendar', () => {
  for (const locale of ['zh', 'en', 'zh-tw', 'ja', 'ko', 'es', 'fr']) {
    const copy = posterCopy(locale)
    const current = posterContent(data, copy, '', false, 'habits')
    assert.equal(current.peakDay, 140000)
    assert.ok(current.caption.includes(copy('heatmap')))
    assert.ok(current.caption.includes(copy('peakDay') + ' ' + current.exact(current.peakDay)))
    assert.doesNotMatch(current.caption, /09:00|10:00|undefined|NaN/)
    const old = posterContent({ ...data, dailyTokens: undefined }, copy, '', false, 'habits')
    assert.equal(old.peakDay, null)
    assert.ok(old.caption.includes(copy('noDaily')))
    assert.ok(!old.caption.includes(copy('peakDay')))
  }
})

test('missing observations stay unavailable', () => {
  assert.equal(priceCoverage({ apiCalls: 1, billed: 0, estimated: 0, unpriced: 1 }), 0)
  assert.match(render('summary', { ...data, output: null }).caption, /输出 —/)
  assert.doesNotMatch(render('sessions', { ...data, sessions: undefined }).caption, /Codex|关联会话数/)
})

test('no identified API calls uses list coverage for all recorded calls, including unmetered calls', () => {
  const costs = { apiCalls: 0, billed: 0, estimated: 0, unpriced: 0, listCovered: 12 }
  const snapshot = { ...data, costs }
  assert.equal(priceCoverage(costs), null)
  assert.equal(listCoverage(snapshot), 80)
  assert.equal(listCoverage({ ...snapshot, costs: undefined }), null)
  assert.equal(listCoverage({ ...snapshot, calls: 0, excluded: 0 }), null)
  const { caption } = render('costs', snapshot)
  assert.match(caption, /官价覆盖率 80% · 未识别到 API 调用\n有官价的调用 12 · 缺少官价的调用 3\n全部记录的调用 15 · 已筛选/)
  assert.doesNotMatch(caption, /API 计价覆盖率|有实付记录|估算计价|未定价/)
})

test('no linked sessions avoids reporting unavailable quantiles', () => {
  const sessions = { sessions: 0, linkedCalls: 0, median: null, p95: null, distribution: Array(6).fill(0) }
  const { caption } = render('sessions', { ...data, sessions })
  assert.match(caption, /没有可关联的会话/)
  assert.doesNotMatch(caption, /中位数|P95/)
})

const value = {
  total: { USD: 29 }, apiCost: { USD: 9 }, billed: { USD: 7 }, estimated: { USD: 2 },
  plans: { USD: 20 }, equivalent: { USD: 57 }, excluded: 4, listCovered: 12,
  apiBilledCalls: 6, apiEstimatedCalls: 1, filtered: false, cnyPerUsd: 6.7,
}

test('the poster board offers only designs for the source report and defaults to a non-monetary design', () => {
  const snapshot = { ...data, filtered: false }
  const reports = {
    usage: ['mixer', 'receipt'],
    summary: ['summary'],
    habits: ['habits'],
    sessions: ['sessions'],
    costs: ['costs', 'bill', 'value'],
  }
  for (const [report, expected] of Object.entries(reports)) {
    assert.deepEqual(reportStyles(report, snapshot, value), expected)
  }
})

test('poster types follow the original evidence and never augment a saved report with live data', () => {
  const minimal = { ...data, agents: [], sessions: undefined, costs: undefined }
  assert.deepEqual(posterTypes({ data: minimal }), ['summary', 'habits'])
  assert.deepEqual(posterTypes({ data: { ...minimal, habits: undefined } }), ['summary'])
  assert.equal(selectPosterReport({ data: minimal }, 'sessions'), null)
  assert.equal(selectPosterReport({ data: minimal }, 'costs'), null)
  assert.equal(selectPosterReport({ data: minimal }, 'usage'), null)
  assert.deepEqual(posterTypes({ data }), ['summary', 'usage', 'sessions', 'habits', 'costs'])
})

test('switching reports keeps the scope, computes each dimension once, and resets amount previews', () => {
  let sessions = 0, costs = 0
  const source = {
    data: { ...data, sessions: undefined, costs: undefined },
    loadSessions: () => { sessions++; return data.sessions },
    loadCosts: () => { costs++; return { costs: data.costs, comparison: { ...value, filtered: true } } },
  }
  assert.equal(posterTypes(source).length, 5)
  const usage = selectPosterReport(source, 'usage')
  assert.equal(usage.style, 'mixer')
  assert.deepEqual([sessions, costs], [0, 0])
  const cinema = selectPosterReport(usage, 'sessions')
  assert.deepEqual([sessions, costs], [1, 0])
  const pricing = selectPosterReport(cinema, 'costs')
  assert.deepEqual(pricing.styles, ['costs', 'bill', 'value'])
  const radio = selectPosterReport({ ...pricing, style: 'value' }, 'habits')
  assert.deepEqual(radio.styles, ['habits'])
  const again = selectPosterReport(selectPosterReport(radio, 'sessions'), 'costs')
  assert.equal(again.style, 'costs')
  assert.deepEqual(again.data, data)
  assert.deepEqual([sessions, costs], [1, 1])
  assert.equal(source.data.costs, undefined)
})

test('incomplete or mismatched reports never fall back to unrelated or monetary designs', () => {
  for (const report of ['sessions', 'habits', 'costs']) {
    assert.deepEqual(reportStyles(report, { ...data, [report]: undefined }, value), [])
  }
  assert.deepEqual(reportStyles('costs', data), ['costs'])
  assert.deepEqual(reportStyles('costs', data, value), ['costs'])
  assert.deepEqual(reportStyles('costs', data, { ...value, filtered: true, listCovered: 1 }), ['costs'])
  assert.deepEqual(reportStyles('costs', data, { ...value, filtered: true }), ['costs', 'bill', 'value'])
})

test('explicitly selected value poster separates period fees from benchmark and shows both coverage bases', () => {
  const result = posterContent({ ...data, filtered: false }, posterCopy('zh'), '', false, 'value', value)
  assert.deepEqual(result.details, ['本期估算费用 USD 29.00', '同量 API 官价 USD 57.00'])
  assert.equal(result.value, value)
  assert.match(result.caption, /API 实付 USD 7.00 · API 估算 USD 2.00 · 套餐折算 USD 20.00/)
  assert.match(result.caption, /官价覆盖 12\/15 · 未计入费用的调用 4/)
  assert.match(result.caption, /官价仅供比较，不计入费用/)
  assert.doesNotMatch(result.caption, /Codex|Agent|已筛选|节省/)
})

test('filtered cost comparisons omit shared plans, mark missing values and distinguish zero', () => {
  const filtered = { ...value, filtered: true, total: undefined, plans: undefined, estimated: {}, billed: { USD: 0 } }
  const { caption, details } = posterContent(data, posterCopy('zh'), '', false, 'value', filtered)
  assert.deepEqual(details, ['API 调用费用 USD 9.00', '同量 API 官价 USD 57.00'])
  assert.match(caption, /API 实付 USD 0.00 · API 估算 —/)
  assert.match(caption, /已筛选，不含共享套餐/)
  assert.doesNotMatch(caption, /套餐折算|本期估算费用|undefined|null|NaN/)
})

test('cost receipts share only their visible fee breakdown in all supported languages', () => {
  const snapshot = { ...data, filtered: false }
  for (const lang of ['zh', 'en', 'zh-tw', 'ja', 'ko', 'es', 'fr']) {
    const copy = posterCopy(lang)
    const portrait = posterContent(snapshot, copy, '', false, 'bill', value)
    const { money } = portrait
    const headline = [copy('periodCost'), money(value.total)]
    const facts = [
      [copy('planCost'), money(value.plans)],
      [copy('apiActual'), money(value.billed)],
      [copy('apiEstimate'), money(value.estimated)],
    ]
    const note = copy('notIncluded') + ' 4'
    assert.equal(portrait.value, value)
    assert.equal(portrait.details.length, 2)
    assert.deepEqual(portrait.bill, { headline, facts, note })
    for (const text of [portrait.caption, portrait.details.join('\n')]) {
      for (const row of [headline, ...facts]) assert.ok(text.includes(row.join(' ')))
      assert.ok(text.includes(note))
      for (const hidden of [copy('equivalent'), copy('partialPrice'), copy('benchmark'), money(value.equivalent), 'Codex'])
        assert.ok(!text.includes(hidden))
    }
  }
})

test('filtered cost receipts display API fees only and cannot use missing or out-of-scope data', () => {
  const copy = posterCopy('zh')
  assert.equal(copy('bill'), '费用小票')
  const filtered = { ...value, filtered: true, billed: { USD: 0 }, estimated: {}, apiCost: { USD: 0 } }
  const bill = posterContent(data, copy, '', false, 'bill', filtered)
  for (const text of [bill.caption, bill.details.join('\n')]) {
    assert.match(text, /API 调用费用 USD 0\.00/)
    assert.match(text, /API 实付 USD 0\.00 · API 估算 —/)
    assert.match(text, /未计入费用的调用 4/)
    assert.doesNotMatch(text, /本期估算费用|套餐折算|官价|Codex|USD (20|29|57)/)
  }
  assert.match(bill.caption, /已筛选，不含共享套餐/)
  assert.deepEqual(bill.bill.facts, [['API 实付','USD 0.00'],['API 估算','—']])
  for (const invalid of [undefined, value]) {
    const result = posterContent(data, copy, '', false, 'bill', invalid)
    assert.equal(Object.hasOwn(result, 'value'), false)
    assert.doesNotMatch(result.caption, /USD|套餐折算|官价|Codex/)
  }
})

test('other styles never expose amount data even if given a full comparison', () => {
  for (const style of ['mixer','receipt','summary','habits','sessions','costs']) {
    const content = posterContent({ ...data, filtered: false }, posterCopy('zh'), '', false, style, value)
    assert.equal(Object.hasOwn(content, 'value'), false)
    assert.doesNotMatch(content.caption, /USD|同量 API 官价|套餐折算/)
  }
  const missing = posterContent(data, posterCopy('zh'), '', false, 'value')
  assert.equal(Object.hasOwn(missing, 'value'), false)
  assert.doesNotMatch(missing.caption, /USD|Codex|同量 API 官价|套餐折算/)
  const mismatched = posterContent(data, posterCopy('zh'), '', false, 'value', value)
  assert.equal(Object.hasOwn(mismatched, 'value'), false)
  assert.doesNotMatch(mismatched.caption, /USD|套餐折算/)
})

test('all supported languages have style names and localized share actions', () => {
  for (const locale of ['zh', 'en', 'zh-tw', 'ja', 'ko', 'es', 'fr']) {
    const copy = posterCopy(locale)
    for (const key of ['summary', 'habits', 'sessions', 'costs', 'quickShare', 'quickCopy', 'loadFailed', 'loading', 'shareFailed',
      'listCoverage', 'listMissing', 'noApi', 'noSessions', 'bill', 'value', 'costCompare', 'periodCost', 'apiCost', 'apiActual',
      'apiEstimate', 'planCost', 'equivalent', 'benchmark', 'notIncluded', 'privacyValue', 'partialPrice', 'moneyPreview', 'sharedPlanNote',
      'hourlyCost', 'dailyCost', 'monthlyCost', 'equivalentAmount', 'equivalentNote', 'thanks', 'ticket', 'mix', 'statement']) {
      assert.ok(copy(key)?.trim())
      if (locale !== 'en') assert.notEqual(copy(key), posterCopy('en')(key))
    }
  }
})

test('regional language variants select the right script and keep the reference Chinese date and units', () => {
  for (const variant of ['zh', 'zh-CN', 'ZH_Hans', 'zh-Hans-SG']) {
    const copy = posterCopy(variant)
    assert.equal(copy.locale, 'zh-CN')
    assert.equal(copy('thanks'), '谢谢')
    const cn = posterContent(data, copy, '', true)
    assert.equal(cn.dates, '2026-12-01 — 2026-12-31')
    assert.equal(cn.period, '2026.12')
    assert.equal(cn.compact(14155424287), '14.16B')
    assert.equal(cn.agents[0].name, 'Agent 1')
  }
  for (const variant of ['zh-tw', 'zh-Hant', 'zh-Hant-TW', 'zh-HK']) {
    assert.equal(posterCopy(variant).locale, 'zh-TW')
    assert.equal(posterCopy(variant)('thanks'), '謝謝')
  }
  assert.equal(posterCopy('bad-?')('open'), 'Share poster')
  assert.equal(posterCopy('de')('preview'), 'Preview poster')
})

test('numbers, dates, days and comparison prices in captions match localized artwork formatters', () => {
  const copy = posterCopy('fr_FR')
  const fr = posterContent(data, copy, '', false, 'summary')
  assert.equal(copy.locale, 'fr-FR')
  assert.equal(fr.dates, '01/12/2026 — 31/12/2026')
  assert.equal(fr.period, '12/2026')
  assert.match(fr.caption, /Total de tokens 345\s678 · Jours actifs 4/)
  assert.match(fr.caption, /74,2\s%/)
  assert.match(fr.pct(.04), /<0,1\s%/)
  assert.match(fr.pct(99.97), />99,9\s%/)
  assert.match(fr.compact(1234567), /1,23\sM/)
  assert.equal(fr.exact(6.5), '6,5')
  assert.equal(fr.exact(null), '—')
  assert.equal(fr.pct(null), '—')
  assert.equal(fr.money(value.total), 'USD 29,00')
  assert.ok(posterContent({ ...data, filtered: false }, copy, '', false, 'value', value).caption.includes(fr.money(value.total)))
  assert.match(posterContent(data, copy, '', false, 'sessions').caption, /Médiane des appels 6,5/)
  const oneDay = { ...data, end: data.start }
  const jp = posterContent(oneDay, posterCopy('ja-JP'), '', true)
  assert.equal(jp.dates, '2026/12/01')
  assert.equal(jp.period, '12/01')
  assert.match(jp.caption, /ツール 1/)
  assert.match(posterContent(oneDay, posterCopy('ja-JP'), '', false).caption, /Codex/)
  assert.equal(posterContent(oneDay, posterCopy('en-GB'), '', false).dates, '01/12/2026')
})

test('the comparison trend caption omits the itemized costs that only appear on receipts', () => {
  const comparison = { ...value, trend: { unit: 'day', currency: 'USD', points: [
    { date: '2026-12-01', cost: 12, equivalent: 24 }, { date: '2026-12-02', cost: 17, equivalent: 33 },
  ] } }
  const sample = { ...data, filtered: false, end:'2026-12-02' }
  for (const lang of ['zh','en','zh-tw','ja','ko','es','fr']) {
    const copy = posterCopy(lang)
    const result = posterContent(sample, copy, 'Lin', false, 'value', comparison)
    assert.ok(result.caption.startsWith('Lin · '))
    for (const detail of result.details) assert.ok(result.caption.includes(detail))
    for (const label of ['apiActual','apiEstimate','planCost']) assert.ok(!result.caption.includes(copy(label)))
    assert.ok(!Object.hasOwn(result, 'card'))
  }
})
