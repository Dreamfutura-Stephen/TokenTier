import type { RequestLog } from './usageMetrics'

function key(date: Date) {
  return [date.getFullYear(), String(date.getMonth()+1).padStart(2,'0'), String(date.getDate()).padStart(2,'0')].join('-')
}

export function usageLevel(tokens: number | null, max: number) {
  return tokens && max > 0 ? Math.ceil(4 * Math.sqrt(tokens / max)) : 0
}

export function usageCalendar(logs: RequestLog[], end: string, start?: string) {
  const last = new Date(end + 'T12:00:00')
  const cursor = new Date((start ?? end) + 'T12:00:00')
  if (!start) cursor.setMonth(cursor.getMonth() - 5, 1)
  const first = key(cursor)
  cursor.setDate(cursor.getDate() - (cursor.getDay() + 6) % 7)
  const totals = new Map<string, { tokens: number; calls: number; metered: number }>()
  let max = 0
  for (const log of logs) {
    const iso = key(new Date(log.timestampSecs * 1000))
    if (iso < first || iso > end) continue
    const day = totals.get(iso) ?? { tokens: 0, calls: 0, metered: 0 }
    day.calls++
    if (log.usageAvailable !== false) {
      day.metered++
      day.tokens += log.totalTokens
      max = Math.max(max, day.tokens)
    }
    totals.set(iso, day)
  }
  const days = []
  for (; cursor <= last; cursor.setDate(cursor.getDate()+1)) {
    const iso = key(cursor)
    const day = totals.get(iso)
    const tokens = day && !day.metered ? null : day?.tokens ?? 0
    const level = usageLevel(tokens, max)
    days.push({ iso, tokens, level, calls: day?.calls ?? 0, outside: iso < first })
  }
  return { days, weeks: Math.ceil(days.length / 7), first }
}
