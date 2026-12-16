import type { Channel, VendorType } from '../stores/gatewayStore'
import { arkModels, bundledMedia, fixedMedia } from './pricing/mediaRates.ts'
import { bundled } from './pricing/bundled.ts'

// vendorType identifies the wire protocol. It cannot identify a model vendor or region.
export interface ProviderPreset {
  id: string
  name: string
  desc: string
  type: VendorType
  baseUrl: string
  models: string[]
  aliases?: string
  discover?: boolean
  isCustom?: boolean
}

const minimax = ['MiniMax-M4', 'MiniMax-M4-Highspeed', 'MiniMax-M3.1-Flash', 'MiniMax-M3']
const kimi = ['kimi-k3.1-pro', 'kimi-k3.1-pro-highspeed', 'kimi-k3']
const qwen = [...Object.keys(bundled.qwen), 'qwen3-vl-plus']
const azureHost = 'https://{resource-name}.openai.azure.com/openai'
const googleNative = 'https://generativelanguage.googleapis.com/v1beta'

// Only reuse bundled price IDs when they are also public API IDs. Downloaded pricing
// sheets may include retired models, snapshots or display slugs, never enable those automatically.
export const PROVIDERS: ProviderPreset[] = [
  {
    id: 'openai', name: 'OpenAI', desc: 'OpenAI', type: 'OpenAI', discover: true,
    baseUrl: 'https://api.openai.com/v1', aliases: 'ChatGPT Codex',
    models: [...Object.keys(bundled.openai), 'chat-latest', ...Object.keys(bundledMedia.openai)],
  },
  {
    id: 'anthropic', name: 'Anthropic', desc: 'Claude', type: 'Anthropic', discover: true,
    baseUrl: 'https://api.anthropic.com',
    models: [
      'claude-sonnet-5-5', 'claude-opus-5-5', 'claude-haiku-5-5',
      'claude-fable-5-2', 'claude-mythos-5-2', 'claude-fable-5-1', 'claude-mythos-5-1',
      'claude-fable-5', 'claude-mythos-5', 'claude-opus-5', 'claude-sonnet-5',
      'claude-opus-4-8', 'claude-opus-4-7', 'claude-opus-4-6', 'claude-sonnet-4-6',
      'claude-haiku-4-5-20251001', 'claude-opus-4-5-20251101',
    ],
  },
  {
    id: 'google', name: 'Gemini', desc: 'Google', type: 'Google', discover: true,
    baseUrl: googleNative + '/openai', aliases: '谷歌',
    models: Object.keys(bundled.google).filter(id => id !== 'gemini-4-argon'),
  },
  {
    id: 'azure', name: 'Azure OpenAI', desc: 'Microsoft Azure', type: 'OpenAI',
    baseUrl: azureHost + '/v1', aliases: '微软', models: [], // Azure takes the user's deployment name.
  },
  {
    id: 'deepseek', name: 'DeepSeek', desc: 'DeepSeek', type: 'OpenAI', discover: true,
    baseUrl: 'https://api.deepseek.com/v1', aliases: '深度求索', models: ['deepseek-flash', 'deepseek-v4-pro'],
  },
  {
    id: 'qwen', name: 'Qwen', desc: 'Alibaba Cloud · Beijing', type: 'OpenAI',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', aliases: '阿里云百炼 通义千问 DashScope 北京',
    models: [...qwen, 'qwen-long', 'qwen-plus-2025-01-12', 'qwen-plus-2024-12-20'],
  },
  {
    id: 'qwen-intl', name: 'Qwen International', desc: 'Alibaba Cloud · Singapore', type: 'OpenAI',
    baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1', aliases: '阿里云百炼 通义千问 国际 新加坡 DashScope',
    models: qwen,
  },
  {
    id: 'moonshot', name: 'Moonshot', desc: 'Kimi · China', type: 'OpenAI', discover: true,
    baseUrl: 'https://api.moonshot.cn/v1', aliases: '月之暗面 国内', models: kimi,
  },
  {
    id: 'kimi', name: 'Kimi International', desc: 'Moonshot AI', type: 'OpenAI', discover: true,
    baseUrl: 'https://api.moonshot.ai/v1', aliases: '月之暗面 国际', models: kimi,
  },
  {
    id: 'glm', name: 'GLM', desc: 'Zhipu AI', type: 'OpenAI',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4', aliases: '智谱 清言 BigModel',
    models: ['glm-5.4', 'glm-5.3', 'glm-5.3-flash', 'glm-5.3-flashx', 'glm-5.3-flashx-legal'],
  },
  {
    id: 'zai', name: 'Z.AI', desc: 'GLM · International', type: 'OpenAI',
    baseUrl: 'https://api.z.ai/api/paas/v4', aliases: '智谱 国际 Zhipu', models: Object.keys(bundled.zai),
  },
  {
    id: 'minimax-cn', name: 'MiniMax CN', desc: 'MiniMax · China', type: 'OpenAI',
    baseUrl: 'https://api.minimax.cn/v1', aliases: '稀宇 国内 海螺', models: minimax,
  },
  {
    id: 'minimax', name: 'MiniMax', desc: 'MiniMax · International', type: 'OpenAI',
    baseUrl: 'https://api.minimax.io/v1', aliases: '稀宇 国际 海螺', models: minimax,
  },
  {
    id: 'doubao', name: 'Doubao', desc: 'Volcengine Ark', type: 'OpenAI',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3', aliases: '字节跳动 火山方舟 豆包 ByteDance',
    models: [
      'doubao-seed-2-2-turbo-261215', 'doubao-seed-2-1-pro-260915', 'doubao-seed-2-1-lite-260915',
      'doubao-seed-2-1-turbo-260628', 'doubao-seed-2-1-pro-260628', 'doubao-seed-2-0-lite-260428',
      'doubao-seed-2-0-mini-260428', 'doubao-seed-evolving', 'doubao-seed-character-260628',
      'doubao-seed-character-251128', 'doubao-seed-translation-250915', ...Object.keys(arkModels),
    ],
  },
  {
    id: 'byteplus', name: 'BytePlus', desc: 'ModelArk · Singapore', type: 'OpenAI',
    baseUrl: 'https://ark.ap-southeast.bytepluses.com/api/v3', aliases: '字节跳动 火山方舟 豆包 国际 ByteDance',
    models: [...Object.keys(bundled.byteplus), ...Object.keys(bundledMedia.byteplus)],
  },
  {
    id: 'ernie', name: 'ERNIE', desc: 'Baidu Qianfan', type: 'OpenAI',
    baseUrl: 'https://qianfan.baidubce.com/v2', aliases: '百度千帆 文心一言',
    models: ['ernie-5.1', 'ernie-5.5-flash-preview', 'ernie-light-dt-1.0'],
  },
  {
    id: 'hunyuan', name: 'Hunyuan', desc: 'Tencent TokenHub', type: 'OpenAI',
    baseUrl: 'https://tokenhub.tencentmaas.com/v1', aliases: '腾讯混元',
    models: ['hy4', 'hy4-flash', 'hunyuan-role-latest', 'hy-role'],
  },
  {
    id: 'stepfun', name: 'StepFun', desc: 'StepFun · Step', type: 'OpenAI',
    baseUrl: 'https://api.stepfun.com/v1', aliases: '阶跃星辰',
    models: ['step-5', 'step-5-preview', 'step-3.7-flash', 'step-3.5-flash', 'step-3.5-flash-2603', 'step-1o-turbo-vision'],
  },
  {
    id: 'mimo', name: 'Xiaomi MiMo', desc: 'Xiaomi', type: 'OpenAI',
    baseUrl: 'https://api.xiaomimimo.com/v1', aliases: '小米', models: ['mimo-v2.5-pro', 'mimo-v2.5'],
  },
  {
    id: 'xai', name: 'xAI', desc: 'Grok', type: 'OpenAI', discover: true,
    baseUrl: 'https://api.x.ai/v1', models: [...Object.keys(bundled.xai), ...Object.keys(fixedMedia.xai)],
  },
  {
    id: 'mistral', name: 'Mistral AI', desc: 'Mistral · Ministral', type: 'OpenAI', discover: true,
    baseUrl: 'https://api.mistral.ai/v1',
    models: [
      'mistral-large-4', 'mistral-large-4-0', 'mistral-large-latest', 'mistral-small-2603', 'mistral-small-latest',
      'ministral-14b-2512', 'ministral-14b-latest', 'ministral-8b-2512', 'ministral-8b-latest',
      'ministral-3b-2512', 'ministral-3b-latest',
    ],
  },
  {
    id: 'cohere', name: 'Cohere', desc: 'Command', type: 'OpenAI',
    baseUrl: 'https://api.cohere.ai/compatibility/v1',
    models: [
      'command-a-plus-05-2026', 'command-a-03-2025', 'command-a-reasoning-08-2025', 'command-a-vision-07-2025',
      'command-a-translate-08-2025', 'command-r-plus-08-2024', 'command-r-08-2024', 'command-r7b-12-2024',
    ],
  },
]

export const responsesOnly = new Set([
  'gpt-5.5-pro', 'gpt-5.4-pro', 'gpt-5.2-pro', 'gpt-5.3-codex', 'grok-4.20-multi-agent-0309',
])

export function azureEndpoint(resource: string) {
  return /^[a-z0-9][a-z0-9-]{0,62}[a-z0-9]$/i.test(resource)
    ? azureHost.replace('{resource-name}', resource) + '/v1' : ''
}

function isOpenAIPlaceholder(channel: Channel) {
  return channel.vendorType === 'OpenAI' && channel.name === 'OpenAI 官方'
    && !channel.baseUrl && !channel.apiKey && !channel.providerId && !channel.isCustom
}

export function initialChannel(existing?: Channel) {
  if (existing && (!isOpenAIPlaceholder(existing) || existing.agentTypes?.length)) return existing
  return { ...existing, agentTypes: [], explicitAgentSelection: true }
}

export function presetForChannel(channel: Channel) {
  if (channel.isCustom) return
  if (isOpenAIPlaceholder(channel)) return PROVIDERS.find(p => p.id === 'openai')
  const url = channel.baseUrl?.replace(/\/+$/, '')
  return PROVIDERS.find(p => (channel.providerId ? p.id === channel.providerId : p.name === channel.name)
    && p.type === channel.vendorType && (
    url === p.baseUrl || (p.id === 'google' && url === googleNative) ||
    (p.id === 'azure' && (url === azureHost || /^https:\/\/[a-z0-9-]+\.openai\.azure\.com\/openai(?:\/v1)?$/i.test(url ?? '')))
  ))
}

// Native agent synchronization still keys a provider by channel name. Avoid aliasing
// an existing custom route when a provider of the same name is added to the presets.
export function channelName(provider: ProviderPreset, channels: Channel[]) {
  const names = new Set(channels.map(ch => ch.name))
  let name = provider.name
  for (let suffix = 2; names.has(name); suffix++) name = provider.name + ' (' + suffix + ')'
  return name
}

export function matchesCustomChannel(p: ProviderPreset, ch: Channel) {
  return (ch.providerId ? ch.providerId === p.id : ch.name === p.name)
    && ch.baseUrl === p.baseUrl && ch.vendorType === p.type && !presetForChannel(ch)
}

export function matchesProvider(p: ProviderPreset, search: string, description: string) {
  const query = search.trim().toLowerCase()
  return [p.name, p.desc, description, p.aliases, p.baseUrl, ...p.models].some(value => value?.toLowerCase().includes(query))
}

// Preserve the order of saved models. The first ID is the agent default.
export function initialModels(p: ProviderPreset, existing?: Channel) {
  return [...new Set(existing ? existing.models : p.isCustom ? p.models : p.models.slice(0, 1))]
}

export function modelOptions(preset: ProviderPreset, selected: string[], saved: string[] = [], remote: string[] = []) {
  return [...new Set([...saved, ...remote, ...preset.models, ...selected])]
}

export function selectModels(selected: string[], ids: string[], enabled: boolean) {
  if (enabled) return [...new Set([...selected, ...ids])]
  const removed = new Set(ids)
  return selected.filter(id => !removed.has(id))
}
