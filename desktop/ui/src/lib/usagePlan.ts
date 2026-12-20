import { mPlanTitle, quotaCycle, type QuotaCycle } from './subscriptionRules.ts'
import { accountLabel } from './localChannels.ts'
import { resolveBilling } from './billing.ts'
import type { Account, BillingConfig } from './billingTypes'
import { PROVIDERS } from './providerCatalog.ts'
import { cleanApiAddress } from './providerDetails.ts'
import type { Purchase } from './purchases'
import { officialRelay, relayPlatforms } from './relayPlatforms.ts'
import type { RequestLog } from './usageMetrics'

export type UsageKind = 'subscription' | 'official' | 'relay' | 'api' | 'trial' | 'local' | 'unknown'
export type UsagePlan = { id: string; kind: UsageKind; name: string; inferred?: boolean; cycle?: QuotaCycle }

const key = (name: string) => name.toLowerCase().replace(/[\s_-]/g, '')
const vendors = new Map(PROVIDERS.flatMap(p => [[p.id, p.name], [p.name.toLowerCase(), p.name]] as const))
const origins = new Set(PROVIDERS.filter(p => p.id !== 'azure').map(p => new URL(p.baseUrl).origin))
const relays = new Map(Object.entries(relayPlatforms).flatMap(([id, p]) => [[key(id), p.name], [key(p.name), p.name]] as const))

function apiOrigin(account: Account): UsageKind | undefined {
  if (account.relay || (account.apiUrl && officialRelay(account.apiUrl))) return 'relay'
  if (!account.apiUrl) return
  const address = cleanApiAddress(account.apiUrl)
  if (!address) return 'api'
  const origin = new URL(address).origin
  return origins.has(origin) || /^https:\/\/[a-z0-9-]+\.openai\.azure\.com$/.test(origin) ? 'official' : 'api'
}

// A receipt is linked only by an explicit assignment. Dates, provider names and
// the amount paid cannot identify which order funded a request.
function linkedOrder(orders: Purchase[] | undefined, at: number) {
  let match: Purchase | undefined
  for (const order of orders ?? []) {
    const link = order.usage
    if (!link || !(at >= link.from && (link.until == null || at < link.until))) continue
    if (match) return
    match = order
  }
  return match
}

function label(value?: string, isOrder = false) {
  const text = value?.trim() ?? ''
  if (/^unknown$|:\/\/|@|\b(?:sk-|bearer\s)|^(?:magpie|cc_switch):[a-f0-9]{16}$/i.test(text)) return ''
  return !isOrder && /^[a-f0-9]{16,}$/i.test(text) ? '' : text
}

export function createUsagePlanResolver(config: BillingConfig, zh = false): (log: RequestLog) => UsagePlan {
  const originsByAccount = new Map(config.accounts.filter(a => a.mode === 'api').map(a => [a.id, apiOrigin(a)]))
  const orders = new Map<string, Purchase[]>()
  for (const order of config.purchases ?? []) {
    if (!order.usage) continue
    const id = order.usage.accountId
    const list = orders.get(id) ?? []
    list.push(order)
    orders.set(id, list)
  }

  return log => {
    const { mode, account, conflict } = resolveBilling(log, config)
    const raw = label(log.provider)
    const relay = relays.get(key(raw))
    const vendor = vendors.get(raw.toLowerCase())
    // Collector provenance alone never identifies a relay. In particular, CC
    // Switch's provider_type can be just the compatible API protocol.
    const origin = account && originsByAccount.get(account.id)
    const inferred = mode === 'unknown' && !conflict && !relay && log.inferredPlan
    let kind: UsageKind = inferred ? 'subscription' : mode
    if (!conflict && (mode === 'api' || mode === 'unknown')) {
      if (origin) kind = origin
      else if (relay) kind = 'relay'
      else if (mode === 'api' && vendor && !log.sources?.includes('cc_switch')) kind = 'official'
    }

    const order = account && linkedOrder(orders.get(account.id), log.timestampSecs)
    const rawTier = kind === 'subscription' ? label(inferred || log.planLabel) || label(account?.plan) : ''
    const monthly = account?.currency === 'USD' && Number(account.monthly)
    const tier = /^chatgpt pro$/i.test(rawTier) && monthly && [100, 200, 500].includes(monthly)
      ? 'ChatGPT Pro ' + monthly : rawTier && (mPlanTitle(rawTier) ?? rawTier)
    const cycle = tier && quotaCycle(tier, log.model)
    const name = label(account?.name)
    const orderId = label(order?.orderId, true)
    const reference = orderId ? '#' + orderId : order?.date
    const fallback = relay || vendor || raw || (kind === 'subscription' ? label(log.agentName) : '')
    const title = [tier, name !== tier && name !== rawTier && name].filter(Boolean).join(' · ') || fallback
    // Keep anonymous route fingerprints internal. A bound account spans all
    // agents and import sources that use it, even after an API client changes.
    const id = account?.id ?? log.billingAccountId
    const number = !id && kind === 'subscription' ? log.subscriptionNumber : undefined
    const owner = inferred ? ['inferred', log.agentType] : number !== undefined ? ['subscription', log.agentType, number] : id ? ['account', id] : log.routeAccount ? ['route', log.routeAccount]
      : log.channelId != null ? ['channel', log.channelId] : ['provider', fallback.toLowerCase()]
    const display = accountLabel(title, log.subscriptionMultiple || number === null ? number : undefined, zh)
    return { kind, ...(inferred && { inferred: true }), ...(cycle && { cycle }), id: JSON.stringify([kind, owner, tier, order?.id]), name: [display, reference].filter(Boolean).join(' · ') }
  }
}
