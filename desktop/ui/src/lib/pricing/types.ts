import type { MediaFeed, MediaSheet } from './mediaRates'

// All rates are decimal USD per million text tokens, before account discounts.
export type Rates = {
  input: string; output: string; read?: string; write?: string; longWrite?: string; explicitRead?: string
}
export type ModelRate = Rates & {
  above?: number; long?: Rates; peak?: Rates
  tiers?: Array<Rates & { above: number }>
}
export type Sheet = Record<string, ModelRate>
export const vendorNames = {
  openai: 'OpenAI', anthropic: 'Anthropic', deepseek: 'DeepSeek', google: 'Google Gemini',
  zai: 'Z.ai · GLM', minimax: 'MiniMax', moonshot: 'Moonshot · Kimi', qwen: 'Qwen',
  xai: 'xAI · Grok', mistral: 'Mistral AI', byteplus: 'BytePlus · Seed',
}
export type Vendor = keyof typeof vendorNames
export const vendors = Object.keys(vendorNames) as Vendor[]
export type Catalog = Record<Vendor, Sheet> & { media?: Partial<Record<MediaFeed, MediaSheet>> }

// Both downloaded IDs and request logs must match the selected vendor's model family.
export const modelFamilies: Record<Vendor, RegExp> = {
  openai: /^gpt-/, anthropic: /^claude-/, deepseek: /^deepseek-/, google: /^gemini-/,
  zai: /^glm-/, minimax: /^minimax-/, moonshot: /^kimi-k/, qwen: /^qwen[-0-9]/,
  xai: /^grok-/, mistral: /^mi(ni)?stral-/, byteplus: /^(?:dola-)?seed-/,
}
