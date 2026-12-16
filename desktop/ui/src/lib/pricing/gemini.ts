import type { ModelRate } from './types'

// https://aistudio.google.com/docs/pricing.md embeds one HTML table per tier. Only the paid
// column of Standard is comparable to the other vendors' text-token tariffs.
function cell(text: string, now: number) {
  const plain = text.match(/^\$(\d+(?:\.\d+)?)(?: \(text(?: \/ (?:image|video|audio))*\)(?: \$\d+(?:\.\d+)? \(audio\))?)?$/)
  if (plain) return { price: plain[1] }

  const tier = text.match(/^\$(\d+(?:\.\d+)?), prompts <= ([1-9]\d{0,5})k tokens \$(\d+(?:\.\d+)?), prompts > \2k(?: tokens)?$/)
  if (tier) return { price: tier[1], above: Number(tier[2]) * 1000, long: tier[3] }

  const promo = text.match(/^\$(\d+(?:\.\d+)?) through ([A-Za-z]+ \d+, \d{4})\. \$(\d+(?:\.\d+)?) starting ([A-Za-z]+ \d+, \d{4})\.$/)
  if (promo) {
    const start = Date.parse(promo[4] + ' UTC')
    if (start === Date.parse(promo[2] + ' UTC') + 86_400_000) {
      return { price: now < start ? promo[1] : promo[3], start }
    }
  }
}

function standardRates(table: string, now: number): ModelRate | undefined {
  const rows = Array.from(table.matchAll(/<tr>(.*?)<\/tr>/g), row =>
    Array.from(row[1].matchAll(/<t([hd])>(.*?)<\/t\1>/g), item => item[2].trim()))
  const [header, input, output, cache] = rows
  if (header?.join('|') !== 'Feature|Free Tier|Paid Tier, per 1M tokens in USD'
    || input?.length !== 3 || output?.length !== 3 || cache?.length !== 3
    || !/^Input price(?: \(text, image, video\))?$/.test(input[0])
    || output[0] !== 'Output price (including thinking tokens)' || cache[0] !== 'Context caching price') return

  const base = cell(input[2], now)
  const reply = cell(output[2], now)
  const hit = cell(cache[2].split(/ Implicit caching only | \$\d+(?:\.\d+)? \/ 1,000,000 tokens per hour \(storage price\)/)[0], now)
  const valid = (price: string) => /^\d{1,6}(?:\.\d{1,10})?$/.test(price) && Number(price) > 0
  if (!base || !reply || !hit || [base, reply, hit].some(rate =>
    rate.above !== base.above || rate.start !== base.start || !valid(rate.price)
    || (rate.long && !valid(rate.long)))) return

  const rates: ModelRate = { input: base.price, output: reply.price, read: hit.price }
  if (base.above && base.long && reply.long && hit.long) {
    rates.above = base.above
    rates.long = { input: base.long, output: reply.long, read: hit.long }
  }
  return rates
}

export function parseGemini(text: string, now = Date.now()): Record<string, ModelRate> {
  const models: Record<string, ModelRate> = {}
  for (const section of text.split(/^## /m)) {
    const id = section.match(/^Gemini .+ \{#(gemini-[\da-z.-]+)\}\s*$/m)?.[1]
    if (!id || /-(?:live|tts|image|audio|embedding|transcribe|robotics|omni|decision|nano)\b/.test(id)) continue
    const table = section.match(/^Standard\s+<table>([\s\S]*?)<\/table>/m)?.[1]
    if (!table || table.includes('<table>')) continue
    const rates = standardRates(table.replace(/\s+/g, ' '), now)
    if (!rates) continue
    if (id in models) return {}
    models[id] = rates
    if (section.includes('[`' + id + '-customtools`](/docs/models/')) models[id + '-customtools'] = rates
  }
  return models
}
