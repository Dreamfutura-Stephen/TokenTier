import { summarizeBilling } from '../../lib/billing.ts'
import type { BillingConfig } from '../../lib/billingTypes'
import { isMediaRequest } from '../../lib/pricing/media.ts'
import { quote } from '../../lib/pricing/quote.ts'
import type { Catalog } from '../../lib/pricing/types'
import { logsForRange, type RequestLog } from '../../lib/usageMetrics.ts'
import type { LocalChannels } from '../../lib/localChannels'
import { planCosts } from './planCosts.ts'
import { sessionGroups } from '../Logs/groups.ts'

type Config = BillingConfig & { catalog?: Catalog }

function actuals(logs: RequestLog[], config: Config) {
  if (!logs.length) return null
  const bill = summarizeBilling(logs, config, 12)
  return bill.actualCount === logs.length ? bill.actualAmounts : null
}

function average(logs: RequestLog[], config: Config, units: number) {
  if (!units) return null
  const entries = Object.entries(actuals(logs, config) ?? {})
  if (entries.length !== 1) return null
  const [currency, amount] = entries[0]
  return { currency, value: Number(amount) / units }
}

function forecastSpend(logs: RequestLog[], config: Config, now: Date) {
  const elapsed = now.getDate() - 1
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate())
  const previous = logs.filter(log => log.timestampSecs * 1000 < today.getTime())
  if (new Set(previous.map(log => new Date(log.timestampSecs * 1000).getDate())).size < 3) return null
  const spent = actuals(logs, config)
  const completed = actuals(previous, config)
  if (!spent || !completed || Object.keys(spent).length !== 1) return null
  const [currency, amount] = Object.entries(spent)[0]
  const daily = Number(completed[currency]) / elapsed
  const remaining = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate() - now.getDate()
  return { [currency]: Math.max(Number(amount), daily * now.getDate()) + daily * remaining }
}

export function costInsights(logs: RequestLog[], range: { start: string; end: string }, config: Config, now = new Date(), snapshot?: LocalChannels, filtered = false) {
  const end = new Date(range.end + 'T00:00:00')
  const month = new Date(end.getFullYear(), end.getMonth(), 1)
  const current = end.toDateString() === now.toDateString()
  const full = new Date(range.start + 'T00:00:00') <= month
    && (current || end.getDate() === new Date(end.getFullYear(), end.getMonth() + 1, 0).getDate())
  const { api, ...costs } = planCosts(logs, range, config, now, snapshot)
  let usd = 0, calls = 0, priced = 0
  for (const log of logs) {
    if (!log.cacheReadTokens || log.cacheReadTokens < 0 || isMediaRequest(log)) continue
    calls++
    // The same context length, cache mode and time band must price both terms.
    const standard = quote(log, config.catalog)
    if (!standard || 'terms' in standard) continue
    usd += log.cacheReadTokens * (Number(standard.prices[0]) - Number(standard.prices[2])) / 1e6
    priced++
  }
  const text = api.filter(log => !isMediaRequest(log))
  const tokens = text.every(log => log.usageAvailable !== false && Number.isSafeInteger(log.totalTokens) && log.totalTokens >= 0)
    ? text.reduce((total, log) => total + log.totalTokens, 0) : 0
  const sessions = sessionGroups(api)
  return {
    ...costs, filtered,
    savings: { usd: priced ? usd : null, priced, calls },
    perMillion: average(text, config, tokens / 1e6),
    perSession: average(sessions.flat(), config, sessions.length),
    sessions: sessions.length,
    forecast: current && full ? forecastSpend(logsForRange(api, month, end), config, now) : null,
    apiCount: api.length,
  }
}
