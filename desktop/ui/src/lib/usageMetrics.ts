export const localUsageAgents = {
  codex: 'Codex',
  claude: 'Claude Code',
  dsh: 'DeepSeek Harness',
  grokbuild: 'Grok Build',
  minimax: 'MiniMax Code',
  media: 'Media API',
} as const

// Token details are subsets of the API's gross input/output, including cache reads.
// Counts and durations are independent units, never converted to text tokens.
export type MediaUsage = {
  generatedImages?: number
  inputImages?: number
  durationSeconds?: number
  characters?: number
  resolution?: string
  hasVideoInput?: boolean
  generateAudio?: boolean
  textInputTokens?: number
  imageInputTokens?: number
  audioInputTokens?: number
  cachedImageTokens?: number
  cachedAudioTokens?: number
  textOutputTokens?: number
  imageOutputTokens?: number
  audioOutputTokens?: number
}

export type RequestLog = {
  sources?: ('local' | 'magpie' | 'cc_switch')[]
  routed?: boolean
  routeAccount?: string
  requestedModel?: string
  firstTokenMs?: number
  excludedReason?: 'ambiguous' | 'failed' | 'missing'
  media?: MediaUsage
  eventId?: string
  sessionId?: string | null
  sessionAccount?: string // Native Codex account fingerprint, never a display label.
  projectId?: string | null
  projectName?: string | null
  billingAccountId?: string
  channelId?: number
  planType?: string
  planLabel?: string
  inferredPlan?: string // Display only, never a billing or account assignment.
  subscriptionNumber?: number | null
  subscriptionMultiple?: boolean
  usageAvailable?: boolean
  debit?: string
  debitUnit?: string
  billedAmount?: string
  billedCurrency?: string
  timestampSecs: number
  agentId: number
  agentName: string
  agentType: string
  provider: string
  model: string
  promptTokens: number | null
  completionTokens: number | null
  cacheReadTokens?: number | null
  cacheWriteTokens?: number | null
  cacheWriteLongTokens?: number | null // subset of cacheWriteTokens, never added to the total
  totalTokens: number
  status: string
  latencyMs: number
}

export function logsForRange(logs: RequestLog[], start: Date, end: Date) {
  const from = new Date(start.getFullYear(), start.getMonth(), start.getDate()).getTime() / 1000
  const until = new Date(end.getFullYear(), end.getMonth(), end.getDate() + 1).getTime() / 1000
  return logs.filter((log) => log.timestampSecs >= from && log.timestampSecs < until)
}

export function usageAgent(log: RequestLog) {
  const agent = log.agentName || log.agentType || 'Agent ' + log.agentId
  // A collector can supply a fallback tag when the calling app was not recorded.
  return /^(magpie|cc[ _-]?switch)$/i.test(agent) ? '—' : agent
}

export function hasTranscript(log: RequestLog) {
  return log.agentType !== 'media' && log.agentType !== 'grokbuild' && (!log.sources || log.sources.includes('local'))
}

export function sourceLabel(log: RequestLog, local: string) {
  return log.sources?.map(id => id === 'local' ? local : id === 'magpie' ? 'Magpie' : 'CC Switch').join(' · ')
}

// Filters project the same deduplicated set. A merged call can appear in both views.
export function selectUsage(source: string, local: RequestLog[]) {
  if (source === 'magpie' || source === 'cc_switch') return local.filter(log => log.sources?.includes(source))
  if (source === 'local') return local
  return local.filter((log) => log.agentType === source)
}

export function tokenBreakdown(logs: RequestLog[]) {
  let total = 0
  let input: number | null = null
  let fresh: number | null = null
  let write: number | null = null
  let output: number | null = null
  let cache: number | null = null
  for (const log of logs) {
    if (log.usageAvailable === false) continue
    total += log.totalTokens
    if (log.promptTokens != null) fresh = (fresh ?? 0) + log.promptTokens
    if (log.cacheWriteTokens != null) write = (write ?? 0) + log.cacheWriteTokens
    if (log.promptTokens != null || log.cacheReadTokens != null || log.cacheWriteTokens != null) {
      input = (input ?? 0) + (log.promptTokens ?? 0) + (log.cacheReadTokens ?? 0) + (log.cacheWriteTokens ?? 0)
    }
    if (log.completionTokens != null) output = (output ?? 0) + log.completionTokens
    if (log.cacheReadTokens != null) cache = (cache ?? 0) + log.cacheReadTokens
  }
  return { total, input, output, cache, fresh, write, share: input && cache != null ? cache / input * 100 : null }
}

// One imported usage event is one call, including calls without reported tokens.
export function modelCalls(logs: RequestLog[]) {
  const groups = new Map<string, { model: string; calls: number; tokens: number | null }>()
  for (const log of logs) {
    const model = log.model?.trim() || '—'
    const row = groups.get(model) ?? { model, calls: 0, tokens: null }
    row.calls++
    if (log.usageAvailable !== false) row.tokens = (row.tokens ?? 0) + log.totalTokens
    groups.set(model, row)
  }
  return Array.from(groups.values()).sort((a,b) => b.calls - a.calls)
    .map(row => ({ ...row, share: row.calls / logs.length }))
}

// Keep empty months on the axis and respect partial first/last months in local time.
export function monthlyUsage(logs: RequestLog[], start: Date, end: Date) {
  const key = (date: Date) => date.getFullYear() * 12 + date.getMonth()
  const first = key(start)
  const months = Array.from({ length: key(end) - first + 1 }, (_, i) => ({
    date: new Date(start.getFullYear(), start.getMonth() + i, 1),
    logs: [] as RequestLog[],
  }))
  for (const log of logsForRange(logs, start, end)) {
    months[key(new Date(log.timestampSecs * 1000)) - first].logs.push(log)
  }
  return months.map(month => ({ ...month, ...tokenBreakdown(month.logs) }))
}
