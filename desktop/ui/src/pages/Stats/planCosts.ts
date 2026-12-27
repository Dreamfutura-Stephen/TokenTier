import { resolveBilling, summarizeBilling } from '../../lib/billing.ts'
import type { Account, BillingConfig } from '../../lib/billingTypes'
import { accountLabel, type LocalChannels } from '../../lib/localChannels.ts'
import { mPlanCycle, mPlanTitle } from '../../lib/subscriptionRules.ts'
import { monthlyRate } from '../../lib/pricing/subscriptions.ts'
import type { Catalog } from '../../lib/pricing/types'
import { localUsageAgents, type RequestLog } from '../../lib/usageMetrics.ts'
import { dayOf, localDay, type Range } from './insights.ts'

type Group = { current?: ReturnType<typeof devicePlan>; account?: Account; agent: string; months: Map<string, RequestLog[]>; reference: boolean }
type Config = BillingConfig & { catalog?: Catalog }

// Split only when dated plan evidence actually changes. If two tiers occur
// on one day, we cannot distinguish a switch from simultaneous accounts.
function planPeriods(month: string, items: RequestLog[], range: Range) {
  const [year, number] = month.split('-').map(Number)
  const days = new Date(year, number, 0).getDate()
  const start = range.start.startsWith(month) ? Number(range.start.slice(8)) : 1
  const end = range.end.startsWith(month) ? Number(range.end.slice(8)) : days
  const day = (item: RequestLog) => new Date(item.timestampSecs * 1000).getDate()
  const labels = new Map<number, string>()
  for (const item of items) {
    const label = item.planLabel?.trim()
    if (!label) continue
    const date = day(item)
    if (labels.has(date) && labels.get(date) !== label) {
      return [{ items, recorded: null, start, end, days }]
    }
    labels.set(date, label)
  }
  const first = Math.min(...labels.keys())
  let period = { items: [] as RequestLog[], recorded: labels.get(first), start, end, days }
  const parts = [period]
  for (let date = first + 1; date <= end; date++) {
    const recorded = labels.get(date)
    if (!recorded || recorded === period.recorded) continue
    period.end = date - 1
    period = { items: [], recorded, start: date, end, days }
    parts.push(period)
  }
  if (parts.length === 1) period.items = items
  else for (const item of items) {
    const date = day(item)
    parts.find(part => date <= part.end)!.items.push(item)
  }
  return parts
}

function devicePlan(log: RequestLog, snapshot: LocalChannels | undefined, now: number):
  { plan?: string; region?: 'cn' | 'en' } | undefined {
  if (!snapshot || log.channelId != null || log.billingAccountId) return
  const { quota, channels } = snapshot
  // Never price an unidentified call against a different current login.
  const known = quota.accounts?.filter(a => a.id === log.agentType)
  if (known?.length) {
    const owner = known.find(a => a.number === log.subscriptionNumber)
    return owner ? { plan: owner.plan ?? undefined, region: owner.region ?? undefined } : undefined
  }
  const checked = log.agentType === 'codex' ? quota.codexChecked ?? quota.checked : quota.checked
  if (!checked || now < checked || now - checked > 240) return
  const id = log.provider?.toLowerCase()
  const provider = id === 'unknown' ? '' : id
  if (log.agentType === 'codex' && !quota.cached && snapshot.codexMode === 'subscription' && (!provider || provider === 'openai')) {
    return { plan: quota.plan }
  }
  if (log.agentType === 'claude' && (!provider || provider === 'anthropic')) {
    return { plan: channels.find(c => c.agentType === 'claude' && c.planType === 'subscription')?.planLabel }
  }
  if (log.agentType === 'minimax' && provider === 'minimax' && log.eventId?.startsWith('minimax:')) {
    return quota.installed?.find(a => a.id === 'minimax' && !a.cached)
  }
}

function planPrice(recorded: string | null | undefined, group: Group, current?: ReturnType<typeof devicePlan>) {
  const { account, agent } = group
  const conflict = recorded === null
  const live = !account && !recorded && current?.plan
  const name = conflict ? '' : recorded || account?.plan || live || ''
  const region = live || (!account && recorded === current?.plan) ? current?.region : account?.currency === 'CNY' ? 'cn' : account?.currency === 'USD' ? 'en' : undefined
  // Older Claude Max logs without the multiplier can mean either 5x or 20x.
  const ambiguous = recorded === 'Claude Max'
  const rate = ambiguous ? undefined : monthlyRate(name, agent, region)
  const fee = Number(account?.monthly)
  const configured = !conflict && !rate && (!recorded || account?.plan === recorded)
    && /^[A-Z]{3}$/.test(account?.currency ?? '') && /^\d+(\.\d+)?$/.test(account?.monthly ?? '') && Number.isFinite(fee)
  const monthly = rate?.monthly ?? (configured ? fee : null)
  const currency = rate?.currency ?? (configured ? account?.currency : undefined)
  const basis = conflict ? 'conflict' : configured ? 'configured' : !rate ? 'unknown' : live ? 'current' : 'official'
  return { label: rate?.label || name, monthly, currency, basis, source: rate?.source } as const
}

export function planCosts(logs: RequestLog[], range: Range, config: Config, now: Date, snapshot?: LocalChannels) {
  const groups = new Map<string, Group>()
  const api: RequestLog[] = []
  const today = localDay(now)
  const includeCurrent = range.start <= today && today <= range.end
  const accounts = snapshot?.quota.accounts ?? []
  const codex = accounts.filter(a => a.id === 'codex')
  const mini = accounts.filter(a => a.id === 'minimax')
  const monthNow = today.slice(0, 7)
  const nativeMini: RequestLog[] = []
  let unknown = 0
  for (const log of logs) {
    const { mode, account, conflict } = resolveBilling(log, config)
    if (mode === 'api') api.push(log)
    // Calls outside a known login interval do not imply another subscription.
    if (!account && mode === 'subscription' && log.subscriptionNumber === null) {
      unknown++
      continue
    }
    if (mode === 'unknown') unknown++
    if (includeCurrent && mode === 'unknown' && !conflict && log.agentType === 'minimax'
      && log.provider?.toLowerCase() === 'minimax' && log.eventId?.startsWith('minimax:')
      && !log.routeAccount && log.channelId == null && !log.billingAccountId && !log.excludedReason
      && log.debit == null && log.billedAmount == null && !log.routed
      && (!log.sources || (log.sources.includes('local') && (log.sources.length === 1 || log.routed === false)))
      && !log.planType && !log.planLabel && log.subscriptionNumber === undefined && !log.media
      && log.timestampSecs <= +now / 1000
      && dayOf(log).startsWith(monthNow)) nativeMini.push(log)
    const reference = mode === 'unknown' && !conflict && includeCurrent && !!devicePlan(log, snapshot, +now / 1000)?.plan
    if (!reference && mode !== 'subscription') continue
    // One subscription can cover several models. Never allocate its fee per model.
    // Merged gateway records can retain the subscription tier but lack the
    // local login number. A sole observed login doesn't create a second fee.
    const singleCodex = log.agentType === 'codex' && codex.length === 1 && !codex[0].multiple
      && log.subscriptionNumber === codex[0].number
    const key = account ? 'account:' + account.id : JSON.stringify([log.agentType, log.channelId, reference, singleCodex ? undefined : log.subscriptionNumber])
    const group = groups.get(key) ?? { account, agent: log.agentType, reference, months: new Map<string, RequestLog[]>() }
    const month = dayOf(log).slice(0, 7)
    const items = group.months.get(month) ?? []
    items.push(log)
    group.months.set(month, items)
    groups.set(key, group)
  }

  // A fresh account establishes the fixed fee independently of call ownership.
  // Never assign earlier calls or apply today's tier to previous months.
  const active = mini[0]
  const age = active && +now / 1000 - active.checked
  let comparisonGroup: Group | undefined
  let inferred: RequestLog[] = []
  if (nativeMini.length && mini.length === 1 && active.current && !active.multiple && !active.cached
    && age >= 0 && age <= 240 && (active.expiresAt == null || active.expiresAt > +now / 1000)
    && active.plan && active.region && monthlyRate(active.plan, 'minimax', active.region)
    && !snapshot?.quota.accountPeriods?.some(p => p.id === 'minimax' && p.number !== active.number)
    && !snapshot?.channels.some(c => c.agentType === 'minimax' && (c.provider.toLowerCase() !== 'minimax'
      || (c.planType && c.planType !== 'subscription') || (c.planLabel && c.planLabel !== active.plan)))) {
    const current = [...groups.values()].filter(g => g.agent === 'minimax' && g.months.has(monthNow))
    if (!current.length) {
      comparisonGroup = { agent: 'minimax', reference: false,
        current: { plan: active.plan, region: active.region }, months: new Map([[monthNow, []]]) }
      groups.set('current:minimax', comparisonGroup)
    } else if (current.length === 1 && !current[0].account && !current[0].reference &&
      current[0].months.get(monthNow)!.every(item => item.subscriptionNumber === active.number && item.planLabel === active.plan)) {
      comparisonGroup = current[0]
    }
    const title = mPlanTitle(active.plan)
    if (comparisonGroup && title) inferred = nativeMini.filter(log => log.model && mPlanCycle(title, log.model))
  }

  // Retain the exact charged days for the chart before merging rows across months.
  const planSpans: { month: string; start: number; end: number; currency: string; daily: number }[] = []
  const plans = new Map<string, ReturnType<typeof planPrice> & {
    name: string; items: RequestLog[]; inferred: RequestLog[]; factor: number; reference: boolean; periods: string[]
  }>()
  for (const [key, group] of groups) {
    // Unknown local calls can coexist with confirmed calls on the same agent.
    // Keep them excluded, and avoid displaying a second copy of its monthly fee.
    if (group.reference && groups.has(JSON.stringify([group.agent, undefined, false, undefined]))) continue
    for (const [month, items] of group.months) {
      const current = group.current ?? (includeCurrent && (group.reference || today.startsWith(month))
        ? devicePlan(items[0], snapshot, +now / 1000) : undefined)
      for (const part of planPeriods(month, items, range)) {
        const price = planPrice(part.recorded, group, current)
        const id = JSON.stringify([key, price.label, price.basis, price.currency])
        const agent = localUsageAgents[group.agent as keyof typeof localUsageAgents] || group.agent
        const name = group.account?.name || accountLabel(agent, items[0]?.subscriptionMultiple ? items[0].subscriptionNumber : undefined)
        const row = plans.get(id) ?? { ...price, name, items: [], inferred: [] as RequestLog[], factor: 0, periods: [], reference: group.reference }
        const span = part.end - part.start + 1
        if (!row.reference && row.currency && row.monthly !== null) {
          planSpans.push({ month, start: part.start, end: part.end, currency: row.currency, daily: row.monthly / part.days })
        }
        row.factor += span / part.days
        row.periods.push(month + ' · ' + span + '/' + part.days)
        for (const log of part.items) row.items.push(log)
        if (group === comparisonGroup && month === monthNow) row.inferred = inferred
        plans.set(id, row)
      }
    }
  }
  const planAmounts: Record<string, number> = {}
  let missingPlans = 0
  const subscriptions = Array.from(plans, ([id, { items, inferred, factor, ...row }]) => {
    const { currency, monthly, reference } = row
    const { officialAmounts: equivalentAmounts, officialCount: equivalentCount } = summarizeBilling(items.concat(inferred), config, 12)
    const period = monthly === null ? null : monthly * factor
    if (!reference) {
      if (currency && period !== null) planAmounts[currency] = (planAmounts[currency] ?? 0) + period
      else missingPlans += items.length
    }
    const comparable = !reference && currency && period !== null && equivalentCount === items.length + inferred.length
      && Object.keys(equivalentAmounts).length === 1 && Object.hasOwn(equivalentAmounts, currency)
    const multiple = comparable && period ? Number(equivalentAmounts[currency]) / period : null
    return { ...row, id, period, equivalentAmounts, equivalentCount, multiple, calls: items.length, inferredCalls: inferred.length }
  })
  const bill = summarizeBilling(logs, config, 12)
  const total = { ...planAmounts }
  for (const [code, amount] of Object.entries(bill.apiCostAmounts)) total[code] = (total[code] ?? 0) + Number(amount)
  const excluded = unknown + missingPlans + bill.apiCount - bill.apiCostCount
  return { api, subscriptions, planAmounts, planSpans, total, bill, excluded, calls: logs.length }
}
