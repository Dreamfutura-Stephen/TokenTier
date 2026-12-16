import i18n from 'i18next'
import { initReactI18next } from 'react-i18next'

import zh from './locales/zh.json'
import en from './locales/en.json'
import zhTw from './locales/zh-tw.json'
import ja from './locales/ja.json'
import ko from './locales/ko.json'
import es from './locales/es.json'
import fr from './locales/fr.json'

// Read persisted lang from localStorage (zustand persist key)
function getPersistedLang(): string {
  try {
    const raw = localStorage.getItem('tokentier-app-state') ?? localStorage.getItem('tokennet-app-state')
    if (raw) {
      const parsed = JSON.parse(raw)
      if (parsed?.state?.lang) return parsed.state.lang
    }
  } catch { /* ignore */ }
  return 'zh'
}

i18n.use(initReactI18next).init({
  resources: {
    zh:      { translation: zh },
    en:      { translation: en },
    'zh-tw': { translation: zhTw },
    ja:      { translation: ja },
    ko:      { translation: ko },
    es:      { translation: es },
    fr:      { translation: fr },
  },
  lng: getPersistedLang(),
  fallbackLng: 'zh',
  interpolation: { escapeValue: false },
})

export default i18n
