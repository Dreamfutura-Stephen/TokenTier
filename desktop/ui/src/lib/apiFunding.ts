import { parseApiQuota, type ApiQuotaValue } from '../components/ApiQuotaValue.ts'
import { cleanApiAddress } from './providerDetails.ts'
import type { Purchase } from './purchases'
import type { Account, BillingConfig } from './billingTypes'

export const officialApis = [
  { platform: 'deepseek', name: 'DeepSeek', host: 'https://api.deepseek.com' },
  { platform: 'moonshot', name: 'Kimi CN', host: 'https://api.moonshot.cn' },
  { platform: 'moonshot-intl', name: 'Kimi International', host: 'https://api.moonshot.ai' },
]

export function officialApi(url = '') {
  const root = url.trim().replace(/\/$/, '').replace(/\/(v1|anthropic|beta)$/, '')
  return officialApis.find(api => api.host === root && (api.platform === 'deepseek' || !url.trim().match(/\/beta\/?$/)))
}

// Explicit usage attribution takes precedence over the label on the receipt.
export function receiptGroups(rows: Purchase[], accounts: Account[]) {
  const names = new Map(accounts.map(a => [a.id, a.name]))
  const groups = new Map<string, Purchase[]>()
  for (const row of rows) {
    const name = (row.usage && names.get(row.usage.accountId)) || row.provider
    const key = name.trim().toLowerCase()
    const group = groups.get(key)
    if (group) group.push(row)
    else groups.set(key, [row])
  }
  return groups
}

export function paidTotals(rows: Purchase[]) {
  const sums = new Map<string, bigint>()
  for (const { currency, amount } of rows) {
    const [whole, fraction = ''] = amount.split('.')
    const value = BigInt(whole + fraction.padEnd(6, '0'))
    sums.set(currency, (sums.get(currency) ?? 0n) + value)
  }
  return Array.from(sums, ([currency, value]) => {
    const digits = value.toString().padStart(7, '0')
    return currency + ' ' + digits.slice(0, -6) + '.' + digits.slice(-6).replace(/0+$/, '').padEnd(2, '0')
  })
}

type BalanceTarget = { name: string; accountId?: string; channelId?: number; url?: string }

// "invalid" covers bad input, "duplicate" a name collision and "conflict" a stale or unsafe binding.
export function withBalance(config: BillingConfig, target: BalanceTarget, quota: ApiQuotaValue, checked: number): BillingConfig {
  const { accounts } = config
  const name = target.name.trim()
  const apiUrl = cleanApiAddress(target.url)
  const channelId = target.channelId
  const apiQuota = parseApiQuota({
    unit: quota.unit, remaining: String(quota.remaining), limit: String(quota.limit ?? ''),
  })
  if (!name || name.length > 80 || (target.url?.trim() && !apiUrl) || typeof apiQuota === 'string'
    || !Number.isSafeInteger(checked) || checked < 0 || !Number.isSafeInteger(checked + 1)
    || (channelId != null && (!Number.isSafeInteger(channelId) || channelId < 0))) throw new Error('invalid')

  const current = accounts.find(a => a.id === target.accountId)
  const apiQuotaFrom = checked + 1
  if (target.accountId != null && (!current || current.mode !== 'api' || current.relay
    || current.name.trim() !== name || (current.apiQuotaFrom ?? 0) > apiQuotaFrom
    || (apiUrl && current.apiUrl && cleanApiAddress(current.apiUrl) !== apiUrl)
    || (channelId != null && current.channelId != null && current.channelId !== channelId))) throw new Error('conflict')
  if (accounts.some(a => a !== current && a.name.trim().toLowerCase() === name.toLowerCase())) throw new Error('duplicate')
  const channel = channelId ?? current?.channelId
  if (channel != null && accounts.some(a => a !== current && a.channelId === channel)) throw new Error('conflict')

  if (current) {
    return { ...config, accounts: accounts.map(a => a === current ? { ...a, apiQuota, apiQuotaFrom } : a) }
  }
  let sequence = accounts.length
  const ids = new Set(accounts.map(a => a.id))
  let id = ''
  do { id = `api-${checked}-${sequence++}` } while (ids.has(id))
  const account: Account = { id, name, mode: 'api', rules: [], apiQuota, apiQuotaFrom }
  if (apiUrl) account.apiUrl = apiUrl
  if (channelId != null) account.channelId = channelId
  return { ...config, accounts: [...accounts, account] }
}
