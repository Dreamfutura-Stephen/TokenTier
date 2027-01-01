import { canQueryRelay, useSources } from '../../stores/sourceStore'
import { Activity, lazy, Suspense, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import WindowChrome, { TITLEBAR_HEIGHT } from './WindowChrome'
import Sidebar from './Sidebar'
import { useAppStore, type NavPage } from '../../stores/appStore'
import { saveQuotaReadings, subscriptionReadings } from '../../lib/quotaHistory'
import type { LocalChannels } from '../../lib/localChannels'
import { invoke, isTauri, isWindowsPlatform, listen, setIslandVisible as setNativeIslandVisible } from '../../lib/tauri'
import NotificationHost from '../NotificationHost'
import { apiQuotaTarget } from '../ApiQuotaValue'
import { channelQuota } from '../../lib/quota'
import { channelLabel, expiryMessage, planExpiries, subscriptionWarnings, takeReminders } from '../../lib/planExpiry'
import { currentFeed, useResetFeeds } from '../../stores/resetFeedStore'
import { takeAnnouncements } from '../../lib/resetFeeds'
import { resetMessages, takeResetReminders } from '../../lib/quotaResets'
import { useBillingStore } from '../../stores/billingStore'
import { useGatewayStore } from '../../stores/gatewayStore'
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
      {page === 'agents'   && <Agents />}
      {page === 'logs'     && <Logs />}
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

function NotificationQuotaMonitor() {
  const { t, i18n } = useTranslation()
  const channels = useGatewayStore(s => s.channels)
  const accounts = useBillingStore(s => s.config.accounts)
  const sub2api = useSources(s => canQueryRelay(s.data, 'sub2api'))
  const config = useNotificationStore(s => s.config)
  const emit = useNotificationStore(s => s.emit)
  const feed = useResetFeeds(s => s.result)
  const warned = useRef(new Set<string>())
  const previous = useRef<LocalChannels | undefined>(undefined)
  const [snapshot, setSnapshot] = useState<LocalChannels>()

  useEffect(() => {
    void useGatewayStore.getState().loadChannels()
    if (!isTauri) return
    let active = true
    function accept(data: LocalChannels) {
      if (!active || !useSources.getState().data?.quota.enabled) return
      const now = Date.now() / 1000
      saveQuotaReadings(subscriptionReadings(data, now), now)
      setSnapshot(old => old && old.quota.checked > data.quota.checked ? old : data)
    }
    // Subscribe first so a completed native poll cannot be missed on launch.
    const listener = listen<Omit<LocalChannels, 'channels'>>('quota-checked', ({ payload }) => {
      accept({ ...payload, channels: [] })
    }).catch(() => undefined)
    void listener.then(async () => {
      if (active) accept(await invoke<LocalChannels>('get_local_channels'))
    }).catch(() => undefined)
    return () => { active = false; void listener.then(dispose => dispose?.()) }
  }, [])

  useEffect(() => {
    if (config.planExpiry && (sub2api || channels.some(c => c.billingAccountId && c.expiresAt))) {
      void useBillingStore.getState().load()
    }
  }, [config.planExpiry, sub2api, channels])

  useEffect(() => {
    const check = () => {
      const sources = useSources.getState().data
      if (!sources?.quota.enabled) return
      const settings = useNotificationStore.getState().config
      const now = new Date()
      const events = takeResetReminders(previous.current, snapshot, settings, +now / 1000)
      if (snapshot?.quota.checked) previous.current = snapshot
      if (events.length) {
        // These messages already include the balance. Suppress a second
        // low-quota alert for the same sample and threshold.
        for (const event of events) {
          if ('percent' in event && event.percent != null && event.percent <= settings.quotaThreshold && settings.quotaWarning) {
            warned.current.add(event.key + ':' + settings.quotaThreshold)
          }
        }
        for (const message of resetMessages(events, t, i18n.language)) void emit(message)
      }
      const current = settings.resetFeeds ? currentFeed(+now / 1000) : undefined
      if (current || settings.resetAt) {
        const deadlines = events.flatMap(e => e.type === 'quotaResetSoon' && 'deadline' in e && e.key.startsWith('codex@') ? [e.deadline] : [])
        for (const message of takeAnnouncements(current, settings, +now / 1000, t, i18n.language, deadlines, useNotificationStore.getState().confirmSocial)) void emit(message)
      }
      if (!settings.planExpiry) return
      const plans = planExpiries(snapshot, channels, accounts, canQueryRelay(sources, 'sub2api'))
      for (const plan of takeReminders(plans, settings, now)) {
        void emit({ type: 'planExpiry', ...expiryMessage(plan, i18n.language) })
      }
    }
    check()
    if (!config.planExpiry && !config.quotaResetSoon && !config.resetFeeds) return
    // Keep time-based reminders and public feed checks running in the tray.
    let active = true
    const ticks = isTauri ? listen('notification-tick', () => {
      if (active) check()
    }).catch(() => undefined) : undefined
    const timer = window.setInterval(check, 30_000)
    window.addEventListener('focus', check)
    document.addEventListener('visibilitychange', check)
    return () => {
      active = false
      void ticks?.then(dispose => dispose?.())
      window.clearInterval(timer)
      window.removeEventListener('focus', check)
      document.removeEventListener('visibilitychange', check)
    }
  }, [config, snapshot, feed, channels, accounts, sub2api, emit, i18n, t])

  useEffect(() => {
    if (!config.quotaWarning || !useSources.getState().data?.quota.enabled) return
    const now = Date.now() / 1000
    function warn(id: string, name: string, percent: number) {
      const key = id + ':' + config.quotaThreshold
      if (percent > config.quotaThreshold + 5) warned.current.delete(key)
      if (percent > config.quotaThreshold || warned.current.has(key)) return
      warned.current.add(key)
      void emit({
        type: 'quotaWarning',
        title: t('settings.quotaWarning'),
        body: t('settings.quotaWarningTriggered', { name, percent: Math.round(percent), threshold: config.quotaThreshold }),
      })
    }
    for (const channel of channels) {
      if (channel.status !== 'ACTIVE' || channel.planType === 'local') continue
      const { percent } = channelQuota(channel, now)
      if (percent != null) warn('channel:' + channel.id, channelLabel(channel), percent)
    }
    for (const { key, name, percent } of subscriptionWarnings(snapshot, now)) warn(key, name, percent)
  }, [channels, snapshot, config.quotaThreshold, config.quotaWarning, emit, t])

  return null
}

export default function AppLayout() {
  const { t } = useTranslation()
  const page = useAppStore((s) => s.currentPage)
  const setPage = useAppStore((s) => s.setPage)
  const { data, reload, error } = useSources()
  useEffect(() => { void reload() }, [reload])
  const onboarded = !!data?.onboarded
  const returnToStats = useAppStore(s => s.returnToStats)
  const inStats = onboarded && page === 'stats'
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
      {/* Keep the scroll container and filters during a log drill-down. Activity
          disconnects effects while hidden. A source change invalidates cached rows. */}
      {onboarded && (inStats || returnToStats) &&
        <Activity mode={inStats ? 'visible' : 'hidden'} key={JSON.stringify(data)}>
          <main className="app-main-surface flex-1 min-w-0 overflow-y-auto" style={{ marginTop: TITLEBAR_HEIGHT }}>
            <Suspense fallback={<PageLoader />}><Stats /></Suspense>
          </main>
        </Activity>}
      {!inStats && <main className="app-main-surface flex-1 min-w-0 overflow-y-auto" style={{ marginTop: isSettings ? 0 : TITLEBAR_HEIGHT }} key={page}>
        {onboarded ? <CurrentPage /> : data || error
          ? <Suspense fallback={<PageLoader />}><Sources onboarding /></Suspense> : <PageLoader />}
      </main>}
      {onboarded && data?.quota.enabled && <NotificationQuotaMonitor />}
      <NotificationHost />
      {data?.quota.enabled && quotaTarget && <Suspense fallback={null}>
        <ApiQuota key={quotaTarget} target={quotaTarget} onClose={closeQuota} />
      </Suspense>}
    </div>
  )
}
