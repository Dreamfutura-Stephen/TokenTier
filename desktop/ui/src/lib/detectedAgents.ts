import { useEffect, useState } from 'react'
import { invoke, isTauri } from './tauri'
import { readOnlyAgents } from './agentDirectory'
export { readOnlyAgents } from './agentDirectory'

type Guide = Record<typeof readOnlyAgents[number]['key'] | 'heading' | 'view', string>
const guides: Record<string, Guide> = {
  zh: { heading: '本机应用 · 只读', view: '查看额度', minimax: '设置 → 用量与模型', workbuddy: '设置 → 套餐与积分', codebuddy: '个人主页 → 套餐与用量' },
  'zh-tw': { heading: '本機應用程式 · 唯讀', view: '查看額度', minimax: '設定 → 用量', workbuddy: '設定 → 方案與積分', codebuddy: '個人中心 → 用量' },
  en: { heading: 'Local apps · Read only', view: 'Check quota', minimax: 'Settings → Usage & Models', workbuddy: 'Settings → Plan & credits', codebuddy: 'Profile → Usage' },
  ja: { heading: 'ローカルアプリ · 読み取り専用', view: '利用枠の確認', minimax: '設定 → 使用量', workbuddy: '設定 → プランとポイント', codebuddy: 'プロフィール → 使用量' },
  ko: { heading: '로컬 앱 · 읽기 전용', view: '한도 확인', minimax: '설정 → 사용량', workbuddy: '설정 → 요금제 및 크레딧', codebuddy: '프로필 → 사용량' },
  es: { heading: 'Aplicaciones locales · Solo lectura', view: 'Ver cuota', minimax: 'Ajustes → Uso', workbuddy: 'Ajustes → Plan y créditos', codebuddy: 'Perfil → Uso' },
  fr: { heading: 'Applications locales · Lecture seule', view: 'Voir le quota', minimax: 'Paramètres → Utilisation', workbuddy: 'Paramètres → Forfait et crédits', codebuddy: 'Profil → Utilisation' },
}

export function quotaPath(key: string, guide: Guide) {
  const tool = readOnlyAgents.find(item => item.key === key)
  return tool && guide[tool.key]
}

export function quotaGuide(lang: string) {
  return guides[lang] ?? guides.en
}

export type ScanStatus = 'loading' | 'ready' | 'error' | 'unavailable'

export function useAgentDetection() {
  const [installed, setInstalled] = useState<Record<string, boolean>>({})
  const [status, setStatus] = useState<ScanStatus>(isTauri ? 'loading' : 'unavailable')
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    if (!isTauri) return
    let active = true
    invoke<Array<{ agentType: string; installed: boolean }>>('get_agent_installation_statuses')
      .then(items => {
        if (!active) return
        setInstalled(Object.fromEntries(items.map(item => [item.agentType, item.installed])))
        setStatus('ready')
      })
      .catch(() => {
        if (!active) return
        setInstalled({})
        setStatus('error')
      })
    return () => { active = false }
  }, [revision])

  function refresh() {
    setStatus('loading')
    setRevision(value => value + 1)
  }

  return { installed, status, refresh }
}

export function useAgentInstallations() {
  return useAgentDetection().installed
}
