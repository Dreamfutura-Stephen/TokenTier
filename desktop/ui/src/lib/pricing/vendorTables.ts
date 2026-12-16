import type { Rates, Sheet } from './types'

// Mintlify puts legacy models inside block quotes and escapes dollar signs.
function markdown(text: string) {
  return text.replace(/\r/g, '').replace(/^(?:> ?)+/gm, '').replaceAll('**', '').replace(/\\([$*])/g, '$1')
}

function table(section: string, header: string) {
  const [heading, separator, ...rows] = section.trim().split('\n\n')[0].split('\n').map(line =>
    line.startsWith('|') && line.endsWith('|') ? line.slice(1, -1).split('|').map(cell => cell.trim()) : [])
  if (heading.join('|') !== header || separator?.length !== heading.length
    || !separator.every(cell => /^:?-+:?$/.test(cell)) || !rows.length
    || rows.some(row => row.length !== heading.length)) return
  return rows
}

function price(cell: string) {
  const amount = cell.match(/^\$(\d{1,6}(?:\.\d{1,10})?)$/)?.[1]
  return amount && Number(amount) > 0 ? amount : undefined
}

// https://docs.z.ai/guides/overview/pricing.md
export function parseZai(text: string): Sheet {
  const source = markdown(text)
  if (!source.includes('All prices are in USD.')) return {}
  const sheet: Sheet = {}
  for (const section of source.split(/^### /m)) {
    if (!/^(Latest|Text) Models\n/.test(section)) continue
    const body = section.split('Prices per 1M tokens.\n')[1]
    const rows = body && table(body, 'Model|Input|Cached Input|Cached Input Storage|Output')
    if (!rows) return {}
    for (const [name, fresh, cached, storage, reply] of rows) {
      const id = name.toLowerCase()
      if (!/^glm-\d[a-z0-9.-]*$/.test(id) || sheet[id]) return {}
      // Free storage is unrelated to token pricing. Only a fully free row costs zero.
      if ([fresh, cached, storage, reply].every(cell => cell === 'Free')) {
        sheet[id] = { input: '0', output: '0', read: '0' }
        continue
      }
      const input = price(fresh), output = price(reply), read = price(cached)
      if (!input || !output || (!read && cached !== '-')) return {}
      sheet[id] = { input, output, ...(read && { read }) }
    }
  }
  return sheet
}

// MiniMax uses ≤ and >, while Grok uses < and ≥. Store the last token
// of the lower band, and require both halves to agree on the boundary.
function addBand(sheet: Sheet, id: string, rates: Rates, op?: string, thousands?: string) {
  const above = Number(thousands) * 1000 - (op === '<' || op === '≥' ? 1 : 0)
  if (op === '>' || op === '≥') {
    if (sheet[id]?.above !== above || sheet[id].long) return false
    sheet[id].long = rates
  } else {
    if (sheet[id]) return false
    sheet[id] = op ? { ...rates, above } : rates
  }
  return true
}

// https://platform.minimax.io/docs/pricing/overview.md
export function parseMiniMax(text: string): Sheet {
  const llm = markdown(text).split(/^## LLM\n/m)[1]?.split(/^## /m)[0]
  const official = llm?.split('### Official Models\n')[1]
  if (!llm || !official) return {}
  const legacy = llm.split('[accordion] Legacy Models')[1]
  const standard = legacy?.split('[tab] Standard\n')[1]
  if (legacy && !standard) return {}
  const sheet: Sheet = {}
  for (const body of [official, standard]) {
    if (!body) continue
    const rows = table(body, 'Model|Input $ / M tokens|Output $ / M tokens|Prompt caching Read $ / M tokens')
    if (!rows) return {}
    for (const [name, ...cells] of rows) {
      const model = /^(MiniMax-M[\d.]+(?:-[\w-]+)?)(?: (≤|>) ([1-9]\d{0,5})k input tokens\*?)?(?: Permanent \d+% off)?$/i.exec(name)
      if (!model) return {}
      const id = model[1].toLowerCase()
      const [input, output, read] = cells.map(cell => price(cell.replace(/^~~\$\d+(?:\.\d+)?~~ /, '')))
      if (!input || !output || !read) return {}
      if (!addBand(sheet, id, { input, output, read }, model[2], model[3])) return {}
    }
  }
  return Object.values(sheet).some(rate => rate.above && !rate.long) ? {} : sheet
}

// https://docs.grok.com/developers/models.md
export function parseGrok(text: string): Sheet {
  const body = markdown(text).split('### Text API Pricing\n')[1]
  const rows = body && table(body, 'Model|Context|Input / 1M tokens|Cached input / 1M tokens|Output / 1M tokens')
  if (!rows) return {}
  const sheet: Sheet = {}
  for (const [name, , fresh, cached, reply] of rows) {
    const model = /^(grok-[a-z0-9.-]+)(?: \((<|≥) ([1-9]\d{0,5})k prompt tokens\))?$/.exec(name)
    const input = price(fresh), read = price(cached), output = price(reply)
    if (!model || !input || !read || !output) return {}
    if (!addBand(sheet, model[1], { input, read, output }, model[2], model[3])) return {}
  }
  return Object.values(sheet).some(rate => rate.above && !rate.long) ? {} : sheet
}

// Mistral's generalist table also includes third-party models and EUR rates.
export function parseMistral(text: string): Sheet {
  const section = markdown(text).split('## Generalist models\n')[1]?.split('\n## ')[0]
  const start = section?.indexOf('| Model |')
  if (start == null || start < 0) return {}
  const rows = table(section.slice(start), 'Model|Input|Cached input|Output')
  if (!rows) return {}
  const sheet: Sheet = {}
  const dollar = (cell: string) => price(cell.match(/^(\$[\d.]+) \([\d.]+€\) \/M Tokens$/)?.[1] ?? '')
  for (const [link, fresh, cached, reply] of rows) {
    const id = link.match(/\(\/llms\/models\/(mi(?:ni)?stral-[a-z0-9.-]+)\/llms\.txt\)$/)?.[1]
    if (!id || !fresh.endsWith('/M Tokens')) continue
    const input = dollar(fresh), read = dollar(cached), output = dollar(reply)
    if (sheet[id] || !input || !output || (!read && cached !== '-')) return {}
    sheet[id] = { input, output, ...(read && { read }) }
  }
  return sheet
}

// The public BytePlus docs embed the Markdown as a JSON string. Decode only
// that value. Skip audio, fast/flex, storage per hour and reseller prices.
export function parseBytePlus(text: string): Sheet {
  const embedded = /"MDContent":("(?:[^"\\]|\\.)*")/.exec(text)?.[1]
  if (!embedded) return {}
  const source: string = JSON.parse(embedded)
  if (!source.includes('Token prices are **USD per million tokens**')) return {}
  const body = source.split('#### Non\\-audio input\n\n**Standard**\n')[1]?.replaceAll('<br>', '')
  const rows = body && table(body, 'Provider|Model ID|Prompt length (K tokens)|Input|Cached input|Cache storage|Output')
  if (!rows || rows[0][0] !== 'ByteDance') return {}
  const sheet: Sheet = {}
  let id = '', end = 0
  for (const [provider, name, band, fresh, cached, , reply] of rows) {
    if (provider && provider !== 'ByteDance') break
    const input = price(fresh), read = price(cached), output = price(reply)
    if (!input || !read || !output) return {}
    if (name) {
      id = name.match(/^\x60((?:dola-)?seed-[a-z0-9.-]+)\x60$/)?.[1] ?? ''
      end = Number(band.match(/^\[0, (\d+)\]$/)?.[1])
      if (!id || sheet[id] || !end) return {}
      sheet[id] = { input, output, read }
    } else {
      const range = /^\((\d+), (\d+)\]$/.exec(band)
      if (!range || +range[1] !== end || +range[2] <= end || sheet[id].long) return {}
      sheet[id].above = end * 1000
      sheet[id].long = { input, output, read }
    }
  }
  return sheet
}
