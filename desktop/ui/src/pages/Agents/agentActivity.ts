import type { RequestLog } from '../../lib/usageMetrics'

export function familyId(key: string) {
  if (key === 'codex_desktop') return 'codex'
  if (key === 'claudecode' || key === 'claudecode_desktop') return 'claude'
  return key
}

// Consumption is already reconciled by the importer. Never count each source separately.
export function agentActivity(key: string, logs: RequestLog[], now: Date) {
  const id = familyId(key)
  const day = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() / 1000
  const until = now.getTime() / 1000
  const sources = new Set<string>()
  let latest: RequestLog | undefined
  let tokens: number | null = null
  let calls = 0
  for (const row of logs) {
    const agent = row.agentType === 'gemini' ? 'gemini_cli' : row.agentType
    if (agent !== id || row.timestampSecs > until) continue
    if (!latest || row.timestampSecs > latest.timestampSecs) latest = row
    if (row.timestampSecs < day) continue
    calls++
    if (row.usageAvailable !== false) tokens = (tokens ?? 0) + row.totalTokens
    for (const source of row.sources ?? ['local']) sources.add(source)
  }
  return { latest, tokens, calls, sources: Array.from(sources) }
}
