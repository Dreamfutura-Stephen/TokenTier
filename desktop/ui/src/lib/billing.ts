import { isMediaRequest } from './pricing/media.ts'
import { quote } from './pricing/quote.ts'
import type { Catalog } from './pricing/types'
import type { Account, Assignment, BillingConfig, BillingMode, Rule } from './billingTypes'
import type { RequestLog } from './usageMetrics'

type Resolution = {
  mode: BillingMode
  account?: Account
  rule?: Rule
  conflict?: boolean
  manualDebit?: Assignment
}

function planMode(plan?: string): BillingMode {
  switch (plan?.toLowerCase()) {
    case 'codingplan':
    case 'subscription': return 'subscription'
    case 'api': return 'api'
    case 'trial': return 'trial'
    case 'local': return 'local'
    default: return 'unknown'
  }
}

export function resolveBilling(log: RequestLog, config: BillingConfig): Resolution {
  let manualDebit: Assignment | undefined
  const exact = new Set<string>()
  const ranges = new Set<string>()
  const detected = planMode(log.planType)
  for (const assignment of config.assignments) {
    if (assignment.eventId) {
      if (assignment.eventId !== log.eventId) continue
      exact.add(assignment.accountId)
      if (log.debit == null && assignment.debit != null) {
        if (manualDebit && (manualDebit.debit !== assignment.debit || manualDebit.debitUnit !== assignment.debitUnit)) {
          return { mode: 'unknown', conflict: true }
        }
        manualDebit = assignment
      }
      continue
    }
    if (log.timestampSecs < assignment.from || (assignment.until != null && log.timestampSecs >= assignment.until)) continue
    if (assignment.agentType && assignment.agentType !== log.agentType) continue
    if (assignment.provider && assignment.provider !== log.provider) continue
    // A broad agent binding must not turn a detected subscription into API spend.
    if (detected !== 'unknown' && config.accounts.find(a => a.id === assignment.accountId)?.mode !== detected) continue
    ranges.add(assignment.accountId)
  }

  // Multiple matching bindings to the same account are harmless. Never break ties by array order.
  const ids = exact.size ? exact : log.billingAccountId ? new Set([log.billingAccountId]) : ranges
  // Older local records can identify the configured channel without an account ID.
  if (!ids.size && log.channelId != null && (detected === 'api' || detected === 'unknown')) {
    for (const account of config.accounts) {
      if (account.mode === 'api' && account.channelId === log.channelId) ids.add(account.id)
    }
  }
  if (!ids.size) return { mode: detected }
  const account = config.accounts.find(item => ids.has(item.id))
  if (ids.size !== 1 || !account) return { mode: 'unknown', conflict: true }

  return { mode: account.mode, account, rule: effectiveRule(account, log.timestampSecs), manualDebit }
}

export function effectiveRule(account: Account, timestamp: number) {
  if (account.mode !== 'api') return
  let rule: Rule | undefined
  for (const candidate of account.rules) {
    if (candidate.from <= timestamp && (!rule || candidate.from >= rule.from)) rule = candidate
  }
  return rule
}

// Keep decimal prices and non-terminating recharge ratios exact until aggregation.
type Fraction = [bigint, bigint]
const zero: Fraction = [0n, 1n]
const currencyCode = /^[A-Z]{3}$/

function decimal(value: string | undefined): Fraction | null {
  if (typeof value !== 'string') return null
  const text = value.trim()
  if (!text || text.length > 48 || !/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(text)) return null
  const [whole, fraction = ''] = text.split('.')
  return [BigInt(whole + fraction), 10n ** BigInt(fraction.length)]
}

function positive(value: string) {
  const number = decimal(value)
  return number !== null && number[0] > 0n
}

function add([a, b]: Fraction, [c, d]: Fraction): Fraction {
  if (b === d) return [a + c, b]
  let x = b
  let y = d
  while (y) [x, y] = [y, x % y]
  return [a * (d / x) + c * (b / x), b * (d / x)]
}

function format([n, d]: Fraction, digits: number): string {
  const scale = 10n ** BigInt(digits)
  const value = (n * scale + d / 2n) / d
  if (!digits) return value.toString()
  return (value / scale).toString() + '.' + (value % scale).toString().padStart(digits, '0')
}

export function isValidRule(rule: Rule): boolean {
  if (!Number.isSafeInteger(rule.from) || rule.from < 0 || !currencyCode.test(rule.currency)
    || !rule.unit?.trim() || !positive(rule.paid) || !positive(rule.credited)) return false
  if (rule.multiplier !== undefined && !positive(rule.multiplier)) return false
  if (rule.kind === 'debit') return true
  if (rule.kind === 'tokens') return /^\d+$/.test(rule.packSize) && positive(rule.packSize)
  if (rule.kind !== 'model' || !rule.prices?.length) return false
  const names = new Set<string>()
  for (const price of rule.prices) {
    const model = price.model.trim().toLowerCase()
    if (!model || names.has(model)) return false
    names.add(model)
    if (![price.input, price.output, price.read, price.write].every(value => decimal(value) !== null)) return false
  }
  return true
}

function applyMultiplier([n, d]: Fraction, rule: Rule): Fraction {
  const [factor, scale] = decimal(rule.multiplier ?? '1')!
  return [n * factor, d * scale]
}

// Display in the account's payment currency. Totals still use unrounded fractions.
export function effectiveUnitPrice(price: string, rule: Rule): string {
  const units = decimal(price)
  if (!units || !positive(rule.paid) || !positive(rule.credited) || !positive(rule.multiplier ?? '1')) return '—'
  const cost = convert(applyMultiplier(units, rule), rule)
  const value = format(cost, 10).replace(/\.?0+$/, '')
  return cost[0] > 0n && value === '0' ? '<0.0000000001' : value
}

function tokenUnits(log: RequestLog, rule: Rule): Fraction | null {
  if (log.usageAvailable === false || !Number.isSafeInteger(log.totalTokens) || log.totalTokens < 0) return null
  if (rule.kind === 'tokens') return applyMultiplier([BigInt(log.totalTokens), BigInt(rule.packSize)], rule)
  if (rule.kind !== 'model') return null

  const price = rule.prices.find(row => row.model.trim().toLowerCase() === log.model.toLowerCase())
    ?? rule.prices.find(row => row.model.trim() === '*')
  if (!price) return null
  const counters = [
    log.promptTokens, log.completionTokens, log.cacheReadTokens,
    log.cacheWriteTokens ?? (log.agentType === 'codex' ? 0 : null),
  ]
  const cost = tokenCost(counters, [price.input, price.output, price.read, price.write], log.totalTokens)
  return cost && applyMultiplier(cost, rule)
}

function tokenCost(counters: (number | null | undefined)[], prices: (string | undefined)[], total: number): Fraction | null {
  let sum = zero
  let tokens = 0
  for (const [index, count] of counters.entries()) {
    if (count == null || !Number.isSafeInteger(count) || count < 0) return null
    if (!count) continue
    const rate = decimal(prices[index])
    if (!rate) return null
    const [n, d] = rate
    sum = add(sum, [BigInt(count) * n, d])
    tokens += count
  }
  return tokens === total ? [sum[0], sum[1] * 1_000_000n] : null
}

// A duration may be fractional. Preserve decimal seconds and the exact /60
// conversion until aggregation, without adding media units to token counters.
function mediaCost(terms: { count: number; price: string; divisor: number }[]): Fraction | null {
  let sum = zero
  for (const term of terms) {
    const count = decimal(String(term.count))
    const rate = decimal(term.price)
    if (!rate || !count) return null
    sum = add(sum, [count[0] * rate[0], count[1] * rate[1] * BigInt(term.divisor)])
  }
  return sum
}

function convert(units: Fraction, rule: Rule): Fraction {
  const [paid, paidScale] = decimal(rule.paid)!
  const [credited, creditScale] = decimal(rule.credited)!
  return [units[0] * paid * creditScale, units[1] * credited * paidScale]
}

// Cross-account comparisons require a single explicit model rate, never a generic pack or wildcard.
function referenceRule(log: RequestLog, config: BillingConfig, valid: (rule: Rule) => boolean) {
  const model = log.model.toLowerCase()
  if (!model || model === '*') return
  let match: Rule | undefined
  for (const account of config.accounts) {
    const rule = effectiveRule(account, log.timestampSecs)
    if (rule?.kind !== 'model' || !valid(rule)) continue
    if (!rule.prices.some(price => price.model.trim().toLowerCase() === model)) continue
    if (match) return
    match = rule
  }
  return match
}

export function summarizeBilling(logs: RequestLog[], config: BillingConfig & { catalog?: Catalog }, minimumDigits = 0) {
  const ruleEstimates = new Map<string, Fraction>()
  const custom = new Map<string, Fraction>()
  const official = new Map<string, Fraction>()
  const apiFallback = new Map<string, Fraction>()
  let officialCount = 0, apiFallbackCount = 0
  const actuals = new Map<string, Fraction>()
  const raw = new Map<string, Fraction>()
  let apiCount = 0, estimated = 0, converted = 0, billed = 0, equivalentCount = 0
  const validated = new Map<Rule, boolean>()
  const valid = (rule: Rule) => {
    if (!validated.has(rule)) validated.set(rule, isValidRule(rule))
    return validated.get(rule)!
  }
  for (const log of logs) {
    const { mode, rule, manualDebit, conflict } = resolveBilling(log, config)
    // The public list price floats independently of the user's API exchange
    // ratio. Account rules still determine API spend and cover custom models.
    const standard = quote(log, config.catalog)
    const media = standard ? 'terms' in standard : isMediaRequest(log)
    const estimate = !media && rule && valid(rule) ? tokenUnits(log, rule) : null
    if (standard) {
      const currency = 'terms' in standard ? standard.currency : 'USD'
      const amount = 'terms' in standard ? mediaCost(standard.terms)
        : tokenCost(standard.counts, standard.prices, log.totalTokens)
      if (amount) {
        official.set(currency, add(official.get(currency) ?? zero, amount))
        officialCount++
        // A public rate can estimate an unbilled API call, never a subscription
        // or an uninterpretable debit. Keep this out of actual spend.
        if (mode === 'api' && !rule && log.billedAmount == null && (manualDebit ?? log).debit == null) {
          apiFallback.set(currency, add(apiFallback.get(currency) ?? zero, amount))
          apiFallbackCount++
        }
        equivalentCount++
      }
    } else if (!media) {
      const reference = !conflict && (mode === 'subscription' || mode === 'unknown')
        ? referenceRule(log, config, valid) : rule
      const fallback = reference && (reference === rule ? estimate : tokenUnits(log, reference))
      if (reference && fallback) {
        custom.set(reference.currency, add(custom.get(reference.currency) ?? zero, convert(fallback, reference)))
        equivalentCount++
      }
    }
    if (mode !== 'api') continue
    apiCount++
    const source = manualDebit ?? log
    const debit = decimal(source.debit)
    if (debit && source.debitUnit) raw.set(source.debitUnit, add(raw.get(source.debitUnit) ?? zero, debit))
    if (log.billedAmount != null && log.billedCurrency) {
      const amount = decimal(log.billedAmount)
      if (!amount || !currencyCode.test(log.billedCurrency)) continue
      actuals.set(log.billedCurrency, add(actuals.get(log.billedCurrency) ?? zero, amount))
      billed++
      continue
    }
    if (!rule || !valid(rule)) continue
    if (source.debit != null && (!debit || source.debitUnit !== rule.unit)) continue
    const units = debit ?? estimate
    if (!units) continue
    if (debit) converted++
    else {
      estimated++
      raw.set(rule.unit, add(raw.get(rule.unit) ?? zero, units))
    }
    const amount = convert(units, rule)
    if (debit) actuals.set(rule.currency, add(actuals.get(rule.currency) ?? zero, amount))
    else ruleEstimates.set(rule.currency, add(ruleEstimates.get(rule.currency) ?? zero, amount))
  }

  function amountsFor(values: Map<string, Fraction>, keepSmall = false): Record<string, string> {
    return Object.fromEntries(Array.from(values, ([currency, amount]) => {
      const digits = new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2
      const rendered = format(amount, Math.max(minimumDigits, digits))
      // Individual cache hits can be worth far less than a cent.
      if (keepSmall && amount[0] > 0n && Number(rendered) === 0) {
        return [currency, format(amount, 16).replace(/0+$/, '')]
      }
      return [currency, rendered]
    }))
  }
  function combined(base: Map<string, Fraction>, extra: Map<string, Fraction>) {
    if (!extra.size) return base
    const result = new Map(base)
    for (const [code, amount] of extra) result.set(code, add(result.get(code) ?? zero, amount))
    return result
  }
  const units: Record<string, string> = Object.fromEntries(Array.from(raw, ([unit, amount]) =>
    [unit, format(amount, 12).replace(/\.?0+$/, '')]))
  const sums = combined(actuals, ruleEstimates)
  const amounts = amountsFor(sums)
  const officialAmounts = amountsFor(official, true)
  return {
    apiCount, priced: billed + converted + estimated, amounts, estimated, converted, billed, units,
    equivalentAmounts: custom.size ? amountsFor(combined(official, custom), true) : officialAmounts, equivalentCount,
    officialAmounts, officialCount,
    apiCostAmounts: amountsFor(combined(sums, apiFallback), true), apiCostCount: billed + converted + estimated + apiFallbackCount, apiFallbackCount,
    estimatedAmounts: amountsFor(combined(ruleEstimates, apiFallback), true),
    actualAmounts: amountsFor(actuals), actualCount: billed + converted,
  }
}

export type ApiDeduction = { remaining: number; spent: number; counted: number; skipped: number }
export type ApiDeductions = Map<string, ApiDeduction>

function quotaCharge(log: RequestLog, unit: string, rule: Rule | undefined, manual?: Assignment): Fraction | null {
  if (unit === 'requests') return [1n, 1n]
  if (unit === 'tokens') return log.usageAvailable !== false && Number.isSafeInteger(log.totalTokens) && log.totalTokens >= 0
    ? [BigInt(log.totalTokens), 1n] : null

  const matches = (name?: string) => unit === 'credits' ? /^(credits?|points?|积分|点数)$/i.test(name?.trim() ?? '') : unit === name
  if (log.billedAmount != null && matches(log.billedCurrency)) return decimal(log.billedAmount)
  const source = manual ?? log
  if (source.debit != null && matches(source.debitUnit)) return decimal(source.debit)
  if (!rule) return null
  // Reported charges never take a second multiplier. Convert only with an explicit rate.
  if (log.billedAmount != null) {
    const charge = decimal(log.billedAmount)
    return charge && log.billedCurrency === rule.unit && unit === rule.currency ? convert(charge, rule) : null
  }
  const amount = source.debit != null
    ? source.debitUnit === rule.unit ? decimal(source.debit) : null
    : isMediaRequest(log) ? null : tokenUnits(log, rule)
  if (!amount) return null
  if (unit === rule.currency) return convert(amount, rule)
  return matches(rule.unit) ? amount : null
}

// Replay the authorized, merged log since calibration. Never decrement the stored
// baseline in place: refresh, restart and re-import must give the same answer.
export function apiDeductions(logs: RequestLog[], config: BillingConfig, now: number): ApiDeductions {
  const balances: ApiDeductions = new Map()
  const sums = new Map<string, Fraction>()
  let earliest = Infinity
  for (const account of config.accounts) {
    if (account.mode !== 'api' || account.relay || !account.apiQuota || account.apiQuotaFrom == null) continue
    balances.set(account.id, { remaining: account.apiQuota.remaining, spent: 0, counted: 0, skipped: 0 })
    earliest = Math.min(earliest, account.apiQuotaFrom)
  }
  if (!balances.size) return balances
  const seen = new Set<string>()
  const valid = new Map<Rule, boolean>()
  for (const log of logs) {
    if (!Number.isFinite(log.timestampSecs) || log.timestampSecs < earliest || log.timestampSecs > now ||
      log.excludedReason || !/^2\d\d$/.test(log.status)) continue
    const { account, rule, manualDebit } = resolveBilling(log, config)
    if (!account?.apiQuota || account.apiQuotaFrom == null || log.timestampSecs < account.apiQuotaFrom) continue
    const balance = balances.get(account.id)
    if (!balance || (log.eventId && seen.has(log.eventId))) continue
    if (log.eventId) seen.add(log.eventId)
    if (rule && !valid.has(rule)) valid.set(rule, isValidRule(rule))
    const amount = quotaCharge(log, account.apiQuota.unit, rule && valid.get(rule) ? rule : undefined, manualDebit)
    if (!amount) { balance.skipped++; continue }
    balance.counted++
    sums.set(account.id, add(sums.get(account.id) ?? zero, amount))
  }
  for (const [id, [n,d]] of sums) {
    const balance = balances.get(id)!
    const base = decimal(String(balance.remaining))
    if (!base) { balances.delete(id); continue }
    const [left, scale] = add(base, [-n, d])
    balance.spent = Number(format([n,d], 12))
    balance.remaining = left <= 0n ? 0 : Number(format([left, scale], 12))
  }
  return balances
}
