import { usageAgent, type RequestLog } from '../../lib/usageMetrics.ts'
import type { UsageSeries } from '../../lib/usageSeries'
import { sessionGroups } from '../Logs/groups.ts'

export type Level = 'projectId' | 'agent' | 'model'

const metered = (log: RequestLog) => log.usageAvailable !== false && Number.isFinite(log.totalTokens)

function totals(items: RequestLog[]) {
  let tokens: number | null = null
  let measured = 0
  for (const log of items) {
    if (!metered(log)) continue
    tokens = (tokens ?? 0) + log.totalTokens
    measured++
  }
  return { items, tokens, measured }
}

type Totals = ReturnType<typeof totals>
const byUsage = (a: Totals, b: Totals) => (b.tokens ?? -1) - (a.tokens ?? -1)

// Match the keys used by Logs, including the empty project filter for unassigned rows.
export function usageBranches(logs: RequestLog[], level: Level, series?: UsageSeries) {
  const groups = new Map<string, RequestLog[]>()
  for (const log of logs) {
    const id = level === 'projectId' ? log.projectId ?? ''
      : level === 'agent' ? usageAgent(log)
      : series ? series.modelKey(log) : log.model || '—'
    const items = groups.get(id)
    if (items) items.push(log)
    else groups.set(id, [log])
  }
  const names = new Map<string, number>()
  const rows = Array.from(groups, ([id, items]) => {
    const name = level === 'model' && series ? series.label(id) : level === 'projectId' ? (id && items.find(log => log.projectName)?.projectName) || '' : id
    names.set(name, (names.get(name) ?? 0) + 1)
    return { id, name, ...totals(items) }
  })
  for (const row of rows) {
    if (row.name && names.get(row.name)! > 1) row.name += ' · ' + row.id.slice(-6)
  }
  return rows.sort(byUsage)
}

export function sessionRanking(logs: RequestLog[]) {
  // The shared conversation viewer numbers the most recent call last.
  return sessionGroups(logs).map(items => totals(items.sort((a, b) => b.timestampSecs - a.timestampSecs))).sort(byUsage)
}

export const bins = [
  { end: 1e3, label: '< 1K' },
  { end: 1e4, label: '1K – < 10K' },
  { end: 1e5, label: '10K – < 100K' },
  { end: 1e6, label: '100K – < 1M' },
  { end: Infinity, label: '≥ 1M' },
]

export function requestDistribution(logs: RequestLog[]) {
  let measured = 0
  const counts = bins.map(() => 0)
  for (const log of logs) {
    if (!metered(log)) continue
    counts[bins.findIndex(bin => log.totalTokens < bin.end)]++
    measured++
  }
  return { measured, counts }
}
