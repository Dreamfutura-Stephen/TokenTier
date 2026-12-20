import type { BillingConfig } from './billingTypes'
import type { RequestLog } from './usageMetrics'
import { createUsagePlanResolver, type UsageKind } from './usagePlan.ts'

// Keep the raw model for pricing. Only grouping and drill-down use this composite identity.
export function usageSeries(logs: RequestLog[], config: BillingConfig, kindLabel: (kind: UsageKind) => string, zh = false) {
  const resolve = createUsagePlanResolver(config, zh)
  const plans = new Map<string, string>()
  const models = new Map<string, { model: string; plan: string }>()
  const series = new Map<RequestLog, string>()
  const names = new Map<string, Set<string>>()
  for (const log of logs) {
    const plan = resolve(log)
    if (!plans.has(plan.id)) {
      const label = [kindLabel(plan.kind), plan.name].filter(Boolean).join(' · ')
      plans.set(plan.id, label)
      if (!names.has(label)) names.set(label, new Set())
      names.get(label)!.add(plan.id)
    }
    const model = log.model?.trim() || '—'
    const id = JSON.stringify([model, plan.id])
    if (!models.has(id)) models.set(id, { model, plan: plan.id })
    series.set(log, id)
  }
  for (const [label, ids] of names) {
    if (ids.size > 1) [...ids].sort().forEach((id, index) => plans.set(id, label + ' (' + (index + 1) + ')'))
  }
  const modelKey = (log: RequestLog) => series.get(log)!
  const planKey = (log: RequestLog) => models.get(modelKey(log))!.plan
  const label = (id: string) => {
    const item = models.get(id)!
    return item.model + ' · ' + plans.get(item.plan)
  }
  return { plans, models, modelKey, planKey, label }
}

export type UsageSeries = ReturnType<typeof usageSeries>
