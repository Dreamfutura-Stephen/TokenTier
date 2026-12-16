import test from 'node:test'
import assert from 'node:assert/strict'
import { bundled } from '../src/lib/pricing/bundled.ts'
import { bundledMedia } from '../src/lib/pricing/mediaRates.ts'
import { quote } from '../src/lib/pricing/quote.ts'
import { priceModels, textBands, mediaItem } from '../src/pages/Stats/priceRows.ts'

test('text bands match the billing engine on both sides of every context threshold', () => {
  for (const { id, rate } of priceModels(bundled, false)) {
    if (rate.peak) continue
    for (const band of textBands(rate)) {
      for (const input of [band.from + 1, band.to ?? band.from + 1000]) {
        const priced = quote({ model: id, promptTokens: input, completionTokens: 0, totalTokens: input })
        assert.equal(priced?.prices[0], band.rates.input, id)
        assert.equal(priced?.prices[1], band.rates.output, id)
      }
    }
  }
})

test('all peak, explicit cache, long-write and zero rates are preserved', () => {
  const bands = textBands(bundled.deepseek['deepseek-flash'])
  assert.deepEqual(bands.map(r => [r.period,r.rates.read]), [['offPeak','0.003'],['peak','0.006']])
  assert.equal(textBands(bundled.qwen['qwen3.7-flash'])[0].rates.explicitRead, '0.003')
  assert.equal(textBands(bundled.openai['gpt-6.3-astra'])[0].rates.longWrite, '20.00')
  assert.equal(textBands(bundled.zai['glm-4.7-flash'])[0].rates.input, '0')
})

test('a new catalog is reflected for both text and media without changing built-in media', () => {
  const catalog = { ...bundled, openai: { 'gpt-test': {input:'0.00012',output:'2'} },
    media: { openai: { ...bundledMedia.openai, 'whisper-1': {minute:'0.0075'} } } }
  const models = priceModels(catalog, true)
  assert.equal(priceModels(catalog, false).find(m => m.id === 'gpt-test').rate.input, '0.00012')
  assert.equal(models.find(m => m.id === 'whisper-1').rate.minute, '0.0075')
  assert.equal(models.find(m => m.id === 'whisper-1').source, 'media-openai')
  assert.equal(models.find(m => m.id === 'gpt-image-1').source, undefined)
  assert.equal(models.find(m => m.id === 'grok-imagine-video').source, undefined)
  assert.equal(models.find(m => m.id === 'doubao-seedance-2.0').currency, 'CNY')
  assert.equal(models.find(m => m.id === 'dreamina-seedance-2-0-260128').currency, 'USD')
})

test('media prices distinguish per-second, per-minute, image, character and video token rates', () => {
  assert.equal(mediaItem('grok-imagine-video','720p').unit,'second')
  assert.equal(mediaItem('whisper-1','minute').unit,'minute')
  assert.equal(mediaItem('tts-1','characters').unit,'millionChars')
  assert.equal(mediaItem('doubao-seedream-5.5','medium').unit,'image')
  assert.equal(mediaItem('doubao-seedance-2.0','720pVideo').unit,'millionTokens')
  assert.equal(mediaItem('doubao-seedance-2.0','720pVideo').label,'withVideo')
  assert.equal(mediaItem('doubao-seedance-2.0','720p').label,'withoutVideo')
  assert.equal(mediaItem('gpt-image-2','imageOut').unit,'millionTokens')
})
