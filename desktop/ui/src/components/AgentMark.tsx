import type { FC } from 'react'
import { DeepSeekIcon, GeminiIcon, MinimaxIcon, MoonshotIcon, QwenIcon } from './icons/ProviderIcons'

function LogoImg({ src, size = 22, alt, bg }: { src: string; size?: number; alt: string; bg?: string }) {
  return <div style={{ width: size, height: size, borderRadius: 4, background: bg || 'transparent', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 2 }}><img src={src} width={size - 4} height={size - 4} alt={alt} style={{ objectFit: 'contain' }} /></div>
}

function LogoCodex({ size = 22 }: { size?: number }) {
  return (
    <div style={{ width: size, height: size, borderRadius: 4, background: '#1a1a1a', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <svg viewBox="0 0 41 41" fill="none" xmlns="http://www.w3.org/2000/svg" style={{ width: size - 4, height: size - 4 }}>
        <path d="M37.532 16.87a9.963 9.963 0 00-.856-8.184 10.078 10.078 0 00-10.855-4.835 9.974 9.974 0 00-7.508-3.346 10.079 10.079 0 00-9.614 6.977 9.967 9.967 0 00-6.664 4.834 10.08 10.08 0 001.24 11.817 9.965 9.965 0 00.856 8.185 10.079 10.079 0 0010.855 4.835 9.965 9.965 0 007.508 3.345 10.078 10.078 0 009.617-6.981 9.967 9.967 0 006.663-4.834 10.079 10.079 0 00-1.243-11.813zm-17.219 24.19a7.462 7.462 0 01-4.801-1.735c.061-.033.168-.091.237-.134l7.964-4.6a1.294 1.294 0 00.655-1.134V19.054l3.366 1.944a.12.12 0 01.066.092v9.299a7.505 7.505 0 01-7.487 7.671zM6.392 31.006a7.471 7.471 0 01-.894-5.023c.06.036.162.099.237.141l7.964 4.6a1.297 1.297 0 001.308 0l9.724-5.614v3.888a.12.12 0 01-.048.103L16.523 34.1a7.505 7.505 0 01-10.131-3.094zm-1.906-17.58a7.47 7.47 0 013.896-3.286c0 .068-.004.19-.004.274v9.201a1.294 1.294 0 00.654 1.132l9.723 5.614-3.366 1.944a.12.12 0 01-.114.012L7.044 23.86a7.504 7.504 0 01-2.557-10.434zm27.688 6.44l-9.724-5.615 3.367-1.943a.121.121 0 01.114-.012l8.048 4.648a7.498 7.498 0 01-1.158 13.528v-9.476a1.293 1.293 0 00-.647-1.13zm3.35-5.043a11.14 11.14 0 00-.236-.141l-7.965-4.6a1.298 1.298 0 00-1.308 0l-9.723 5.614v-3.888a.12.12 0 01.048-.103l8.161-4.713a7.505 7.505 0 0110.987 7.771l.036.06zm-21.063 6.929l-3.367-1.944a.12.12 0 01-.065-.092v-9.299a7.505 7.505 0 0112.293-5.756 6.94 6.94 0 00-.236.134l-7.965 4.6a1.294 1.294 0 00-.654 1.132l-.006 11.225zm1.829-3.943l4.33-2.501 4.332 2.5v4.999l-4.331 2.5-4.331-2.5V18.81z" fill="#ffffff"/>
      </svg>
    </div>
  )
}

function LogoOpenCode({ size = 22 }: { size?: number }) {
  const s = size * 0.64
  return (
    <div style={{ background: '#CFCECD', borderRadius: 4, padding: 2, display: 'flex', alignItems: 'center', justifyContent: 'center', width: size, height: size }}>
      <svg viewBox="0 0 240 300" fill="none" xmlns="http://www.w3.org/2000/svg" style={{ width: s, height: s }}>
        <path d="M180 240H60V120H180V240Z" fill="#CFCECD"/>
        <path d="M180 60H60V240H180V60ZM240 300H0V0H240V300Z" fill="#211E1E"/>
      </svg>
    </div>
  )
}

function LogoVSCode({ size = 22 }: { size?: number }) {
  return (
    <div style={{ width: size, height: size, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <svg viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg" style={{ width: size, height: size }}>
        <path d="M23.9 3.7L11.6 15 4.7 9.8 2.6 11.1v9.8l2.1 1.3 6.9-5.2 12.3 11.3 5.5-2.3V6L23.9 3.7Z" fill="#2489CA"/>
        <path d="M23.9 9.7L16.4 16l7.5 6.3V9.7Z" fill="#1070B3"/>
        <path d="M4.7 9.8L11.6 15l4.8-4.4-4.1-2.7-7.6 1.9ZM4.7 22.2l7.6 1.9 4.1-2.7-4.8-4.4-6.9 5.2Z" fill="#0877B9"/>
      </svg>
    </div>
  )
}

const ENGINE_LOGOS: Record<string, FC<{ size?: number }>> = {
  claudecode:         ({ size }) => <LogoImg src="/icons/claudecode.png" size={size} alt="ClaudeCode" />,
  claudecode_desktop: ({ size }) => <LogoImg src="/icons/claudecode.png" size={size} alt="ClaudeCode Desktop" />,
  claudecode_vscode:  ({ size }) => <LogoImg src="/icons/claudecode.png" size={size} alt="Claude Code" />,
  codex_vscode:       LogoCodex,
  gemini_assist:      GeminiIcon,
  minimax:            MinimaxIcon,
  mmx:                MinimaxIcon,
  chatgpt:            LogoCodex,
  gemini_cli:         GeminiIcon,
  qwen_code:          QwenIcon,
  dsh:                DeepSeekIcon,
  kimi:               MoonshotIcon,
  codex:              LogoCodex,
  codex_desktop:      LogoCodex,
  vscode:             LogoVSCode,
  opencode:           LogoOpenCode,
  openclaw:           ({ size }) => <LogoImg src="/icons/openclaw.png" size={size} alt="OpenClaw" />,
  cursor:             ({ size }) => <LogoImg src="/icons/cursor.png" size={size} alt="Cursor" bg="#1a1a1a" />,
  windsurf:           ({ size }) => <LogoImg src="/icons/windsurf.png" size={size} alt="Windsurf" bg="#203136" />,
  hermes_agent:       ({ size }) => <LogoImg src="/icons/hermes.png" size={size} alt="Hermes Agent" />,
  hermes_desktop:     ({ size }) => <LogoImg src="/icons/hermes.png" size={size} alt="Hermes Desktop" />,
}

// For tools without bundled logos, show a distinct glyph without requesting remote icons.
const glyphs: Record<string, [string, string]> = {
  workbuddy: ['work_outline', '#4488ef'],
  codebuddy: ['code', '#398dec'],
  antigravity: ['change_history', '#6383f2'],
  antigravity_ide: ['developer_mode_tv', '#617ae0'],
  kiro: ['smart_toy', '#a079db'],
  kiro_cli: ['terminal', '#a079db'],
  trae: ['view_in_ar', '#28ad80'],
  trae_cn: ['deployed_code', '#28ad80'],
  trae_solo: ['layers', '#28ad80'],
  codearts: ['data_object', '#dd7859'],
  qoder: ['code_blocks', '#56ad90'],
  lingma: ['integration_instructions', '#947ae8'],
  grokbuild: ['auto_awesome', '#111111'],
  cherry_studio: ['bubble_chart', '#e26772'],
  doubao: ['forum', '#579be6'],
  qclaw: ['pets', '#df7761'],
  easyclaw: ['hub', '#e58f58'],
  warp: ['terminal', '#7397f0'],
  copilot: ['smart_toy', '#888d9c'],
  copilot_cli: ['terminal', '#888d9c'],
  cline: ['terminal', '#6595da'],
  cline_vscode: ['robot_2', '#6595da'],
  continue_vscode: ['double_arrow', '#9985db'],
  kilo_code: ['bolt', '#d49d45'],
  zed: ['edit_square', '#777e91'],
  goose: ['flutter_dash', '#6397cd'],
  aider: ['terminal', '#41b98d'],
}

export function AgentMark({ id, large = false }: { id: string; large?: boolean }) {
  const Logo = ENGINE_LOGOS[id]
  const [glyph, tint] = glyphs[id] ?? ['smart_toy', 'currentColor']
  return <span aria-hidden="true" className={large ? 'agent-mark large' : 'agent-mark'}>
    {Logo ? <Logo size={large ? 38 : 24} /> : <span className="material-symbols-outlined"
      style={{ color: 'color-mix(in srgb, ' + tint + ' 74%, var(--color-text))' }}>{glyph}</span>}
  </span>
}
