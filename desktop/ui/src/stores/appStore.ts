import type { Filter } from '../lib/billingFilter'
import { create } from 'zustand'
import { persist } from 'zustand/middleware'

export type NavPage = 'workbench' | 'sources' | 'agents' | 'providers' | 'stats' | 'logs' | 'settings' | 'terminal'
export type SettingsSection = 'general' | 'sources' | 'appearance' | 'shortcuts' | 'agents-config' | 'notifications' | 'about'
export type Theme = 'dark' | 'light' | 'system'
const languages = ['en', 'zh', 'zh-tw', 'ja', 'ko', 'es', 'fr'] as const
export type Lang = typeof languages[number]
const isLanguage = (value: unknown): value is Lang => languages.some(lang => lang === value)

function initialLanguage(): Lang {
  try {
    // Zustand handles current preferences. Only consult legacy storage on migration.
    if (!window.localStorage.getItem('tokentier-app-state')) {
      const previous = JSON.parse(window.localStorage.getItem('tokennet-app-state') ?? 'null')?.state?.lang
      if (isLanguage(previous)) return previous
    }
  } catch { /* No valid preferences available. */ }
  return 'en'
}

export const ACCENT_PRESETS = [
  { key: 'yellow', label: 'Laser Yellow', labelKey: 'settings.accentYellow', dark: '#d4ff00', light: '#596b00', on: '#3a4500' },
  { key: 'iris', label: 'Iris', labelKey: 'settings.accentIris', dark: '#a6aff1', light: '#5459ac', on: '#22254a' },
  { key: 'green',  label: 'Glow Green',   labelKey: 'settings.accentGreen',  dark: '#6dfe9c', light: '#0f8f5f', on: '#005f2e' },
  { key: 'blue',   label: 'Electric Blue', labelKey: 'settings.accentBlue',  dark: '#64a8fe', light: '#1a5fd4', on: '#002a80' },
  { key: 'purple', label: 'Amethyst',      labelKey: 'settings.accentPurple', dark: '#c084fc', light: '#7c3aed', on: '#3b0764' },
  { key: 'orange', label: 'Flame Orange',  labelKey: 'settings.accentOrange', dark: '#fb923c', light: '#c2410c', on: '#431407' },
] as const
export type AccentKey = typeof ACCENT_PRESETS[number]['key']
const DEFAULT_ACCENT = ACCENT_PRESETS[0].key

export function isMacPlatform() {
  if (typeof navigator === 'undefined') return false
  return /mac/i.test(navigator.platform || navigator.userAgent || '')
}

export type LogScope = {
  projectId?: string
  bucket?: number
  start: string
  end: string
  model?: string
  agent?: string
  plan?: string
  vendor?: string
  source?: string
  billing?: Filter
}

interface AppState {
  returnToStats: boolean
  logScope?: LogScope
  openLogs: (scope: LogScope) => void
  currentPage: Exclude<NavPage, 'sources'>
  setPage: (page: NavPage) => void

  settingsSection: SettingsSection
  setSettingsSection: (section: SettingsSection) => void

  checkOnStartup: boolean
  setCheckOnStartup: (v: boolean) => void

  islandVisible: boolean
  setIslandVisible: (v: boolean) => void
  trayVisible: boolean
  setTrayVisible: (v: boolean) => void
  traySyncFailed: boolean
  startInTray: boolean
  setStartInTray: (v: boolean) => void
  closeToTray: boolean
  setCloseToTray: (v: boolean) => void

  theme: Theme
  setTheme: (t: Theme) => void

  lang: Lang
  setLang: (l: Lang) => void

  accent: AccentKey
  setAccent: (a: AccentKey) => void
}

export const useAppStore = create<AppState>()(
  persist(
    (set) => ({
      currentPage: 'workbench',
      // Keep existing shortcuts and native show-page events pointing to the sources tab.
      returnToStats: false,
      setPage: (page) => set(state => page === 'sources'
        ? { currentPage: 'settings', settingsSection: 'sources', logScope: undefined, returnToStats: false }
        : { currentPage: page, logScope: undefined,
          returnToStats: page === 'logs' && (state.currentPage === 'stats' || state.returnToStats) }),
      openLogs: (logScope) => set(state => ({ currentPage: 'logs', logScope,
        returnToStats: state.currentPage === 'stats' || state.returnToStats })),

      settingsSection: 'general',
      setSettingsSection: (settingsSection) => set({ settingsSection }),

      checkOnStartup: true,
      setCheckOnStartup: (checkOnStartup) => set({ checkOnStartup }),

      islandVisible: true,
      setIslandVisible: (v) => set({ islandVisible: v }),
      trayVisible: true,
      setTrayVisible: (trayVisible) => set({ trayVisible, traySyncFailed: false }),
      traySyncFailed: false,
      startInTray: false,
      setStartInTray: (startInTray) => set({ startInTray }),
      closeToTray: true,
      setCloseToTray: (closeToTray) => set({ closeToTray }),

      theme: 'dark',
      setTheme: (theme) => set({ theme }),

      lang: initialLanguage(),
      setLang: (lang) => set({ lang }),

      accent: DEFAULT_ACCENT,
      setAccent: (accent) => set({ accent }),
    }),
    {
      name: 'tokentier-app-state',
      version: 2,
      migrate: (persisted, version) => {
        const saved = persisted as Pick<AppState, 'theme' | 'lang' | 'accent' | 'islandVisible'>
        // Version 1 persisted Iris even when the user never opened Appearance.
        return version === 1 && saved?.accent === 'iris' ? { ...saved, accent: DEFAULT_ACCENT } : saved
      },
      partialize: (s) => ({
        checkOnStartup: s.checkOnStartup,
        theme: s.theme, lang: s.lang, accent: s.accent, islandVisible: s.islandVisible,
        trayVisible: s.trayVisible, startInTray: s.startInTray, closeToTray: s.closeToTray,
      }),
      merge: (persisted: unknown, current) => {
        const saved = persisted as Partial<AppState> | undefined
        return {
          ...current,
          checkOnStartup: saved?.checkOnStartup ?? true,
          theme: saved?.theme ?? current.theme,
          lang: isLanguage(saved?.lang) ? saved.lang : current.lang,
          accent: saved?.accent ?? DEFAULT_ACCENT,
          islandVisible: saved?.islandVisible ?? current.islandVisible,
          trayVisible: saved?.trayVisible ?? current.trayVisible,
          startInTray: saved?.startInTray ?? current.startInTray,
          closeToTray: saved?.closeToTray ?? current.closeToTray,
        }
      },
    }
  )
)
