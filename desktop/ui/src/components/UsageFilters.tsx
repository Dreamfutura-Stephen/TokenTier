import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { usageAgent, type RequestLog } from '../lib/usageMetrics'
import type { UsageSeries } from '../lib/usageSeries'

export default function UsageFilters({ logs, series, agent, plan, onAgent, onPlan }: {
  logs: RequestLog[]
  series: UsageSeries
  agent: string
  plan: string
  onAgent: (value: string) => void
  onPlan: (value: string) => void
}) {
  const { t } = useTranslation()
  const agents = useMemo(() => [...new Set(logs.map(usageAgent))].sort(), [logs])
  const plans = useMemo(() => [...new Set(logs.filter(row => !agent || usageAgent(row) === agent).map(series.planKey))]
    .sort((a,b) => series.plans.get(a)!.localeCompare(series.plans.get(b)!)), [logs, agent, series])
  return <>
    <select value={agent} aria-label={t('fees.agents')} title={agent || t('fees.agents')} onChange={e => onAgent(e.target.value)}>
      <option value="">{t('fees.agents')}</option>
      {agent && !agents.includes(agent) && <option>{agent}</option>}
      {agents.map(name => <option key={name} value={name}>{name === '—' ? t('fees.unknown') : name}</option>)}
    </select>
    <select value={plan} aria-label={t('logs.plans')} title={series.plans.get(plan) ?? t('logs.plans')} onChange={e => onPlan(e.target.value)}>
      <option value="">{t('logs.plans')}</option>
      {plan && !plans.includes(plan) && <option value={plan}>{series.plans.get(plan) ?? t('fees.unknown')}</option>}
      {plans.map(id => <option value={id} key={id}>{series.plans.get(id)}</option>)}
    </select>
  </>
}
