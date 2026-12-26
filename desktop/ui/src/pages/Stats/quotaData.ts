import { relayName, type RelayPlatform, type RelayScope } from '../../lib/relayPlatforms.ts'
import type { ApiDeductions } from '../../lib/billing'
import type { BillingConfig } from '../../lib/billingTypes'
import { labelAccountRows, subscriptionId, type SubscriptionAccount, type LocalChannels, type QuotaIssue } from '../../lib/localChannels.ts'
import { subscriptionCredits, quotaRows, type CreditUsage } from '../../lib/quota.ts'
import { appendReadings, codexProTier, quotaForecast, subscriptionReadings, type History, type Point } from '../../lib/quotaHistory.ts'
import { localUsageAgents } from '../../lib/usageMetrics.ts'
import type { Channel } from '../../stores/gatewayStore'

export function cycle(minutes: number, zh: boolean) {
  if (minutes === 10080) return zh ? '每周' : 'Weekly'
  if (minutes === 1440) return zh ? '每天' : 'Daily'
  return minutes % 60 ? minutes + (zh ? ' 分钟' : ' min') : minutes / 60 + (zh ? ' 小时' : ' h')
}

type Row = {
  creditUsage?: CreditUsage
  id: string
  name: string
  plan?: string
  maskedName?: string
  accountNumber?: number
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
  relayPlatform?: RelayPlatform
  usedPoints?: Point[]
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
  else if (snapshot?.codexMode === 'subscription' || snapshot?.quota.plan || subscriptionCredits(snapshot, now, 'codex')) subscriptions.set('codex', snapshot?.quota.plan)
  for (const agent of installed) {
    if (agent.plan || (agent.id === 'minimax' && (agent.issue === 'network' || subscriptionCredits(snapshot, now, agent.id)))) subscriptions.set(agent.id, agent.plan)
  }
  const accounts = new Map((snapshot?.quota.accounts ?? []).map(a => [subscriptionId(a), a]))
  const identified = new Set([...accounts.values()].map(a => a.id))
  for (const [key, account] of accounts) {
    subscriptions.delete(account.id)
    subscriptions.set(key, account.plan ?? undefined)
  }
  const rows: Row[] = []
  const accountRows = new Map<Row, SubscriptionAccount>()
  const unavailable: string[] = []
  // During a partial refresh one cycle can disappear while another is already available.
  const windows = new Map<string, Set<string>>()
  for (const id of [...live.keys(), ...Object.keys(merged)]) {
    if (id.startsWith('balance:') || (id.startsWith('codex:') && snapshot?.codexMode === 'api')) continue
    const agent = id.split(':')[0]
    // Old unscoped data or a previous authorization cannot identify a current account.
    if (identified.has(agent) || (agent.includes('@') && !accounts.has(agent))) continue
    if (!windows.has(agent)) windows.set(agent, new Set())
    windows.get(agent)!.add(id)
  }
  for (const key of new Set([...windows.keys(), ...subscriptions.keys()])) {
    const account = accounts.get(key)
    const agent = account?.id ?? key
    const device = devices.get(agent)
    const name = device?.name ?? localUsageAgents[agent as keyof typeof localUsageAgents] ?? agent
    const base = { name, plan: subscriptions.get(key), subscription: true, unit: '%',
      issue: account && !account.current ? undefined : device?.issue }
    const creditUsage = subscriptionCredits(snapshot, now, agent, account)
    const keys = windows.get(key)

    const first = rows.length
    for (const id of [...(keys ?? [])].sort((a,b) => Number(a.split(':')[1]) - Number(b.split(':')[1]))) {
      const points = merged[id]
      const last = points.at(-1)!
      const cached = account ? account.cached || !account.current : agent === 'codex' ? snapshot?.quota.cached : device?.cached
      const fresh = !cached && live.get(id)?.[0] === last[0] && last[0] <= now
      const minutes = Number(id.split(':')[1])
      const expired = (last[2] != null && last[2] <= now) || last[0] > now || now - last[0] >= minutes * 60
      const changedTier = last[3] != null && !!base.plan && last[3] !== codexProTier(base.plan)
      if (account && !account.current && (expired || !live.has(id))) continue
      const inactive = account ? changedTier : agent === 'codex' ? snapshot?.quota.signedOut || changedTier :
        !cached && (device?.issue === 'login' || (device?.issue === 'noLimit' && !device.plan))
      const current = expired || inactive ? undefined : last[1]
      rows.push({
        ...base, id, minutes, points, current, percent: current,
        creditUsage: rows.length === first ? creditUsage : undefined,
        checked: last[0], reset: last[2] ?? undefined,
        status: inactive ? 'missing' : expired ? 'expired' : fresh ? 'live' : 'last',
        forecast: fresh && !expired && !inactive ? quotaForecast(points, now) : undefined,
      })
    }
    const hiddenWallet = account?.creditUsage && !creditUsage && !account.plan
    if (rows.length === first && (creditUsage || (!keys && !hiddenWallet && (!account || account.current)))) {
      rows.push({ ...base, id: key, creditUsage, points: [], checked: creditUsage && (account?.checked ??
        (agent === 'codex' ? snapshot?.quota.codexChecked : device?.checked) ?? snapshot?.quota.checked),
        status: !creditUsage ? 'missing' : account?.cached ? 'last' : 'live' })
    }
    if (account) for (const row of rows.slice(first)) accountRows.set(row, account)
  }
  labelAccountRows(accountRows)
  for (const agent of installed) {
    if (!identified.has(agent.id) && !windows.has(agent.id) && !subscriptions.has(agent.id)) unavailable.push(agent.name)
  }

  // Use the dashboard's billing associations. A configured expiry is not a rolling reset.
  const others: Row[] = []
  for (const item of quotaRows(undefined, channels, [], config, now, deductions)) {
    const { channel, quota, name } = item
    if (item.relay) {
      const { historyId: id, unit, checked, expiresAt, unlimited, platform, scope, sampleIds, accountRemaining } = item.relay
      const base = { name, unit, checked, subscription: false, expires: expiresAt ?? undefined,
        plan: relayName(platform), relayPlatform: platform, status: quota?.expired ? 'expired' as const : 'manual' as const }
      // Existing snapshots predate separate series. Show that one reading at
      // its actual query time, never a sample at each UI refresh.
      const samples = (key:string | undefined, value?:number) => {
        const points = key ? merged[key] ?? [] : []
        if (value == null || !Number.isFinite(value) || checked > now || checked <= (points.at(-1)?.[0] ?? 0)) return points
        const point:Point = [checked,value,null]
        return [...points,point]
      }
      const wallet = platform === 'new-api' && accountRemaining != null && Number.isFinite(accountRemaining)
      const creditUsage = item.creditUsage
      others.push({ ...base, id, points:samples(id,quota?.remaining),
        creditUsage: wallet && creditUsage ? {...creditUsage,accountUsed:undefined} : creditUsage,
        usedPoints:samples(sampleIds?.used,creditUsage?.used),
        relayScope: scope, unlimited: !quota?.expired && unlimited, current: quota?.remaining, percent: quota?.percent })
      if (wallet) {
        const current = quota?.expired ? undefined : accountRemaining
        others.push({ ...base, id:sampleIds?.wallet ?? id+'-wallet', relayScope:'account', current,
          points:samples(sampleIds?.wallet,current), usedPoints:samples(sampleIds?.accountUsed,creditUsage?.accountUsed),
          creditUsage:creditUsage?.accountUsed != null ? {kind:'account',used:creditUsage.accountUsed,platform} : undefined })
      }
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
    if (!subscription && quota?.remaining == null && !item.creditUsage) {
      if (channel) unavailable.push(name)
      continue
    }
    const target = subscription ? rows : others
    const plan = [item.detail, channel?.planLabel].filter((part, i, list) => part && list.indexOf(part) === i).join(' · ')
    target.push({ id: item.id, name, plan, creditUsage: item.creditUsage, subscription, points: [], expires,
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
