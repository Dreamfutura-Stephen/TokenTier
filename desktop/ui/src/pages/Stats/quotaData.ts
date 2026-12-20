import { relayName, type RelayScope } from '../../lib/relayPlatforms.ts'
import type { ApiDeductions } from '../../lib/billing'
import type { BillingConfig } from '../../lib/billingTypes'
import type { LocalChannels, QuotaIssue } from '../../lib/localChannels'
import { quotaRows } from '../../lib/quota.ts'
import { appendReadings, quotaForecast, subscriptionReadings, type History, type Point } from '../../lib/quotaHistory.ts'
import { localUsageAgents } from '../../lib/usageMetrics.ts'
import type { Channel } from '../../stores/gatewayStore'

export function cycle(minutes: number, zh: boolean) {
  if (minutes === 10080) return zh ? '每周' : 'Weekly'
  if (minutes === 1440) return zh ? '每天' : 'Daily'
  return minutes % 60 ? minutes + (zh ? ' 分钟' : ' min') : minutes / 60 + (zh ? ' 小时' : ' h')
}

type Row = {
  id: string
  name: string
  plan?: string
  minutes?: number
  unit: string
  points: Point[]
  current?: number
  percent?: number
  reset?: number
  expires?: number
  checked?: number
  subscription: boolean
  unlimited?: boolean
  relayScope?: RelayScope
  status: 'live' | 'last' | 'expired' | 'missing' | 'channel' | 'manual'
  issue?: QuotaIssue
  forecast?: ReturnType<typeof quotaForecast>
}

export function quotaData(snapshot: LocalChannels | undefined, history: History, now: number,
  channels: Channel[], config: BillingConfig, prefixes: Map<Channel, string | null>, deductions?: ApiDeductions) {
  const readings = subscriptionReadings(snapshot, now, true)
  const merged = appendReadings(history, readings, now)
  const live = new Map(readings.map(item => [item.id, item.point]))
  const installed = snapshot?.quota.installed ?? []
  const devices = new Map(installed.map(agent => [agent.id, agent]))
  const subscriptions = new Map<string, string | undefined>()
  for (const ch of snapshot?.channels ?? []) {
    if (ch.planType === 'subscription') subscriptions.set(ch.agentType, ch.planLabel)
  }
  if (snapshot?.codexMode === 'api') subscriptions.delete('codex')
  else if (snapshot?.codexMode === 'subscription' || snapshot?.quota.plan) subscriptions.set('codex', snapshot.quota.plan)
  for (const agent of installed) {
    if (agent.plan || (agent.id === 'minimax' && agent.issue === 'network')) subscriptions.set(agent.id, agent.plan)
  }
  const rows: Row[] = []
  const unavailable: string[] = []
  // During a partial refresh one cycle can disappear while another is already available.
  const windows = new Map<string, Set<string>>()
  for (const id of [...live.keys(), ...Object.keys(merged)]) {
    if (id.startsWith('balance:') || (id.startsWith('codex:') && snapshot?.codexMode === 'api')) continue
    const agent = id.split(':')[0]
    if (!windows.has(agent)) windows.set(agent, new Set())
    windows.get(agent)!.add(id)
  }
  for (const agent of new Set([...windows.keys(), ...subscriptions.keys()])) {
    const device = devices.get(agent)
    const name = device?.name ?? localUsageAgents[agent as keyof typeof localUsageAgents] ?? agent
    const base = { name, plan: subscriptions.get(agent), subscription: true, unit: '%', issue: device?.issue }
    const keys = windows.get(agent)
    if (!keys) {
      rows.push({ ...base, id: agent, points: [], status: 'missing' })
      continue
    }
    for (const id of [...keys].sort((a,b) => Number(a.split(':')[1]) - Number(b.split(':')[1]))) {
      const points = merged[id]
      const last = points.at(-1)!
      const cached = agent === 'codex' ? snapshot?.quota.cached : device?.cached
      const fresh = !cached && live.get(id)?.[0] === last[0] && last[0] <= now
      const minutes = Number(id.split(':')[1])
      const expired = (last[2] != null && last[2] <= now) || last[0] > now || now - last[0] >= minutes * 60
      const inactive = agent === 'codex' ? snapshot?.quota.signedOut :
        !cached && (device?.issue === 'login' || (device?.issue === 'noLimit' && !device.plan))
      const current = expired || inactive ? undefined : last[1]
      rows.push({
        ...base, id, minutes, points, current, percent: current,
        checked: last[0], reset: last[2] ?? undefined,
        status: inactive ? 'missing' : expired ? 'expired' : fresh ? 'live' : 'last',
        forecast: fresh && !expired && !inactive ? quotaForecast(points, now) : undefined,
      })
    }
  }
  for (const agent of installed) {
    if (!windows.has(agent.id) && !subscriptions.has(agent.id)) unavailable.push(agent.name)
  }

  // Use the dashboard's billing associations. A configured expiry is not a rolling reset.
  const others: Row[] = []
  for (const item of quotaRows(undefined, channels, [], config, now, deductions)) {
    const { channel, quota, name } = item
    if (item.relay) {
      const { historyId: id, unit, checked, expiresAt, unlimited, platform } = item.relay
      const points = merged[id] ?? []
      others.push({ id, name, unit, checked, points, subscription: false, expires: expiresAt ?? undefined,
        plan: relayName(platform), relayScope: item.relay.scope, unlimited: !quota?.expired && unlimited,
        current: quota?.remaining, percent: quota?.percent, status: quota?.expired ? 'expired' : 'manual' })
      continue
    }
    const subscription = item.mode === 'subscription'
    const prefix = channel && prefixes.get(channel)
    const balances = prefix && !item.manualUnit ? Object.keys(merged).filter(id => id.startsWith(prefix)) : []
    const expires = Date.parse(channel?.expiresAt ?? '') / 1000 || undefined
    for (const id of balances) {
      const points = merged[id]
      const latest = points.at(-1)!
      others.push({ id, name, unit: id.split(':').at(-1)!, points, checked: latest[0], expires,
        current: quota?.expired ? undefined : latest[1], status: quota?.expired ? 'expired' : 'manual', subscription: false })
    }
    if (balances.length) continue
    if (!subscription && quota?.remaining == null) {
      if (channel) unavailable.push(name)
      continue
    }
    const target = subscription ? rows : others
    const plan = [item.detail, channel?.planLabel].filter((part, i, list) => part && list.indexOf(part) === i).join(' · ')
    target.push({ id: item.id, name, plan, subscription, points: [], expires,
      unit: item.manualUnit || (quota?.unit === 'balance' && channel?.currency) || quota?.unit || '',
      current: quota?.remaining, percent: quota?.percent,
      status: quota?.expired ? 'expired' : quota?.remaining == null ? 'missing' : item.manualUnit ? 'manual' : 'channel' })
  }
  return { rows: [...rows, ...others], unavailable }
}

// A measured source can report multiple simultaneous windows. A label alone
// cannot identify an account, especially for manually configured subscriptions.
export function groupSubscriptions(rows: Row[]) {
  const groups = new Map<string, Row[]>()
  for (const row of rows) {
    if (!row.subscription) continue
    const key = row.minutes ? row.id.replace(/:\d+$/, '') : row.id
    const group = groups.get(key)
    if (group) group.push(row)
    else groups.set(key, [row])
  }
  return [...groups.values()]
}
