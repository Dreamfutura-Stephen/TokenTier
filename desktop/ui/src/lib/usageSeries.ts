import type { QuotaCycle } from './subscriptionRules'
import type { BillingConfig } from './billingTypes'
import type { RequestLog } from './usageMetrics'
import { createUsagePlanResolver, type UsageKind } from './usagePlan.ts'

// Keep the raw model for pricing. Only grouping and drill-down use this composite identity.
export function usageSeries(logs: RequestLog[], config: BillingConfig, kindLabel: (kind: UsageKind) => string, zh = false,
  ruleText?: (key: QuotaCycle | 'inferred') => string) {
  const resolve = createUsagePlanResolver(config, zh)
  const plans = new Map<string, string>()
  const titles = new Map<string, string>()
  const cycles = new Map<string, QuotaCycle>()
  const models = new Map<string, { model: string; plan: string }>()
  const series = new Map<RequestLog, string>()
  const names = new Map<string, Set<string>>()
  for (const log of logs) {
    const plan = resolve(log)
    if (!plans.has(plan.id)) {
      const suffix = plan.inferred ? ruleText?.('inferred') ?? (zh ? '（推定）' : ' (inferred)') : ''
      const label = [kindLabel(plan.kind), plan.name + suffix].filter(Boolean).join(' · ')
      plans.set(plan.id, label)
      if (plan.kind === 'subscription' && plan.name) titles.set(plan.id, plan.name + suffix)
      if (!names.has(label)) names.set(label, new Set())
      names.get(label)!.add(plan.id)
    }
    const model = log.model?.trim() || '—'
    const id = JSON.stringify([model, plan.id])
    if (!models.has(id)) models.set(id, { model, plan: plan.id })
    if (plan.cycle) cycles.set(id, plan.cycle)
    series.set(log, id)
  }
  for (const [label, ids] of names) {
    if (ids.size > 1) [...ids].sort().forEach((id, index) => {
      const suffix = ' (' + (index + 1) + ')'
      plans.set(id, label + suffix)
      if (titles.has(id)) titles.set(id, titles.get(id) + suffix)
    })
  }
  const modelKey = (log: RequestLog) => series.get(log)!
  const planKey = (log: RequestLog) => models.get(modelKey(log))!.plan
  const caption = (id: string) => {
    const { model, plan } = models.get(id)!
    return model + ' · ' + (titles.get(plan) ?? plans.get(plan))
  }
  const detail = (id: string, compact = false) => {
    const cycle = cycles.get(id)
    const key = models.get(id)!.plan
    const plan = (compact && titles.get(key)) || plans.get(key)
    return cycle && ruleText ? plan + ' · ' + ruleText(cycle) : plan
  }
  const label = (id: string) => models.get(id)!.model + ' · ' + detail(id)
  return { plans, models, modelKey, planKey, label, detail, caption }
}

export type UsageSeries = ReturnType<typeof usageSeries>
