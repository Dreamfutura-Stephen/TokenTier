// Applicability only. Actual limits, balances and debits come from the provider.
// See docs/subscription-rules.md for editions, shared limits and exceptions.
export type QuotaCycle = 'weekly' | 'fiveWeekly' | 'daily' | 'monthly' | 'fiveMonthly'
  | 'fiveWeeklyMonthly' | 'fiveWeeklyFable' | 'weeklyFable'

const normalized = (plan: string) => plan.toLowerCase().replace(/[·\s_-]+/g, ' ').trim()

export function mPlanTitle(plan: string) {
  const tier = /^(?:minimax (?:m plan )?|m plan )(go|explore|build|scale)$/.exec(normalized(plan))?.[1]
  if (tier) return 'MiniMax ' + tier[0].toUpperCase() + tier.slice(1)
}

// Keep this allowlist in sync with MPlan::for_model in local_usage/island.rs.
export function mPlanCycle(title: string, model: string) {
  const id = model.trim().toLowerCase().replace(/^minimax\//, '')
  if (/^(minimax-m4|deepseek-flash|deepseek-v4\.1-flash(-1017)?|minimax-h3(-image|-video)?)$/.test(id)) return 'weekly'
  if (id === 'minimax-m3' || id === 'minimax-m3.1-flash') return title === 'MiniMax Scale' ? 'weekly' : 'fiveWeekly'
}

// The editor and lookup use the same product names. A model name alone never
// selects a subscription, even for a first-party model.
const editions: [string, string[], QuotaCycle][] = [
  ['ChatGPT', ['Plus', 'Business Standard'], 'fiveWeekly'],
  ['ChatGPT', ['Pro 100', 'Pro 200', 'Pro 500', 'Business Premium'], 'weekly'],
  ['Claude', ['Pro', 'Max 5x', 'Max 20x'], 'fiveWeekly'],
  ['Claude', ['Ultra'], 'weekly'],
  ['Kimi Code', ['Plus', 'Pro', 'Max', 'Ultra'], 'fiveMonthly'],
  ['Kimi Code', ['Andante', 'Moderato', 'Allegretto', 'Allegro'], 'fiveWeeklyMonthly'],
  ['GLM Coding Plan', ['Lite', 'Pro', 'Max'], 'fiveWeekly'],
  ['Alibaba Cloud Coding Plan', ['Lite', 'Pro'], 'fiveWeeklyMonthly'],
  ['Alibaba Cloud Token Plan', ['Personal'], 'monthly'],
  ['Gemini Code Assist', ['Standard', 'Enterprise'], 'daily'],
]
const cycles = new Map<string, QuotaCycle>([['chatgpt pro', 'weekly'], ['claude max', 'fiveWeekly']])
export const subscriptionPlans = ['M Plan · Go', 'M Plan · Explore', 'M Plan · Build', 'M Plan · Scale']
for (const [product, tiers, cycle] of editions) {
  for (const tier of tiers) {
    const label = product + ' ' + tier
    subscriptionPlans.push(label)
    cycles.set(normalized(label), cycle)
  }
}

export function quotaCycle(plan: string, model: string): QuotaCycle | undefined {
  const title = mPlanTitle(plan)
  if (title) return mPlanCycle(title, model)
  const name = normalized(plan)
    .replace(/^kimi (?!code )/, 'kimi code ')
    .replace(/^(qwen|aliyun|百炼|阿里云百炼) /, 'alibaba cloud ')
    .replace(/^alibaba cloud token plan$/, 'alibaba cloud token plan personal')
    .replace(/^chatgpt pro (lite|max)$/, 'chatgpt pro')
  const cycle = cycles.get(name)
  if (cycle && /^(anthropic\/)?(claude-)?fable(?:-|$)/i.test(model)) {
    if (name.startsWith('claude max')) return 'fiveWeeklyFable'
    if (name === 'claude ultra') return 'weeklyFable'
  }
  return cycle
}
