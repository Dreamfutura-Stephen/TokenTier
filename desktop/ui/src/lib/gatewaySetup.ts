import type { VendorType } from '../stores/gatewayStore'
import { responsesOnly } from './providerCatalog.ts'
import { isMediaRequest } from './pricing/media.ts'

// These clients are configured in their own settings or terminal. No account files are written.
export const manualGatewayDocs = {
  workbuddy: 'https://www.workbuddy.cn/docs/workbuddy/From-Beginner-to-Expert-Guide/Function-Description/Model',
  codebuddy: 'https://www.codebuddy.cn/docs/ide/Features/models',
  qwen_code: 'https://qwenlm.github.io/qwen-code-docs/en/users/configuration/model-providers/',
  aider: 'https://aider.chat/docs/llms/openai-compat.html',
  cline_vscode: 'https://docs.cline.bot/provider-config/openai-compatible',
  continue_vscode: 'https://docs.continue.dev/customize/model-providers/top-level/openai',
  zed: 'https://zed.dev/docs/ai/use-api-access',
  cherry_studio: 'https://github.com/CherryHQ/cherry-studio-docs/blob/main/pre-basic/providers/newapi.md',
}

export type ManualGateway = keyof typeof manualGatewayDocs
export const isManualGateway = (key: string): key is ManualGateway => Object.hasOwn(manualGatewayDocs, key)
export const localApiKey = 'tokentier-local'

export function supportsChatEndpoint(vendor: VendorType, baseUrl: string) {
  let url: URL
  try { url = new URL(baseUrl) } catch { return false }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || /[?#]/.test(baseUrl)) return false
  if (url.port === '18080' && /^(?:localhost\.?$|127\.|0\.0\.0\.0$|\[::1\]$)/.test(url.hostname)) return false
  const path = url.pathname.toLowerCase().replace(/\/+$/, '')
  return !path.split('/').includes('anthropic')
    && (vendor === 'OpenAI' || (vendor === 'Google' && path.endsWith('/openai')))
}

export function chatModel(model: string) {
  const id = model.trim()
  return !!id && id !== '*' && !responsesOnly.has(id) && !isMediaRequest({ model: id })
}

export function gatewayConfig(agent: ManualGateway, model: string) {
  const fullPath = agent === 'workbuddy' || agent === 'codebuddy'
  const url = 'http://127.0.0.1:18080/v1/' + agent + (fullPath ? '/chat/completions' : '')
  const apiKey = localApiKey
  const command = agent === 'qwen_code' || agent === 'aider'
  const template = command || agent === 'codebuddy' || agent === 'continue_vscode'
  let snippet: string | undefined
  // Model IDs may come from a remote provider. Only interpolate portable, literal arguments.
  if (/^[a-zA-Z0-9_][a-zA-Z0-9_.:/+-]*$/.test(model)) {
    switch (agent) {
      case 'qwen_code':
        snippet = 'qwen --auth-type openai --openai-api-key ' + apiKey + ' --openai-base-url ' + url + ' --model ' + model
        break
      case 'aider':
        snippet = 'aider --openai-api-key ' + apiKey + ' --openai-api-base ' + url + ' --model openai/' + model
        break
      case 'codebuddy':
        snippet = JSON.stringify({ id: model, name: 'TokenTier · ' + model, vendor: 'OpenAI', url, apiKey }, null, 2)
        break
      case 'continue_vscode':
        snippet = [
          '  - name: "TokenTier · ' + model + '"', '    provider: openai', '    model: "' + model + '"',
          '    apiBase: ' + url, '    apiKey: ' + apiKey, '    useResponsesApi: false',
        ].join('\n')
        break
    }
  }
  return { url, apiKey, snippet, fullPath, command, template }
}
