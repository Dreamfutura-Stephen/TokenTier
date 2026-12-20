import { cleanApiAddress } from './providerDetails.ts'

const billingHint = { zh: '按站点账单估算余额，实际金额以站点为准。', en: 'Estimates the balance from the site’s billing data.' }

export const relayPlatforms = {
  'new-api': { name: 'New API', zh: '分别查询密钥额度和账户余额，站点提供时显示各自已用积分。', en: 'Checks key and account balances, including separate credit usage when available.' },
  'one-api': { name: 'One API', ...billingHint },
  'one-hub': { name: 'One Hub', ...billingHint },
  'done-hub': { name: 'Done Hub', ...billingHint },
  sub2api: { name: 'Sub2API', zh: '按当前密钥的计费方式查询剩余额度。', en: 'Checks the available quota for this key’s billing plan.' },
  litellm: { name: 'LiteLLM', zh: '请使用虚拟密钥查询其预算，勿填管理密钥。', en: 'Use a virtual key to check its budget. Do not enter a master key.' },
  openrouter: { name: 'OpenRouter', zh: '查询当前密钥的剩余额度，账户余额另计。', en: 'Checks the current key’s credit limit separately from account funds.' },
  vercel: { name: 'Vercel AI Gateway', zh: '查询当前密钥所属团队的共享余额。', en: 'Checks the shared credit balance of the team that owns this key.' },
}

export type RelayPlatform = keyof typeof relayPlatforms

export const relayAddresses: Partial<Record<RelayPlatform, string>> = {
  openrouter: 'https://openrouter.ai/api/v1',
  vercel: 'https://ai-gateway.vercel.sh/v1',
}

export function officialRelay(address: string) {
  const url = cleanApiAddress(address)?.replace(/\/+$/, '').replace(/\/v1$/, '')
  if (url === 'https://openrouter.ai' || url === 'https://openrouter.ai/api') return 'openrouter'
  if (url === 'https://ai-gateway.vercel.sh') return 'vercel'
}

const scopes = {
  key: ['密钥额度', 'Key limit'],
  account: ['账户余额', 'Account balance'],
  subscription: ['订阅额度', 'Subscription quota'],
  team: ['团队余额', 'Team balance'],
  billing: ['站点账单', 'Site billing'],
}
export type RelayScope = keyof typeof scopes

export function relayScope(scope: RelayScope | undefined, zh: boolean) {
  return scope && scopes[scope]?.[zh ? 0 : 1]
}

export function relayName(platform: RelayPlatform) {
  return relayPlatforms[platform]?.name ?? platform
}

export function relayLabel(relay: { platform: RelayPlatform; scope?: RelayScope }, zh: boolean) {
  return [relayName(relay.platform), relayScope(relay.scope, zh)].filter(Boolean).join(' · ')
}

export function unlimitedLabel(scope: RelayScope | undefined, zh: boolean) {
  if (scope === 'subscription') return zh ? '订阅不限额' : 'Unlimited plan'
  return zh ? '令牌不限额' : 'Unlimited key'
}
