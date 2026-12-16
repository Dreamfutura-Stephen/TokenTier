import type { ModelRate } from './types'

// State Council holiday schedules. Outside these years only the weekly schedule applies.
// https://big5.www.gov.cn/gate/big5/www.gov.cn/zhengce/zhengceku/202511/content_7047091.htm
// https://big5.www.gov.cn/gate/big5/www.gov.cn/zhengce/content/202611/content_7085101.htm
const holidays = [
  [20260101, 20260103], [20260215, 20260223], [20260404, 20260406], [20260501, 20260505],
  [20260619, 20260621], [20260925, 20260927], [20261001, 20261007],
  [20270101, 20270103], [20270205, 20270213], [20270403, 20270405], [20270501, 20270505],
  [20270609, 20270609], [20270915, 20270915], [20271001, 20271007],
]

export function isDeepSeekPeak(timestampSecs: number): boolean {
  const date = new Date(timestampSecs * 1000)
  const hour = date.getUTCHours()
  if (!((hour >= 1 && hour < 4) || (hour >= 6 && hour < 10))) return false
  if (date.getUTCDay() === 0 || date.getUTCDay() === 6) return false
  // At both peak windows the calendar day in China is the UTC day.
  const day = date.getUTCFullYear() * 10000 + (date.getUTCMonth() + 1) * 100 + date.getUTCDate()
  return !holidays.some(([start, end]) => day >= start && day <= end)
}

// https://api-docs.deepseek.com/quick_start/pricing.md
export function parseDeepSeek(text: string): Record<string, ModelRate> {
  const section = text.split('## Model Details')[1]?.split('***')[0]
  if (!section || !section.includes('Peak hours are 01:00 - 04:00 and 06:00 - 10:00 UTC, Monday through Friday, excluding Chinese public holidays.')) return {}
  const halfPrice = section.includes('Off-peak rates are half of the peak rates.')
  const rows = section.split(/\r?\n/).filter(line => line.startsWith('|') && line.endsWith('|'))
    .map(line => line.slice(1, -1).split('|').map(cell => cell.trim()))
  const header = rows[0]
  const versions = rows.find(row => row[0] === 'MODEL VERSION')
  const pricing = rows.filter(row => /^PRICING(?:\(\d+\))?$/.test(row[0]))
  if (!header || header.slice(0, 3).join('|') !== 'MODEL|MODEL|MODEL'
    || versions?.length !== header.length || pricing.length !== 6
    || pricing.some(row => row.length !== header.length)) return {}

  const result: Record<string, ModelRate> = {}
  for (let i = 3; i < header.length; i++) {
    const model = header[i].replace(/\(\d+\)$/, '').toLowerCase()
    const version = versions[i].toLowerCase()
    const prices = (period: string) => {
      const price = (key: string) => pricing.find(row => row[1] === key && row[2] === period)?.[i]
        .match(/^\$(\d{1,6}(?:\.\d{1,10})?)$/)?.[1]
      const input = price('1M INPUT TOKENS / (CACHE MISS)')
      const output = price('1M OUTPUT TOKENS')
      const read = price('1M INPUT TOKENS / (CACHE HIT)')
      if (input && output && read && [input, output, read].every(value => Number(value) > 0)) return { input, output, read }
    }
    const base = prices('OFF-PEAK')
    const peak = prices('PEAK')
    if (!base || !peak) return {}
    for (const key of ['input', 'read', 'output'] as const) {
      const low = Number(base[key])
      const high = Number(peak[key])
      if (high < low || (halfPrice && high !== 2 * low)) return {}
    }
    const rate = { ...base, peak }
    for (const id of [model, version]) {
      if (!/^deepseek-[a-z0-9.-]+$/.test(id) || result[id]) return {}
      result[id] = rate
    }
  }
  if (result['deepseek-flash'] && section.includes('legacy names `deepseek-v4-flash` and `deepseek-v4-flash-vision-exp` are still accepted')
    && section.includes('billed at the Flash price')) {
    result['deepseek-v4-flash'] ??= result['deepseek-flash']
    result['deepseek-v4-flash-vision-exp'] ??= result['deepseek-flash']
  }
  return result
}
