import { directory } from '../../lib/agentDirectory.ts'
import { usageCalendar } from '../../lib/usageCalendar.ts'
import { localUsageAgents, tokenBreakdown, type RequestLog } from '../../lib/usageMetrics.ts'
import { dayOf, daysIn, type Range } from './insights.ts'
import { posterInsights, validInsights, type PosterEvidence, type PosterInsights, type PosterOptions } from './posterInsights.ts'

export type { PosterOptions } from './posterInsights.ts'

export type PosterStats = Omit<ReturnType<typeof tokenBreakdown>, 'input'> & {
  days: number
  calls: number
}

export type PosterData = PosterStats & Range & PosterInsights & {
  capturedAt: string
  filtered: boolean
  excluded: number
  dailyTokens?: (number | null)[]
  agents: (PosterStats & { name: string; other: boolean })[]
}

// Collector IDs and custom display names can contain account information.
// Only labels from the product catalog may appear verbatim in a snapshot.
const publicAgents = new Map<string, string>(Object.entries(localUsageAgents))
for (const { key, name } of directory) {
  publicAgents.set(key, name)
  publicAgents.set(name.toLowerCase(), name)
}
publicAgents.set('gemini', 'Gemini CLI')
publicAgents.set('agy', 'Antigravity')
const knownNames = new Set(publicAgents.values())

const maxCalendarDays = 36_600
const validDate = (s: string) => typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s) &&
  Number.isFinite(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s

function validDailyTokens(values: (number | null)[], days: number, total: number) {
  if (!Array.isArray(values) || values.length !== days || days > maxCalendarDays) return false
  let sum = 0
  for (const n of values) {
    if (n === null) continue
    if (!Number.isSafeInteger(n) || n < 0) return false
    sum += n
  }
  return sum === total
}

// Older reports have no poster. A damaged local entry must not expose arbitrary
// labels or prevent opening the report itself.
export function validPoster(data: PosterData | null | undefined): data is PosterData {
  const count = (n: number) => Number.isSafeInteger(n) && n >= 0
  const valid = (s: PosterStats) => s && count(s.total) && count(s.calls) && count(s.days) &&
    [s.fresh,s.output,s.cache,s.write].every(n=>n===null || count(n)) &&
    (s.share===null || Number.isFinite(s.share) && s.share>=0 && s.share<=100)
  return !!data && valid(data) && data.total>0 && count(data.excluded) &&
    validInsights(data, data.calls + data.excluded) &&
    validDate(data.start) && validDate(data.end) && data.start<=data.end &&
    (data.dailyTokens === undefined || validDailyTokens(data.dailyTokens, daysIn(data), data.total)) &&
    typeof data.capturedAt==='string' && Number.isFinite(Date.parse(data.capturedAt)) &&
    Array.isArray(data.agents) && data.agents.length<=3 &&
    data.agents.every((row,i)=>valid(row) && (knownNames.has(row.name) ||
      row.name==='Agent '+(i+1) || (row.other===true && row.name==='Other'))) &&
    (!data.agents.length || data.agents.reduce((sum,row)=>sum+row.total,0)===data.total)
}

function stats(rows: RequestLog[]): PosterStats {
  const { total, fresh, write, output, cache, share } = tokenBreakdown(rows)
  return { total, fresh, write, output, cache, share, days: new Set(rows.map(dayOf)).size, calls: rows.length }
}

// The caller supplies the same date- and filter-scoped rows as the report.
export function createPosterData(logs: RequestLog[], { start, end }: Range, capturedAt: Date, filtered: boolean,
  byTool=true, options: PosterOptions | { evidence: PosterEvidence } = {}): PosterData | null {
  if (!validDate(start) || !validDate(end) || start > end) return null
  const measured = logs.filter(row => row.usageAvailable !== false)
  const totals = stats(measured)
  if (!(totals.total > 0)) return null
  const snapshot: Omit<PosterData, 'agents'> = {
    ...totals, start, end, capturedAt: capturedAt.toISOString(), filtered, excluded: logs.length - measured.length,
    ...posterInsights(logs, options),
  }
  const days = daysIn({ start, end })
  if (days <= maxCalendarDays) {
    const values = usageCalendar(logs, end, start).days.filter(day => !day.outside).map(day => day.tokens)
    if (validDailyTokens(values, days, totals.total)) snapshot.dailyTokens = values
  }
  if (!byTool) return {...snapshot, agents:[]}

  const groups = new Map<string, { name?: string; rows: RequestLog[]; total: number }>()
  for (const row of measured) {
    const id = (row.agentType || row.agentName || '').trim().toLowerCase()
    const name = publicAgents.get(id)
    const key = name ?? id
    const group = groups.get(key) ?? { name, rows: [], total: 0 }
    group.rows.push(row)
    group.total += row.totalTokens
    groups.set(key, group)
  }

  const ranked = [...groups.values()].sort((a, b) => b.total - a.total)
  const agents = ranked.slice(0, ranked.length > 3 ? 2 : 3).map(({ name, rows }, index) => ({
    ...stats(rows), name: name ?? 'Agent ' + (index + 1), other: false,
  }))
  if (ranked.length > 3) {
    // Recompute distinct days and the weighted cache ratio across all remaining agents.
    const rest = ranked.slice(2).flatMap(group => group.rows)
    agents.push({ ...stats(rest), name: 'Other', other: true })
  }
  return { ...snapshot, agents }
}
