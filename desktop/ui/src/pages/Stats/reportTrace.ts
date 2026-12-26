import { logsForRange, type RequestLog } from '../../lib/usageMetrics.ts'
import { comparisonLogs, type Range } from './insights.ts'

export function frozenRows(source:RequestLog[],range:Range,now:Date) {
  const rows=logsForRange(source,new Date(range.start+'T00:00:00'),new Date(range.end+'T00:00:00'))
    .filter(r=>r.timestampSecs<=now.getTime()/1000)
  return {rows,previous:comparisonLogs(source,range,now)}
}

// Keep only a local digest. Reject stale links even if totals are unchanged.
export async function traceKey({rows,previous}:ReturnType<typeof frozenRows>) {
  const identity=(r:RequestLog)=>[r.eventId,r.timestampSecs,r.projectId,r.agentType,r.sessionId,r.model,
    r.totalTokens,r.promptTokens,r.completionTokens,r.cacheReadTokens,r.cacheWriteTokens,r.usageAvailable,r.sources]
  const data=JSON.stringify([rows.map(identity),previous.map(identity)])
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(data))
  return Array.from(new Uint8Array(bytes),v=>v.toString(16).padStart(2,'0')).join('')
}
