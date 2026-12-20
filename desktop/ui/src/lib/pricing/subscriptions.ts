// Personal monthly list prices checked 2026-12-17. The model catalog updater
// changes API rates only. These are not invoices or historical renewal prices.
type Rate = { label: string; monthly: number; currency: string; source: string }
const chatGPT = 'https://openai.com/index/introducing-chatgpt-go/'
const pro = 'https://help.openai.com/en/articles/9793128-about-chatgpt-pro-tiers'
const claude = 'https://claude.com/pricing'
const max = 'https://support.claude.com/en/articles/11049762-choose-a-claude-plan'

const personal: Rate[] = [
  { label: 'ChatGPT Free', monthly: 0, currency: 'USD', source: chatGPT },
  { label: 'ChatGPT Go', monthly: 8, currency: 'USD', source: chatGPT },
  { label: 'ChatGPT Plus', monthly: 20, currency: 'USD', source: chatGPT },
  { label: 'ChatGPT Pro 100', monthly: 100, currency: 'USD', source: pro },
  { label: 'ChatGPT Pro 200', monthly: 200, currency: 'USD', source: pro },
  { label: 'ChatGPT Pro 500', monthly: 500, currency: 'USD', source: pro },
  { label: 'Claude Free', monthly: 0, currency: 'USD', source: claude },
  { label: 'Claude Pro', monthly: 20, currency: 'USD', source: claude },
  { label: 'Claude Max', monthly: 100, currency: 'USD', source: claude },
  { label: 'Claude Max 5x', monthly: 100, currency: 'USD', source: max },
  { label: 'Claude Max 20x', monthly: 200, currency: 'USD', source: max },
  { label: 'Claude Ultra', monthly: 200, currency: 'USD', source: claude },
]
const minimax: Record<string, [number, number]> = {
  'M Plan Go': [49, 22], 'M Plan Explore': [119, 55], 'M Plan Build': [469, 132], 'M Plan Scale': [1299, 200],
  'Token Plan Plus': [49, 20], 'Token Plan Max': [119, 50], 'Token Plan Ultra': [469, 120],
}

export function monthlyRate(label: string, agent: string, region?: 'cn' | 'en'): Rate | undefined {
  let name = label.toLowerCase().replace(/[·\s_-]+/g, ' ').trim()
  const tier = Object.keys(minimax).find(key => key.toLowerCase() === name.replace(/^minimax /, ''))
  if (tier) {
    if (!region) return
    const cn = region === 'cn'
    const site = cn ? 'https://www.minimax.cn' : 'https://www.minimax.io'
    return { label: 'MiniMax ' + tier, monthly: minimax[tier][cn ? 0 : 1], currency: cn ? 'CNY' : 'USD',
      source: site + (tier.startsWith('M Plan') ? '/m-plan' : '/blog/minimax-m3') }
  }
  if (!/^(chatgpt|claude) /.test(name)) {
    if (agent === 'codex') name = 'chatgpt ' + name
    if (agent === 'claude') name = 'claude ' + name
  }
  // Codex wire tiers proLite, pro, proMax map to 100, 200, 500.
  if (name === 'chatgpt pro lite') name = 'chatgpt pro 100'
  // Only the native parser knows whether 'pro' was a wire value or an old display label.
  if (name === 'chatgpt pro max') name = 'chatgpt pro 500'
  return personal.find(rate => rate.label.toLowerCase() === name)
}
