import type { RelayPlatform, RelayScope } from './relayPlatforms'

export type BillingMode = 'subscription' | 'api' | 'trial' | 'local' | 'unknown'
export type Price = { model: string; input: string; output: string; read: string; write: string }
export type Rule = {
  from: number // unix seconds inclusive
  currency: string
  unit: string
  paid: string
  credited: string // direct ratio uses credited='1'
  multiplier?: string // applied only to usage estimates, never to recorded debits
  kind: 'tokens' | 'model' | 'debit'
  packSize: string // tokens per unit
  prices: Price[]
}
export type RelayQuota = {
  platform: RelayPlatform
  scope?: RelayScope
  unit: 'USD' | 'CNY' | 'credits'
  remaining: number | null
  limit: number | null
  expiresAt: number | null
  unlimited: boolean
  accountRemaining?: number
  // Raw site credits, independent of the displayed balance currency.
  usedCredits?: number
  accountUsedCredits?: number
}
export type RelaySnapshot = RelayQuota & {
  checked: number
  historyId: string
  sampleIds?: { wallet: string; used: string; accountUsed: string }
}
export type Account = {
  relayPlatform?: RelayPlatform | 'auto' // Retain platform when the balance is entered manually.
  relay?: RelaySnapshot
  id: string
  name: string
  mode: Exclude<BillingMode, 'unknown'>
  rules: Rule[]
  channelId?: number
  apiUrl?: string
  apiQuotaFrom?: number // first second after the user-confirmed balance snapshot
  apiQuota?: import('../components/ApiQuotaValue').ApiQuotaValue
  plan?: string
  monthly?: string
  currency?: string
}
export type Assignment = {
  id: string
  accountId: string
  agentType: string // '' = all
  provider?: string
  from: number
  until?: number // exclusive
  eventId?: string
  debit?: string
  debitUnit?: string
}
export type BillingConfig = { accounts: Account[]; assignments: Assignment[]; purchases?: import('./purchases').Purchase[] }
