import { isManualGateway } from './gatewaySetup.ts'

const originalCatalog = [
  { key: 'claudecode',         name: 'ClaudeCode',         icon: 'terminal',              desc: 'Anthropic coding agent', descKey: 'agentCatalog.claudeCodeDesc' },
  { key: 'claudecode_desktop', name: 'ClaudeCode Desktop', icon: 'desktop_mac',           desc: 'ClaudeCode desktop companion', descKey: 'agentCatalog.claudeCodeDesktopDesc' },
  { key: 'codex',              name: 'Codex',              icon: 'code',                  desc: 'OpenAI coding workflow', descKey: 'agentCatalog.codexDesc' },
  { key: 'codex_desktop',      name: 'Codex Desktop',      icon: 'desktop_windows',       desc: 'Codex desktop workflow', descKey: 'agentCatalog.codexDesktopDesc' },
  { key: 'vscode',             name: 'Visual Studio Code', icon: 'developer_mode',        desc: 'VS Code extension and desktop IDE', descKey: 'agentCatalog.vscodeDesc' },
  { key: 'opencode',           name: 'OpenCode',           icon: 'account_tree',          desc: 'Open-source code agent', descKey: 'agentCatalog.openCodeDesc' },
  { key: 'openclaw',           name: 'OpenClaw',           icon: 'precision_manufacturing', desc: 'Community multi-model agent', descKey: 'agentCatalog.openClawDesc' },
  { key: 'cursor',             name: 'Cursor',             icon: 'edit_square',           desc: 'Desktop AI editor', descKey: 'agentCatalog.cursorDesc' },
  { key: 'windsurf',           name: 'Windsurf',           icon: 'cyclone',               desc: 'Visual Programming IDE', descKey: 'agentCatalog.windsurfDesc' },
  { key: 'hermes_agent',       name: 'Hermes Agent',       icon: 'smart_toy',             desc: 'Hermes agent runtime', descKey: 'agentCatalog.hermesAgentDesc' },
  { key: 'hermes_desktop',     name: 'Hermes Desktop',     icon: 'desktop_mac',           desc: 'Hermes desktop runtime', descKey: 'agentCatalog.hermesDesktopDesc' },
  { key: 'custom',             name: 'Custom',             nameKey: 'agentCatalog.customName', icon: 'settings_applications', desc: 'Any custom integration', descKey: 'agentCatalog.customDesc' },
]

export const readOnlyAgents = [
  { key: 'minimax', name: 'MiniMax Code', kind: 'Desktop', vendor: 'MiniMax' },
  { key: 'workbuddy', name: 'WorkBuddy', kind: 'Desktop', vendor: 'Tencent' },
  { key: 'codebuddy', name: 'CodeBuddy CN', kind: 'IDE', vendor: 'Tencent' },
] as const

const otherAgents = [
  { key: 'antigravity', name: 'Antigravity', kind: 'Desktop', vendor: 'Google' },
  { key: 'antigravity_ide', name: 'Antigravity IDE', kind: 'IDE', vendor: 'Google' },
  { key: 'gemini_cli', name: 'Gemini CLI', kind: 'CLI', vendor: 'Google' },
  { key: 'qwen_code', name: 'Qwen Code', kind: 'CLI', vendor: 'Alibaba', alias: '通义千问' },
  { key: 'copilot_cli', name: 'GitHub Copilot CLI', kind: 'CLI', vendor: 'GitHub' },
  { key: 'kiro', name: 'Kiro', kind: 'IDE', vendor: 'AWS' },
  { key: 'kiro_cli', name: 'Kiro CLI', kind: 'CLI', vendor: 'AWS' },
  { key: 'trae', name: 'TRAE', kind: 'IDE', vendor: 'ByteDance', alias: '国际版' },
  { key: 'trae_cn', name: 'TRAE CN', kind: 'IDE', vendor: 'ByteDance', alias: '国内版' },
  { key: 'trae_solo', name: 'TRAE SOLO', kind: 'Desktop', vendor: 'ByteDance' },
  { key: 'kimi', name: 'Kimi', kind: 'Desktop / CLI', vendor: 'Moonshot AI', alias: '月之暗面' },
  { key: 'codearts', name: 'CodeArts Agent', kind: 'IDE', vendor: 'Huawei', alias: '华为' },
  { key: 'qoder', name: 'Qoder', kind: 'IDE', vendor: 'Qoder' },
  { key: 'lingma', name: 'Lingma', kind: 'IDE', vendor: 'Alibaba', alias: '通义灵码' },
  { key: 'dsh', name: 'DeepSeek Harness', kind: 'Desktop / CLI', vendor: 'DeepSeek' },
  { key: 'mmx', name: 'MiniMax CLI', kind: 'CLI', vendor: 'MiniMax' },
  { key: 'chatgpt', name: 'ChatGPT', kind: 'Desktop', vendor: 'OpenAI' },
  { key: 'cherry_studio', name: 'Cherry Studio', kind: 'Desktop', vendor: 'Cherry Studio' },
  { key: 'doubao', name: 'Doubao', kind: 'Desktop', vendor: 'ByteDance', alias: '豆包' },
  { key: 'qclaw', name: 'QClaw', kind: 'Desktop', vendor: 'Tencent' },
  { key: 'easyclaw', name: 'EasyClaw', kind: 'Desktop', vendor: 'EasyClaw' },
  { key: 'warp', name: 'Warp', kind: 'Desktop', vendor: 'Warp' },
  { key: 'zed', name: 'Zed', kind: 'IDE', vendor: 'Zed Industries' },
  { key: 'aider', name: 'Aider', kind: 'CLI', vendor: 'Aider' },
  { key: 'goose', name: 'Goose', kind: 'Desktop / CLI', vendor: 'Block' },
  { key: 'cline', name: 'Cline CLI', kind: 'CLI', vendor: 'Cline' },
  { key: 'copilot', name: 'GitHub Copilot', kind: 'VS Code', vendor: 'GitHub' },
  { key: 'codex_vscode', name: 'Codex · VS Code', kind: 'VS Code', vendor: 'OpenAI' },
  { key: 'claudecode_vscode', name: 'Claude Code · VS Code', kind: 'VS Code', vendor: 'Anthropic' },
  { key: 'cline_vscode', name: 'Cline · VS Code', kind: 'VS Code', vendor: 'Cline' },
  { key: 'continue_vscode', name: 'Continue', kind: 'VS Code', vendor: 'Continue' },
  { key: 'kilo_code', name: 'Kilo Code', kind: 'VS Code', vendor: 'Kilo Code' },
  { key: 'gemini_assist', name: 'Gemini Code Assist', kind: 'VS Code', vendor: 'Google' },
] as const

const configurable = originalCatalog.filter(agent => agent.key !== 'custom')
  .map(agent => ({ ...agent, name: agent.name.replace('ClaudeCode', 'Claude Code') }))

export const directory = [...configurable, ...readOnlyAgents, ...otherAgents]
export type DirectoryAgent = typeof directory[number]

// Empty permissions in old files cover only the original built-in adapters.
export const legacyAgentKeys = configurable.map(agent => agent.key)
export const AGENT_CATALOG = [
  ...originalCatalog,
  ...directory.filter(agent => isManualGateway(agent.key)).map(({ key, name }) => ({
    key, name, nameKey: undefined, icon: 'cable', desc: 'OpenAI Compatible', descKey: 'gatewaySetup.manual',
  })),
]

export function installedAgents(installed: Record<string, boolean>, hidden: Set<string>) {
  return directory.filter(agent => installed[agent.key] === true && !hidden.has(agent.key))
}

const normalize = (text: string) => text.toLowerCase().replace(/[\s_-]/g, '')

export function searchAgents(agents: DirectoryAgent[], search: string, describe?: (key: string) => string) {
  const query = normalize(search)
  if (!query) return agents
  return agents.filter(agent => {
    const terms = 'descKey' in agent ? [describe?.(agent.descKey) ?? agent.desc]
      : [agent.vendor, agent.kind, 'alias' in agent ? agent.alias : '']
    return [agent.name, agent.key, ...terms].some(value => normalize(value).includes(query))
  })
}

export const hiddenAgentsKey = 'tokentier_hidden_agents'

export function loadHiddenAgents(storage: Pick<Storage, 'getItem'> = localStorage): Set<string> {
  try {
    const value = storage.getItem(hiddenAgentsKey)
    const ids = JSON.parse(value ?? storage.getItem('tokentier_agent_card_selection') ?? 'null')
    if (Array.isArray(ids)) {
      // Legacy settings stored the enabled gateway cards, before other tools had switches.
      if (value === null) return new Set(configurable.map(agent => agent.key).filter(key => !ids.includes(key)))
      return new Set(ids.filter(id => typeof id === 'string'))
    }
  } catch { /* An invalid preference must not suppress real installations. */ }
  return new Set()
}
