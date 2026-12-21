import { watchBackups } from './stores/backupStore'
import { watchAppUpdates } from './stores/appUpdateStore'
import { useSources } from './stores/sourceStore'
import { useEffect, useLayoutEffect } from 'react'
import { watchPrices } from './stores/pricingStore'
import { useBillingStore } from './stores/billingStore'
import AppLayout from './components/layout/AppLayout'
import i18n from './i18n'
import { invoke, isTauri } from './lib/tauri'
import { useAppStore, ACCENT_PRESETS } from './stores/appStore'

export default function App() {
  useEffect(watchAppUpdates, [])
  useEffect(watchBackups, [])
  useEffect(() => { void useBillingStore.getState().load() }, [])
  const needsPrices = useSources(s => !!(s.data?.local.enabled || s.data?.magpie.enabled || s.data?.ccSwitch.enabled))
  useEffect(() => needsPrices ? watchPrices() : undefined, [needsPrices])
  const theme  = useAppStore((s) => s.theme)
  const lang   = useAppStore((s) => s.lang)
  const accent = useAppStore((s) => s.accent)

  useEffect(() => {
    document.documentElement.lang = lang
    if (isTauri) void invoke('set_island_lang', { lang }).catch(() => console.warn('Could not sync tray language'))
    if (i18n.language !== lang) {
      void i18n.changeLanguage(lang)
    }
  }, [lang])

  useLayoutEffect(() => {
    const root = document.documentElement
    const preset = ACCENT_PRESETS.find((p) => p.key === accent) ?? ACCENT_PRESETS[0]
    const media = window.matchMedia('(prefers-color-scheme: light)')
    const apply = () => {
      const light = theme === 'system' ? media.matches : theme === 'light'
      root.dataset.theme = light ? 'light' : 'dark'
      root.style.setProperty('--color-primary', light ? preset.light : preset.dark)
      root.style.setProperty('--color-primary-dim', light ? preset.dark : preset.light)
      root.style.setProperty('--color-on-primary', light ? '#ffffff' : preset.on)
    }
    apply()
    if (theme === 'system') {
      media.addEventListener('change', apply)
      return () => media.removeEventListener('change', apply)
    }
  }, [accent, theme])

  return <AppLayout />
}
