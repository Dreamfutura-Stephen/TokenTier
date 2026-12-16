import type { Sheet } from './types'

// https://platform.kimi.ai/docs/pricing/chat serves empty tables as Markdown.
// Read only literal labels and prices in its HTML DocTable data, never execute JS.
export function parseMoonshot(text: string): Sheet {
  if (!text.includes('Model Inference Pricing') || !text.includes('1 MTok = 1,000,000 tokens')) return {}
  const sheet: Sheet = {}
  for (const block of text.split('columns:[').slice(1)) {
    const table = /^([^\]]+)\],rows:\[\[(.*?)\]\]/.exec(block)
    if (!table) return {}
    const fields = Array.from(table[1].matchAll(/(?:title|children):`([^`]+)`/g), m => m[1])
    const columns = fields.join('|')
    const standard = 'Model|Input|Output|Cached Input'
    if (columns !== standard && columns !== standard + '|5m writes|1h writes') return {}

    for (const row of table[2].split('],[')) {
      const flat = row.replace(/^_jsx\(_components\.a,\{href:`[^`]+`,children:(`[^`]+`)\}\),/, '$1,')
      const [label, ...cells] = flat.split(',')
      const id = /^`(kimi-k[a-z0-9.-]+)`$/.exec(label)?.[1]
      if (!id || sheet[id] || cells.length !== fields.length - 1) return {}
      const prices = cells.map(cell => /^`\$(\d{1,6}(?:\.\d{1,10})?) \/ MTok`$/.exec(cell)?.[1] ?? '')
      if (prices.some(p => Number(p) <= 0)) return {}
      const [input, output, read, write, longWrite] = prices
      sheet[id] = { input, output, read, ...(write && { write, longWrite }) }
    }
  }
  return sheet
}
