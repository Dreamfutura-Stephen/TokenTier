import type { Rates, Sheet } from './types'

// Singapore International deployment. Only apply documented cache ratios to
// named models. Several newer SKUs have console-only prices.
// https://www.alibabacloud.com/help/en/model-studio/context-cache
const both = new Set([
  'qwen3.7-max', 'qwen3.7-max-2026-05-20', 'qwen3.7-max-2026-06-08', 'qwen3.8-27b',
  'qwen3.7-plus', 'qwen3.7-plus-2026-05-26', 'qwen-plus', 'qwen3.7-flash',
  'qwen3.7-flash-2026-07-15', 'qwen-flash', 'qwen3-coder-flash',
])
const explicitOnly = new Set(['qwen3.6-plus', 'qwen3.5-plus', 'qwen3.5-plus-2026-04-20', 'qwen3.6-flash', 'qwen3.5-flash'])
const writeOnly = new Set(['qwen3.8-max', 'qwen3.8-max-0902', 'qwen3.8-2.4t-a95b'])

function cacheRates(id: string, input: string) {
  // Keep the decimal multiplication exact, including sub-cent rates.
  const [whole, fraction = ''] = input.split('.')
  function percent(multiplier: bigint) {
    const digits = (BigInt(whole + fraction) * multiplier).toString().padStart(fraction.length + 3, '0')
    const point = digits.length - fraction.length - 2
    return (digits.slice(0, point) + '.' + digits.slice(point)).replace(/\.?0+$/, '')
  }
  if (both.has(id)) return { read: percent(20n), explicitRead: percent(10n), write: percent(125n) }
  if (explicitOnly.has(id)) return { read: percent(10n), write: percent(125n) }
  if (writeOnly.has(id)) return { write: percent(125n) }
  if (id === 'qwen-max') return { read: percent(20n) }
  return {}
}

function parseRows(text: string) {
  return Array.from(text.matchAll(/<tr>(.*?)<\/tr>/g), row =>
    Array.from(row[1].matchAll(/<t([dh])([^>]*)>(.*?)<\/t\1>/g), cell => ({
      text: cell[3].replace(/<\/?(?:p|strong)>/g, '').trim(),
      span: Number(cell[2].match(/rowSpan=\{(\d+)\}/)?.[1] ?? 1),
    })))
}

function price(text: string) {
  // Ignore temporary promotions and batch prices. The base USD rate is explicit.
  const value = /^(?:Original )?\$(\d{1,5}(?:\.\d{1,8})?)(?:\(limited-time \d+% discount\))?$/.exec(text)?.[1]
  return value && Number(value) > 0 ? value : undefined
}

function parseTable(table: string, sheet: Sheet) {
  const [head, body] = table.split('</thead>')
  if (!body) return false
  const [header, modes] = parseRows(head).map(row => row.map(cell => cell.text))
  const range = header?.[2] === 'Mode' ? 3 : 2
  if (header?.[0] !== 'Model ID' || header[1] !== 'Service Deployment Scope'
    || !['Number of input tokens per request', 'Input token range per request'].includes(header[range])
    || header[range + 1] !== 'Input unit price (per million tokens)'
    || !header[range + 2]?.startsWith('Output unit price (per million tokens)')
    || !header[range + 3]?.startsWith('Free quota')
    || (modes && modes.join('|') !== 'Non-thinking mode|Thinking mode (chain-of-thought + response)')) return false

  const rows = parseRows(body)
  for (let i = 0; i < rows.length;) {
    const row = rows[i]
    const size = row[0]?.span
    if (!size || size > 8 || row[1]?.span !== size || i + size > rows.length) return false
    i += size
    if (row[1].text !== 'International') continue
    if (range === 3 && !['Non-thinking and thinking modes', 'Thinking mode only', 'Non-thinking mode only'].includes(row[2]?.text)) return false
    const id = row[0].text.split(' > ')[0]
    if (!/^qwen[a-z0-9.-]+$/.test(id) || sheet[id]) return false
    const tiers: (Rates & { above: number })[] = []
    let end = 0
    for (let j = 0; j < size; j++) {
      const cells = j ? rows[i - size + j] : row.slice(range, -1)
      if (cells.length !== (modes ? 4 : 3)) return false
      // For split output rates the reference uses the non-thinking column.
      const [band, inCell, outCell] = cells.map(cell => cell.text)
      const input = price(inCell), output = price(outCell)
      if (!input || !output) return false
      const above = end
      if (size > 1 || band !== 'No tiered pricing') {
        const match = /^(0|\d+K)<Token≤(\d+)(K|M)$/.exec(band)
        if (!match || parseInt(match[1]) * 1000 !== above) return false
        end = Number(match[2]) * (match[3] === 'K' ? 1000 : 1_000_000)
        if (!Number.isSafeInteger(end) || end <= above) return false
      }
      const rates = { input, output, ...cacheRates(id, input) }
      if (!j) sheet[id] = rates
      else tiers.push({ above, ...rates })
    }
    if (tiers.length) sheet[id].tiers = tiers
  }
  return true
}

// https://www.alibabacloud.com/help/en/model-studio/model-pricing.md
export function parseQwen(text: string): Sheet {
  if (!text.includes('K indicates 1,000 and M indicates 1,000,000')) return {}
  const sheet: Sheet = {}
  for (const section of text.split(/^### /m)) {
    if (!/^Qwen(?: Max| Plus| Flash|Coder|\d+(?:\.\d+)?)(?: <span|\r?\n)/.test(section)) continue
    const singapore = /<Tab title="Singapore">([\s\S]*?)<\/Tab>/.exec(section)?.[1]
    if (!singapore || singapore.includes('<Tab title=')) continue
    for (const table of singapore.matchAll(/<table\b[^>]*>([\s\S]*?)<\/table>/g)) {
      if (!parseTable(table[1].replace(/\s+/g, ' ').replace(/\\(?=[<$])/g, ''), sheet)) return {}
    }
  }
  return sheet
}
