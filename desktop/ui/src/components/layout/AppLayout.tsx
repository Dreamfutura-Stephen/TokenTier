import { useSources } from '../../stores/sourceStore'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import WindowChrome, { TITLEBAR_HEIGHT } from './WindowChrome'
import Sidebar from './Sidebar'
import { useAppStore, type NavPage } from '../../stores/appStore'
import { saveQuotaReadings, subscriptionReadings } from '../../lib/quotaHistory'
import type { LocalChannels } from '../../lib/localChannels'
import { isTauri, isWindowsPlatform, listen, setIslandVisible as setNativeIslandVisible } from '../../lib/tauri'
import NotificationHost from '../NotificationHost'
import { apiQuotaTarget } from '../ApiQuotaValue'
import { useGatewayStore, type Channel } from '../../stores/gatewayStore'
import { useNotificationStore } from '../../stores/notificationStore'

const Sources = lazy(() => import('../../pages/Sources'))
const Workbench = lazy(() => import('../../pages/Workbench'))
const Providers = lazy(() => import('../../pages/Providers'))
const Agents   = lazy(() => import('../../pages/Agents'))
const Stats    = lazy(() => import('../../pages/Stats'))
const Logs = lazy(() => import('../../pages/Logs'))
const Settings = lazy(() => import('../../pages/Settings'))
const Terminal = lazy(() => import('../../pages/Terminal'))
const ApiQuota = lazy(() => import('../ApiQuota'))
function PageLoader() {
  return (
    <div className="flex-1 flex items-center justify-center">
      <span className="material-symbols-outlined animate-spin" style={{ color: 'var(--color-primary)', fontSize: 24 }}>
        progress_activity
      </span>
    </div>
  )
}

function CurrentPage() {
  const page = useAppStore((s) => s.currentPage)
  return (
    <Suspense fallback={<PageLoader />}>
      {page === 'workbench' && <Workbench />}
      {page === 'providers'  && <Providers />}
      {page === 'sources' && <Sources />}
      {page === 'agents'   && <Agents />}
      {page === 'logs'     && <Logs />}
      {page === 'stats'    && <Stats />}
      {page === 'settings' && <Settings />}
      {page === 'terminal' && <Terminal />}
    </Suspense>
  )
}

function useExternalNavigation() {
  const setPage = useAppStore((s) => s.setPage)
  const [quotaTarget, setQuotaTarget] = useState<string>()

  useEffect(() => {
    const legacyEvents: Array<[string, NavPage]> = [
      ['show-status', 'stats'],
      ['show-agents', 'agents'],
      ['show-settings', 'settings'],
      ['show-about', 'settings'],
    ]
    const validPages = new Set<NavPage>(['workbench', 'sources', 'agents', 'providers', 'stats', 'logs', 'settings', 'terminal'])
    const unlisteners: Array<() => void> = []
    let disposed = false

    const register = async () => {
      const stop = await listen<string>('show-page', (event) => {
        if (disposed) return
        const target = apiQuotaTarget(event.payload)
        if (target) return setQuotaTarget(target)
        const page = event.payload as NavPage
        if (validPages.has(page)) setPage(page)
      })
      if (disposed) return stop()
      unlisteners.push(stop)

      for (const [eventName, page] of legacyEvents) {
        const unlisten = await listen(eventName, () => {
          if (eventName === 'show-about') useAppStore.getState().setSettingsSection('about')
          if (eventName === 'show-settings') useAppStore.getState().setSettingsSection('general')
          setPage(page)
        })
        if (disposed) {
          unlisten()
        } else {
          unlisteners.push(unlisten)
        }
      }
    }

    register()

    return () => {
      disposed = true
      unlisteners.forEach((unlisten) => unlisten())
    }
  }, [setPage])
  return { quotaTarget, closeQuota: () => setQuotaTarget(undefined) }
}

function getAvailablePercent(channel: Channel) {
  if (channel.quotaUnit === 'percent') {
    const used = channel.usedPercent ?? channel.quotaUsed
    return typeof used === 'number' ? Math.max(0, 100 - used) : null
  }

  if (typeof channel.balance === 'number') {
    const limit = channel.balanceLimit ?? channel.quotaLimit
    return limit && limit > 0 ? Math.max(0, (channel.balance / limit) * 100) : null
  }

  if (typeof channel.quotaUsed === 'number' && channel.quotaLimit && channel.quotaLimit > 0) {
    return Math.max(0, ((channel.quotaLimit - channel.quotaUsed) / channel.quotaLimit) * 100)
  }

  if (typeof channel.usedPercent === 'number') {
    return Math.max(0, 100 - channel.usedPercent)
  }

  return null
}

function NotificationQuotaMonitor() {
  const { t } = useTranslation()
  const channels = useGatewayStore((state) => state.channels)
  const loadChannels = useGatewayStore((state) => state.loadChannels)
  const config = useNotificationStore((state) => state.config)
  const emitNotification = useNotificationStore((state) => state.emit)
  const warnedRef = useRef(new Set<string>())

  useEffect(() => {
    if (!isTauri) return
    // Store the native poller's measurements even when no report is mounted.
    const listener = listen<Omit<LocalChannels, 'channels'>>('quota-checked', ({ payload }) => {
      const now = Date.now() / 1000
      saveQuotaReadings(subscriptionReadings({ ...payload, channels: [] }, now), now)
    }).catch(() => undefined)
    return () => { void listener.then(dispose => dispose?.()) }
  }, [])

  useEffect(() => {
    void loadChannels()
  }, [loadChannels])

  useEffect(() => {
    if (!config.quotaWarning) return

    channels.forEach((channel) => {
      const availablePercent = getAvailablePercent(channel)
      if (availablePercent == null) return

      const key = `${channel.id}:${config.quotaThreshold}`
      if (availablePercent <= config.quotaThreshold && !warnedRef.current.has(key)) {
        warnedRef.current.add(key)
        emitNotification({
          type: 'quotaWarning',
          title: t('settings.quotaWarning'),
          body: t('settings.quotaWarningTriggered', {
            name: channel.name,
            percent: Math.max(0, Math.round(availablePercent)),
            threshold: config.quotaThreshold,
          }),
        })
      }

      if (availablePercent > config.quotaThreshold + 5) {
        warnedRef.current.delete(key)
      }
    })
  }, [channels, config.quotaThreshold, config.quotaWarning, emitNotification, t])

  return null
}

export default function AppLayout() {
  const { t } = useTranslation()
  const page = useAppStore((s) => s.currentPage)
  const setPage = useAppStore((s) => s.setPage)
  const { data, reload, error } = useSources()
  useEffect(() => { void reload() }, [reload])
  const onboarded = !!data?.onboarded
  const isSettings = onboarded && page === 'settings'
  const islandVisible = useAppStore((s) => s.islandVisible)
  const trayVisible = useAppStore((s) => s.trayVisible)
  const lastTrayVisible = useRef(false)
  const startInTray = useAppStore((s) => s.startInTray)
  const closeToTray = useAppStore((s) => s.closeToTray)
  const { quotaTarget, closeQuota } = useExternalNavigation()

  useEffect(() => {
    let current = true
    void setNativeIslandVisible(islandVisible, { trayVisible, startInTray, closeToTray }).then((applied) => {
      if (!current || !isWindowsPlatform()) return
      if (applied) lastTrayVisible.current = trayVisible
      else useAppStore.setState({ trayVisible: lastTrayVisible.current, traySyncFailed: true })
    })
    return () => { current = false }
  }, [islandVisible, trayVisible, startInTray, closeToTray])

  return (
    <div className={`app-window-frame flex w-full h-full${isSettings ? ' flex-col' : ''}`} style={{ background: 'var(--color-bg)', position: 'relative' }}>
      <WindowChrome>
        {isSettings && (
          <>
            <button type="button" className="chrome-back-home" onClick={() => setPage('workbench')}>
              <span className="material-symbols-outlined" aria-hidden="true">arrow_back</span>
              {t('common.backHome')}
            </button>
            <span className="chrome-page-title">{t('settings.title')}</span>
          </>
        )}
      </WindowChrome>
      {onboarded && !isSettings && <Sidebar />}
      <main className="app-main-surface flex-1 min-w-0 overflow-y-auto" style={{ marginTop: isSettings ? 0 : TITLEBAR_HEIGHT }} key={page}>
        {onboarded ? <CurrentPage /> : data || error
          ? <Suspense fallback={<PageLoader />}><Sources onboarding /></Suspense> : <PageLoader />}
      </main>
      {data?.quota.enabled && <NotificationQuotaMonitor />}
      <NotificationHost />
      {data?.quota.enabled && quotaTarget && <Suspense fallback={null}>
        <ApiQuota key={quotaTarget} target={quotaTarget} onClose={closeQuota} />
      </Suspense>}
    </div>
  )
}
