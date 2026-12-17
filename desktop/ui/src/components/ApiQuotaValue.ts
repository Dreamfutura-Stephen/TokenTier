export const apiQuotaUnits = ['CNY', 'USD', 'tokens', 'requests', 'credits']
export type ApiQuotaValue = { unit: string, remaining: number, limit?: number }

export function apiQuotaTarget(payload: unknown) {
  if (typeof payload !== 'string') return
  return /^api-quota\/(channel\/[0-9]+|local\/[a-z0-9_-]+\/[A-Za-z0-9._-]+)$/.exec(payload)?.[1]
}

export function apiQuotaDraft(balance?: ApiQuotaValue) {
  if (!balance || !apiQuotaUnits.includes(balance.unit)) return { unit: 'CNY', remaining: '', limit: '' }
  return { unit: balance.unit, remaining: String(balance.remaining), limit: String(balance.limit ?? '') }
}

export function parseApiQuota(draft: ReturnType<typeof apiQuotaDraft>): ApiQuotaValue | 'remaining' | 'limit' | 'unit' {
  const { unit } = draft
  if (!apiQuotaUnits.includes(unit)) return 'unit'
  const money = unit === 'USD' || unit === 'CNY'
  const pattern = money ? /^(?:\d+|\d*\.\d{1,6})$/ : /^\d+$/
  function parse(value: string) {
    const amount = Number(value)
    if (!pattern.test(value) || amount > 1e12) return NaN
    // Reject fractions that would silently round away near the upper bound.
    if (money && (String(amount).split('.')[1] ?? '') !== (value.split('.')[1] ?? '').replace(/0+$/, '')) return NaN
    return amount
  }
  const remaining = parse(draft.remaining.trim())
  if (!Number.isFinite(remaining)) return 'remaining'
  if (!draft.limit.trim()) return { unit, remaining }
  const limit = parse(draft.limit.trim())
  if (!(limit > 0 && limit >= remaining)) return 'limit'
  return { unit, remaining, limit }
}
