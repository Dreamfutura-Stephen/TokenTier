import test from 'node:test'
import assert from 'node:assert/strict'
import { summarizeBilling } from '../src/lib/billing.ts'
import { quote } from '../src/lib/pricing/quote.ts'
import { bundledMedia, arkModels } from '../src/lib/pricing/mediaRates.ts'
import { loadPrices, checkMediaSheet, updatePrices, dueSources } from '../src/lib/pricing/sync.ts'
import { mediaTotals } from '../src/lib/mediaUsage.ts'
import { quotaRows } from '../src/lib/quota.ts'
import { PROVIDERS } from '../src/lib/providerCatalog.ts'
import { tokenBreakdown } from '../src/lib/usageMetrics.ts'
import { rankingData } from '../src/pages/Workbench/rankingData.ts'

const empty = { accounts: [], assignments: [] }
const log = (model, media, fields = {}) => ({
  model, media, agentType: 'media', agentName: 'Media API', provider: 'OpenAI', planType: 'api',
  status: '200', timestampSecs: 1797410000, usageAvailable: false,
  promptTokens: null, completionTokens: null, totalTokens: 0, ...fields,
})
const tokens = (promptTokens, completionTokens, cacheReadTokens = 0) => ({
  promptTokens, completionTokens, cacheReadTokens, usageAvailable: true,
  totalTokens: promptTokens + completionTokens + cacheReadTokens,
})
const amount = row => summarizeBilling([row], empty, 6).equivalentAmounts
const seedance = log('doubao-seedance-2-0-260128', { durationSeconds: 5, resolution: '720p', hasVideoInput: false },
  { ...tokens(null, 108000), provider: 'Volcengine', billedAmount: '4.20', billedCurrency: 'CNY' })

test('Seedance meters returned video tokens by region, tier and input, keeping actual invoices independent', () => {
  const rows = [seedance, { ...seedance, model: 'byteplus/dreamina-seedance-2-0-260128', billedAmount: undefined }]
  const bill = summarizeBilling(rows, empty, 4)
  assert.deepEqual(bill.equivalentAmounts, { CNY: '4.9680', USD: '0.7560' })
  assert.deepEqual(bill.actualAmounts, { CNY: '4.2000' })
  assert.deepEqual(rankingData(rows, 'model', 'equivalent', empty).currencies, ['CNY', 'USD'])
  assert.deepEqual(amount({ ...seedance, media: { resolution: '1080p', hasVideoInput: true } }), { CNY: '3.348000' })
  const bad = [{ media: {} }, { media: { resolution: '720p' } }, { usageAvailable: false }, { status: '500' },
    { model: 'seedance' }, { model: 'openai/doubao-seedance-2-0-260128' }, { model: 'doubao-seedance-2-0-unknown' },
    { model: 'doubao-seedance-2-0-fast-260128', media: { resolution: '4K', hasVideoInput: true } }]
  for (const change of bad) assert.equal(quote({ ...seedance, ...change }), undefined)
})

test('image text, image and cache tokens are subsets of the same request, not an additional per-image charge', () => {
  const image = log('openai/gpt-image-2-2026-04-21', { generatedImages: 2, imageInputTokens: 220, textInputTokens: 80 }, tokens(300, 3000))
  assert.deepEqual(amount(image), { USD: '0.092160' })
  const cached = { ...image, ...tokens(200, 3000, 100) }
  assert.equal(quote(cached), undefined)
  assert.deepEqual(amount({ ...cached, media: { ...cached.media, cachedImageTokens: 80 } }), { USD: '0.091605' })
  for (const change of [{ textInputTokens: 81 }, { imageInputTokens: -1 }, { imageOutputTokens: 2900 }, { audioInputTokens: 1 }]) {
    assert.equal(quote({ ...image, media: { ...image.media, ...change } }), undefined)
  }
  assert.equal(quote({ ...image, media: { generatedImages: 1 } }), undefined)
  assert.equal(quote({ ...image, totalTokens: 999 }), undefined)
})

test('per-image, per-second and pixel-tier costs leave absent token counters unknown', () => {
  const images = log('seedream-4-5-251128', { generatedImages: 3 })
  const video = log('grok-imagine-video', { durationSeconds: 3.5, inputImages: 2, resolution: '720p', hasVideoInput: false })
  const speech = log('whisper-1', { durationSeconds: 60.5 })
  const voice = log('tts-1-hd', { characters: 5000 })
  const rows = [images, video, voice, speech]
  assert.deepEqual(amount(video), { USD: '0.249000' })
  assert.deepEqual(amount(log('doubao-seedream-5-5-261028', { generatedImages: 2, inputImages: 1, resolution: '2048x2048' })), { CNY: '0.510000' })
  assert.deepEqual(summarizeBilling(rows, empty, 6).equivalentAmounts, { USD: '0.525050' })
  assert.equal(tokenBreakdown(rows).input, null)
  const [quota] = quotaRows(undefined, [], rows, empty, 1797410000)
  assert.equal(quota.tokens, undefined)
  assert.deepEqual(quota.media, mediaTotals(rows))
  assert.deepEqual(quota.media, { image: 3, videoSeconds: 3.5, audioSeconds: 60.5, characters: 5000 })
  for (const row of rows) assert.equal(quote({ ...row, media: {} }), undefined)
  assert.equal(quote(log('tts-1', { characters: 1.5 })), undefined)
  assert.equal(quote(log('whisper-1', { durationSeconds: -1 })), undefined)
  assert.equal(quote(log('grok-imagine-video', { ...video.media, hasVideoInput: true })), undefined)
})

test('audio token models use the modality breakdown, never bill estimates per minute on top', () => {
  const transcribe = log('gpt-4o-transcribe', { durationSeconds: 60, audioInputTokens: 1000 }, tokens(1100, 200))
  assert.deepEqual(amount(transcribe), { USD: '0.008250' })
  assert.deepEqual(amount(log('gpt-4o-mini-tts', {}, tokens(1000, 2000))), { USD: '0.024600' })
  const audio = log('gpt-audio', { audioInputTokens: 100, audioOutputTokens: 500 }, tokens(200, 600))
  assert.deepEqual(amount(audio), { USD: '0.036450' })
  assert.equal(quote({ ...audio, media: { audioInputTokens: 100 } }), undefined)
  assert.equal(quote(log('gpt-4o-transcribe', { durationSeconds: 60 })), undefined)
  assert.deepEqual(amount({ ...transcribe, model: 'gpt-transcribe' }), { USD: '0.004500' })
})

test('unpriced media never inherits a text pack, but a real debit can still be converted', () => {
  const rule = { from: 0, kind: 'tokens', currency: 'CNY', unit: 'points', paid: '1', credited: '10', packSize: '100' }
  const config = { accounts: [{ id: 'a', name: 'Media', mode: 'api', rules: [rule] }], assignments: [] }
  const row = { ...seedance, billingAccountId: 'a', billedAmount: undefined, media: { durationSeconds: 10 } }
  const result = summarizeBilling([row, { ...row, debit: '10', debitUnit: 'points' }], config)
  assert.equal(result.equivalentCount, 0)
  assert.equal(result.actualCount, 1)
  assert.deepEqual(result.amounts, { CNY: '1.00' })
})

test('price feeds require all expected modalities and expose public IDs in provider presets', async () => {
  for (const [source, sheet] of Object.entries(bundledMedia)) {
    assert.equal(checkMediaSheet(source, sheet), true)
    const ids = PROVIDERS.find(p => p.id === source).models
    for (const id of Object.keys(source === 'doubao' ? arkModels : sheet)) assert.ok(ids.includes(id), id)
  }
  const rates = structuredClone(bundledMedia.openai)
  rates['gpt-image-2'].imageOut = '-1'
  assert.equal(checkMediaSheet('openai', rates), false)
  delete rates['gpt-image-2'].imageOut
  assert.equal(checkMediaSheet('openai', rates), false)
  const previous = loadPrices()
  const current = structuredClone(bundledMedia.doubao)
  current['doubao-seedance-2.0']['720p'] = '50'
  previous.catalog.media = { doubao: current }
  let downloads = 0
  const updated = await updatePrices(previous, ['openai', 'media-openai', 'media-doubao'], async () => {
    downloads++
    return 'layout changed'
  }, 1000)
  assert.equal(downloads, 2)
  assert.equal(updated.failed['media-openai'], 1000)
  assert.ok(dueSources(updated, 3601000).includes('media-doubao'))
  assert.deepEqual(summarizeBilling([seedance], { ...empty, catalog: updated.catalog }).equivalentAmounts, { CNY: '5.40' })
})
