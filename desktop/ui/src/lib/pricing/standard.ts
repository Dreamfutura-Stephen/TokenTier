import type { Rates, Sheet } from './types'

// Only accept known column orders. Both documents also list discounted and premium tiers.
function rows(section: string) {
  return section.split(/\r?\n/).filter(line => line.startsWith('|') && line.endsWith('|'))
    .map(line => line.slice(1, -1).split('|').map(cell => cell.trim()))
}

function dollars(cell: string) {
  const amount = /^\$(\d{1,6}(?:\.\d{1,10})?)(?: \/ MTok(?:<sup>\d+<\/sup>)?)?$/.exec(cell)?.[1]
  if (!amount || Number(amount) <= 0) throw new Error('Invalid token price')
  return amount
}

function openAIRates(cells: string[]): Rates {
  const [input, output, read, write, longWrite] = cells
  return {
    input: dollars(input), output: dollars(output),
    ...(read !== '-' && { read: dollars(read) }),
    ...(write && write !== '-' && { write: dollars(write) }),
    ...(longWrite && longWrite !== '-' && { longWrite: dollars(longWrite) }),
  }
}

export function parseOpenAI(text: string): Sheet {
  const sheet: Sheet = {}
  const section = text.split('### Standard pricing data')[1]?.split(/<a id=|^### /m)[0]
  const threshold = /Short context: ≤(\d+)K input tokens\. Long context: >\1K input tokens\./.exec(text)
    ?? /Use \*\*Short\*\* for up to (\d{1,3}),000 input tokens\. Above that, use \*\*Long\*\* where available\./.exec(text)
  if (!section || !threshold || !text.includes('Prices per 1M tokens.')) return {}
  const columns = ['input', 'output', 'cached input', '30m write', '12h write']
  const extended = ['Short', 'Long'].flatMap(size => columns.map(key => size + ' context ' + key))
  let width = 0
  for (const [label, ...cells] of rows(section)) {
    if (label === 'Model') {
      if (![extended.join('|'), 'Input|Output|Cached input'].includes(cells.join('|'))) return {}
      width = cells.length
      continue
    }
    if (label === '---') continue
    const id = label.split(' (')[0]
    if (!/^gpt-[a-z0-9.-]+$/.test(id) || width !== cells.length || sheet[id]) return {}
    sheet[id] = openAIRates(cells)
    if (width === 10) {
      sheet[id].above = Number(threshold[1]) * 1000
      sheet[id].long = openAIRates(cells.slice(5))
    }
  }
  const grouped = text.split('### Grouped Pricing Table data').find(part => part.trimStart().startsWith('| Category | Model | Input | Output | Cached input | 30m write | 12h write |')) ?? ''
  const [header, ...other] = rows(grouped.trim().split(/\r?\n\s*\r?\n/)[0])
  if (header?.join('|') === 'Category|Model|Input|Output|Cached input|30m write|12h write') {
    for (const [category, id, ...cells] of other) {
      if (category === 'Codex' && /^gpt-[a-z0-9.-]+$/.test(id) && cells.length === 5) {
        sheet[id] = openAIRates(cells)
      }
    }
  }
  return sheet
}

export function parseAnthropic(text: string): Sheet {
  const section = text.split('## Model pricing')[1]?.split(/\r?\n\s*\r?\n/).find(block => block.startsWith('| Model | Base input tokens'))
  if (!section || !text.includes('All prices are in USD')) return {}
  const [header, , ...models] = rows(section)
  if (header?.join('|') !== 'Model|Base input tokens|5m cache writes|1h cache writes|Cache hits and refreshes|Output tokens') return {}
  const sheet: Sheet = {}
  for (const [label, ...cells] of models) {
    const match = /^Claude ([a-z]+) (\d+(?:\.\d+)?)(?: \((.+)\))?$/i.exec(label)
    if (!match || cells.length !== 5 || !cells.every(c => c.includes('/ MTok'))) return {}
    const id = 'claude-' + match[1].toLowerCase() + '-' + match[2].replace('.', '-')
    const [input, write, longWrite, read, output] = cells.map(dollars)
    const rates = { input, write, longWrite, read, output }
    const tier = /^for prompts (up to|over) ([\d,]+) tokens$/.exec(match[3] ?? '')
    if (match[3] && !tier && !match[3].startsWith('[')) return {}
    const threshold = tier && Number(tier[2].replaceAll(',', ''))
    if (tier?.[1] === 'over') {
      if (sheet[id]?.above !== threshold || sheet[id].long) return {}
      sheet[id].long = rates
    } else {
      if (sheet[id]) return {}
      sheet[id] = threshold ? { ...rates, above: threshold } : rates
    }
  }
  return sheet
}
