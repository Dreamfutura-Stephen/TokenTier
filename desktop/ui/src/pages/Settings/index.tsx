import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { isMacPlatform, useAppStore, ACCENT_PRESETS, type SettingsSection } from '../../stores/appStore'
import AppUpdateButton from '../../components/AppUpdateButton'
import { updateBusy, useAppUpdate } from '../../stores/appUpdateStore'
import { isTauri, isWindowsPlatform } from '../../lib/tauri'
import { loadNotificationConfig, useNotificationStore, type NotificationConfig } from '../../stores/notificationStore'
import Sources from '../Sources'
import ShortcutsPanel from './ShortcutsPanel'
import { useAgentDetection, quotaGuide, quotaPath } from '../../lib/detectedAgents'
import { directory, hiddenAgentsKey, loadHiddenAgents, searchAgents } from '../../lib/agentDirectory'
import { version as appVersion } from '../../../package.json'
import { AgentMark } from '../../components/AgentMark'

type Sect = SettingsSection

const NAV: { id: Sect; labelKey: string }[] = [
  { id: 'general',       labelKey: 'settings.general' },
  { id: 'sources',       labelKey: 'nav.sources' },
  { id: 'appearance',    labelKey: 'settings.appearance' },
  { id: 'shortcuts',     labelKey: 'settings.shortcuts' },
  { id: 'agents-config', labelKey: 'nav.agents' },
  { id: 'notifications', labelKey: 'settings.notifications' },
  { id: 'about',         labelKey: 'settings.about' },
]

function Toggle({ defaultOn = false, checked, onChange, ariaLabel }: { defaultOn?: boolean; checked?: boolean; onChange?: (next: boolean) => void; ariaLabel?: string }) {
  const [localOn, setLocalOn] = useState(defaultOn)
  const controlled = typeof checked === 'boolean'
  const on = controlled ? checked : localOn
  const toggle = () => {
    const next = !on
    if (!controlled) setLocalOn(next)
    onChange?.(next)
  }
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={ariaLabel}
      onClick={toggle}
      style={{ width: 40, height: 22, borderRadius: 99, background: on ? 'var(--color-primary)' : 'var(--color-surface-top)', cursor: 'pointer', position: 'relative', transition: 'background 0.2s', flexShrink: 0, border: 0, padding: 0 }}
    >
      <div style={{ position: 'absolute', top: 3, left: on ? 20 : 3, width: 16, height: 16, borderRadius: '50%', background: on ? 'var(--color-on-primary)' : 'var(--color-text-dim)', transition: 'left 0.2s' }} />
    </button>
  )
}

function Row({ label, desc, children }: { label: string; desc?: string; children: React.ReactNode }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 0', borderBottom: '1px solid var(--color-border)', gap: 16 }}>
      <div>
        <div style={{ fontSize: 13, color: 'var(--color-text)' }}>{label}</div>
        {desc && <div style={{ fontSize: 11, color: 'var(--color-text-dim)', marginTop: 3 }}>{desc}</div>}
      </div>
      {children}
    </div>
  )
}

function Group({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div style={{ marginBottom: 28 }}>
      <div style={{ fontFamily: 'var(--font-headline)', fontSize: 9, textTransform: 'uppercase', letterSpacing: '0.12em', color: 'var(--color-text-dim)', marginBottom: 4 }}>{label}</div>
      {children}
    </div>
  )
}

function AppUpdates() {
  const { t } = useTranslation()
  const automatic = useAppStore(s => s.checkOnStartup)
  const setAutomatic = useAppStore(s => s.setCheckOnStartup)
  const { phase, release, error, check, openRelease } = useAppUpdate()
  const status = !isTauri ? t('usage.desktop')
    : error ? t('updates.' + error)
    : phase === 'current' ? t('settings.currentLatest')
    : phase === 'checkFailed' ? t('updates.checkFailed')
    : phase === 'installer' ? t('updates.installer')
    : phase === 'checking' ? t('updates.checking')
    : release ? t('updates.available', { version: release.version })
    : t('updates.idle')
  return <Group label={t('updates.title')}>
    <Row label={t('updates.automatic')} desc={t('updates.hint')}>
      <Toggle ariaLabel={t('updates.automatic')} checked={automatic} onChange={setAutomatic} />
    </Row>
    <Row label={status}>
      <div className="app-update-actions">
        <button type="button" className="app-update-link" onClick={openRelease} disabled={updateBusy(phase)}>
          GitHub <span aria-hidden="true">↗</span>
        </button>
        {isTauri && <button type="button" className="app-update-check" disabled={updateBusy(phase)} onClick={() => check()}>
          {t('settings.checkUpdate')}
        </button>}
        <AppUpdateButton />
      </div>
    </Row>
  </Group>
}

function WindowsTraySettings() {
  const { t } = useTranslation()
  const trayVisible = useAppStore((s) => s.trayVisible)
  const setTrayVisible = useAppStore((s) => s.setTrayVisible)
  const traySyncFailed = useAppStore((s) => s.traySyncFailed)
  const quickView = useAppStore((s) => s.islandVisible)
  const setQuickView = useAppStore((s) => s.setIslandVisible)
  const startInTray = useAppStore((s) => s.startInTray)
  const setStartInTray = useAppStore((s) => s.setStartInTray)
  const closeToTray = useAppStore((s) => s.closeToTray)
  const setCloseToTray = useAppStore((s) => s.setCloseToTray)

  return (
    <Group label={t('settings.systemTray')}>
      <Row label={t('settings.trayVisible')} desc={t('settings.trayVisibleDesc')}>
        <Toggle checked={trayVisible} onChange={setTrayVisible} ariaLabel={t('settings.trayVisible')} />
      </Row>
      {traySyncFailed && (
        <div role="alert" style={{ color: 'var(--color-text)', fontSize: 12, marginTop: 8 }}>{t('settings.traySyncFailed')}</div>
      )}
      {trayVisible && (
        <>
          <Row label={t('settings.trayQuickView')} desc={t('settings.trayQuickViewDesc')}>
            <Toggle checked={quickView} onChange={setQuickView} ariaLabel={t('settings.trayQuickView')} />
          </Row>
          <Row label={t('settings.minimizeToTray')} desc={t('settings.minimizeToTrayDesc')}>
            <Toggle checked={startInTray} onChange={setStartInTray} ariaLabel={t('settings.minimizeToTray')} />
          </Row>
          <Row label={t('settings.closeToTray')} desc={t('settings.closeToTrayDesc')}>
            <Toggle checked={closeToTray} onChange={setCloseToTray} ariaLabel={t('settings.closeToTray')} />
          </Row>
        </>
      )}
    </Group>
  )
}

type NotifMode = 'popup' | 'voice' | 'both' | 'none'

function NotificationsPanel() {
  const { t } = useTranslation()
  const setNotificationConfig = useNotificationStore((state) => state.setConfig)
  const emitNotification = useNotificationStore((state) => state.emit)
  const [initialConfig] = useState(() => loadNotificationConfig())
  const [popupEnabled, setPopupEnabled] = useState(initialConfig.popupEnabled)
  const [voiceEnabled, setVoiceEnabled] = useState(initialConfig.voiceEnabled)
  const [quotaWarning, setQuotaWarning] = useState(initialConfig.quotaWarning)
  const [quotaRefresh, setQuotaRefresh] = useState(initialConfig.quotaRefresh)
  const [taskDone, setTaskDone] = useState(initialConfig.taskDone)
  const [taskFail, setTaskFail] = useState(initialConfig.taskFail)
  const [quotaThreshold, setQuotaThreshold] = useState(initialConfig.quotaThreshold)
  const [saved, setSaved] = useState(false)

  const handleSave = () => {
    const nextConfig: NotificationConfig = { popupEnabled, voiceEnabled, quotaWarning, quotaRefresh, taskDone, taskFail, quotaThreshold }
    setNotificationConfig(nextConfig)
    setSaved(true)
    emitNotification({
      type: 'system',
      title: t('settings.notificationSavedTitle'),
      body: t('settings.notificationSavedBody'),
    })
    setTimeout(() => setSaved(false), 2000)
  }

  const handleTestNotification = () => {
    const nextConfig: NotificationConfig = { popupEnabled, voiceEnabled, quotaWarning, quotaRefresh, taskDone, taskFail, quotaThreshold }
    setNotificationConfig(nextConfig)
    emitNotification({
      type: 'system',
      title: t('settings.testNotificationTitle'),
      body: t('settings.testNotificationBody', { threshold: quotaThreshold }),
    })
  }

  const activeMode: NotifMode = popupEnabled && voiceEnabled ? 'both' : popupEnabled ? 'popup' : voiceEnabled ? 'voice' : 'none'

  return (
    <div>
      <h2 style={{ fontFamily: 'var(--font-headline)', fontSize: 20, fontWeight: 700, color: 'var(--color-text)', marginBottom: 24 }}>{t('settings.notifications')}</h2>

      {/* 通知方式 */}
      <div style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 12, overflow: 'hidden', marginBottom: 20 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '16px 20px', borderBottom: '1px solid var(--color-border)' }}>
          <span className="material-symbols-outlined" style={{ fontSize: 20, color: 'var(--color-primary)' }}>notifications_active</span>
          <div style={{ flex: 1 }}>
            <div style={{ fontFamily: 'var(--font-headline)', fontSize: 13, fontWeight: 700, color: 'var(--color-text)' }}>{t('settings.notificationMethods')}</div>
            <div style={{ fontSize: 11, color: 'var(--color-text-dim)', marginTop: 2 }}>{t('settings.notificationMethodsDesc')}</div>
          </div>
          {activeMode !== 'none' && (
            <span style={{ padding: '3px 8px', borderRadius: 4, background: 'color-mix(in srgb, var(--color-primary) 12%, transparent)', color: 'var(--color-primary)', fontSize: 10, fontFamily: 'var(--font-headline)', fontWeight: 700 }}>
              {activeMode === 'both' ? t('settings.notifyBoth') : activeMode === 'popup' ? t('settings.notifyPopup') : t('settings.notifyVoice')}
            </span>
          )}
        </div>
        <div style={{ padding: '8px 20px 16px' }}>
          {/* 弹窗提醒 */}
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 16, padding: '14px 0', borderBottom: '1px solid var(--color-border)' }}>
            <div style={{ width: 40, height: 40, borderRadius: 10, background: 'var(--color-surface-top)', border: '1px solid var(--color-border)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
              <span className="material-symbols-outlined" style={{ fontSize: 20, color: popupEnabled ? 'var(--color-primary)' : 'var(--color-text-dim)' }}>notifications</span>
            </div>
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text)', marginBottom: 3 }}>{t('settings.popupNotify')}</div>
              <div style={{ fontSize: 11, color: 'var(--color-text-dim)', lineHeight: 1.5 }}>{t('settings.popupNotifyDesc')}</div>
            </div>
            <div onClick={() => setPopupEnabled(v => !v)} style={{ width: 40, height: 22, borderRadius: 99, background: popupEnabled ? 'var(--color-primary)' : 'var(--color-surface-top)', cursor: 'pointer', position: 'relative', transition: 'background 0.2s', flexShrink: 0, marginTop: 9 }}>
              <div style={{ position: 'absolute', top: 3, left: popupEnabled ? 20 : 3, width: 16, height: 16, borderRadius: '50%', background: popupEnabled ? 'var(--color-on-primary)' : 'var(--color-text-dim)', transition: 'left 0.2s' }} />
            </div>
          </div>
          {/* 语音提醒 */}
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 16, padding: '14px 0' }}>
            <div style={{ width: 40, height: 40, borderRadius: 10, background: 'var(--color-surface-top)', border: '1px solid var(--color-border)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
              <span className="material-symbols-outlined" style={{ fontSize: 20, color: voiceEnabled ? 'var(--color-primary)' : 'var(--color-text-dim)' }}>volume_up</span>
            </div>
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text)', marginBottom: 3 }}>{t('settings.voiceNotify')}</div>
              <div style={{ fontSize: 11, color: 'var(--color-text-dim)', lineHeight: 1.5 }}>{t('settings.voiceNotifyDesc')}</div>
            </div>
            <div onClick={() => setVoiceEnabled(v => !v)} style={{ width: 40, height: 22, borderRadius: 99, background: voiceEnabled ? 'var(--color-primary)' : 'var(--color-surface-top)', cursor: 'pointer', position: 'relative', transition: 'background 0.2s', flexShrink: 0, marginTop: 9 }}>
              <div style={{ position: 'absolute', top: 3, left: voiceEnabled ? 20 : 3, width: 16, height: 16, borderRadius: '50%', background: voiceEnabled ? 'var(--color-on-primary)' : 'var(--color-text-dim)', transition: 'left 0.2s' }} />
            </div>
          </div>
        </div>
      </div>

      {/* 通知事件 */}
      <div style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 12, overflow: 'hidden', marginBottom: 20 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '16px 20px', borderBottom: '1px solid var(--color-border)' }}>
          <span className="material-symbols-outlined" style={{ fontSize: 20, color: 'var(--color-primary)' }}>event_note</span>
          <div style={{ flex: 1 }}>
            <div style={{ fontFamily: 'var(--font-headline)', fontSize: 13, fontWeight: 700, color: 'var(--color-text)' }}>{t('settings.notificationEvents')}</div>
            <div style={{ fontSize: 11, color: 'var(--color-text-dim)', marginTop: 2 }}>{t('settings.notificationEventsDesc')}</div>
          </div>
        </div>
        <div style={{ padding: '4px 20px 8px' }}>
          {[
            { key: 'quotaWarning', label: t('settings.quotaWarning'), desc: t('settings.quotaWarningDesc', { threshold: quotaThreshold }), value: quotaWarning, set: setQuotaWarning },
            { key: 'quotaRefresh', label: t('settings.quotaRefresh'), desc: t('settings.quotaRefreshDesc'), value: quotaRefresh, set: setQuotaRefresh },
            { key: 'taskDone',    label: t('settings.taskDone'), desc: t('settings.taskDoneDesc'), value: taskDone,    set: setTaskDone },
            { key: 'taskFail',    label: t('settings.taskFail'), desc: t('settings.taskFailDesc'), value: taskFail,  set: setTaskFail },
          ].map((item, i, arr) => (
            <div key={item.key} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '13px 0', borderBottom: i < arr.length - 1 ? '1px solid var(--color-border)' : 'none', gap: 16 }}>
              <div>
                <div style={{ fontSize: 13, color: 'var(--color-text)', marginBottom: 2 }}>{item.label}</div>
                <div style={{ fontSize: 11, color: 'var(--color-text-dim)' }}>{item.desc}</div>
              </div>
              <div onClick={() => item.set(v => !v)} style={{ width: 40, height: 22, borderRadius: 99, background: item.value ? 'var(--color-primary)' : 'var(--color-surface-top)', cursor: 'pointer', position: 'relative', transition: 'background 0.2s', flexShrink: 0 }}>
                <div style={{ position: 'absolute', top: 3, left: item.value ? 20 : 3, width: 16, height: 16, borderRadius: '50%', background: item.value ? 'var(--color-on-primary)' : 'var(--color-text-dim)', transition: 'left 0.2s' }} />
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 额度预警阈值 */}
      <div style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 12, overflow: 'hidden', marginBottom: 20 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '16px 20px', borderBottom: '1px solid var(--color-border)' }}>
          <span className="material-symbols-outlined" style={{ fontSize: 20, color: 'var(--color-primary)' }}>warning</span>
          <div style={{ flex: 1 }}>
            <div style={{ fontFamily: 'var(--font-headline)', fontSize: 13, fontWeight: 700, color: 'var(--color-text)' }}>{t('settings.quotaThreshold')}</div>
            <div style={{ fontSize: 11, color: 'var(--color-text-dim)', marginTop: 2 }}>{t('settings.quotaThresholdDesc')}</div>
          </div>
          <span style={{ padding: '3px 8px', borderRadius: 4, background: 'color-mix(in srgb, var(--color-primary) 12%, transparent)', color: 'var(--color-primary)', fontSize: 11, fontFamily: 'var(--font-headline)', fontWeight: 700 }}>{quotaThreshold}%</span>
        </div>
        <div style={{ padding: '20px 20px 16px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
            <span style={{ fontSize: 11, color: 'var(--color-text-dim)', flexShrink: 0 }}>5%</span>
            <input
              type="range" min={5} max={50} step={5}
              value={quotaThreshold}
              onChange={e => setQuotaThreshold(Number(e.target.value))}
              style={{ flex: 1, accentColor: 'var(--color-primary)', cursor: 'pointer' }}
            />
            <span style={{ fontSize: 11, color: 'var(--color-text-dim)', flexShrink: 0 }}>50%</span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 6 }}>
            {[5,10,15,20,25,30,35,40,45,50].map(v => (
              <span key={v} onClick={() => setQuotaThreshold(v)} style={{ fontSize: 9, color: quotaThreshold === v ? 'var(--color-primary)' : 'var(--color-text-dim)', cursor: 'pointer', fontFamily: 'var(--font-headline)' }}>{v}%</span>
            ))}
          </div>
        </div>
      </div>

      {/* 保存按钮 */}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, flexWrap: 'wrap' }}>
        <button
          onClick={handleTestNotification}
          style={{ padding: '10px 18px', borderRadius: 8, border: '1px solid var(--color-border)', background: 'var(--color-surface)', color: 'var(--color-text)', cursor: 'pointer', fontFamily: 'var(--font-headline)', fontSize: 12, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}
        >
          <span className="material-symbols-outlined" style={{ fontSize: 16 }}>notifications_active</span>
          {t('settings.sendTestNotification')}
        </button>
        <button
          onClick={handleSave}
          style={{ padding: '10px 24px', borderRadius: 8, border: 'none', background: saved ? 'color-mix(in srgb, var(--color-primary) 15%, transparent)' : 'var(--color-primary)', color: saved ? 'var(--color-primary)' : 'var(--color-on-primary)', cursor: 'pointer', fontFamily: 'var(--font-headline)', fontSize: 12, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6, transition: 'all 0.2s' }}
        >
          <span className="material-symbols-outlined" style={{ fontSize: 16 }}>{saved ? 'check' : 'save'}</span>
          {saved ? t('settings.saved') : t('settings.saveConfig')}
        </button>
      </div>
    </div>
  )
}

function AgentConfigPanel() {
  const { t, i18n } = useTranslation()
  const guide = quotaGuide(i18n.language)
  const { installed, status, refresh } = useAgentDetection()
  const [hidden, setHidden] = useState(loadHiddenAgents)
  const [search, setSearch] = useState('')
  const [saveFailed, setSaveFailed] = useState(false)
  const matches = searchAgents(directory, search, key => t(key))
  const groups = [
    { heading: 'agents.installed', agents: matches.filter(agent => installed[agent.key] === true), detected: true },
    { heading: 'agents.undetected', agents: matches.filter(agent => installed[agent.key] === false), detected: false },
    { heading: 'settings.agentCardsAvailable', agents: matches.filter(agent => installed[agent.key] == null), detected: false },
  ]

  function setVisible(key: string, visible: boolean) {
    const next = new Set(hidden)
    if (visible) next.delete(key)
    else next.add(key)
    try {
      localStorage.setItem(hiddenAgentsKey, JSON.stringify([...next]))
      setHidden(next)
      setSaveFailed(false)
    } catch { setSaveFailed(true) }
  }

  return <div className="settings-agent-config">
    <header className="settings-agent-head">
      <h2>{t('agents.manage')}</h2>
      <p>{t('settings.agentCardSubtitle')}</p>
    </header>
    <div className="settings-agent-toolbar">
      <label className="settings-agent-search">
        <span className="material-symbols-outlined" aria-hidden="true">search</span>
        <input type="search" value={search} onChange={event => setSearch(event.target.value)}
          placeholder={t('agents.search')} aria-label={t('agents.search')} />
      </label>
      {status !== 'unavailable' && <button type="button" disabled={status === 'loading'} onClick={refresh}>
        <span className="material-symbols-outlined" aria-hidden="true">refresh</span>
        {t(status === 'loading' ? 'common.loading' : 'agents.rescan')}
      </button>}
    </div>
    {saveFailed && <p role="alert">{t('agents.failed')}</p>}
    {status === 'error' && <p role="alert">{t('agents.scanFailed')}</p>}
    {status === 'unavailable' && <p role="status">{t('usage.desktop')}</p>}
    {!matches.length && <p role="status">{t('agents.noMatch')}</p>}
    {groups.map(({ heading, agents, detected }) => agents.length > 0 &&
      <section key={heading} aria-label={t(heading)}>
        <h3>{t(heading)} <span>{agents.length}</span></h3>
        <div className="settings-agent-entries">
          {agents.map(agent => {
            const visible = !hidden.has(agent.key)
            const description = 'descKey' in agent ? t(agent.descKey)
              : quotaPath(agent.key, guide) ?? agent.vendor + ' · ' + agent.kind
            return <div className="settings-agent-entry" key={agent.key}>
              <AgentMark id={agent.key} />
              <div>
                <strong>{agent.name}</strong>
                <p title={description}>{description}</p>
              </div>
              {detected && <Toggle checked={visible} onChange={value => setVisible(agent.key, value)}
                ariaLabel={t(visible ? 'settings.agentCardDisable' : 'settings.agentCardEnable', { name: agent.name })} />}
            </div>
          })}
        </div>
      </section>
    )}
  </div>
}

export default function Settings() {
  const { t, i18n } = useTranslation()
  const theme    = useAppStore((s) => s.theme)
  const setTheme = useAppStore((s) => s.setTheme)
  const lang      = useAppStore((s) => s.lang)
  const setLang   = useAppStore((s) => s.setLang)
  const accent    = useAppStore((s) => s.accent)
  const setAccent = useAppStore((s) => s.setAccent)
  const islandVisible = useAppStore((s) => s.islandVisible)
  const setIslandVisible = useAppStore((s) => s.setIslandVisible)
  const sect = useAppStore((s) => s.settingsSection)
  const setSettingsSection = useAppStore((s) => s.setSettingsSection)
  const isMac = isMacPlatform()
  const isWindows = isWindowsPlatform()
  const islandLabel = isMac ? t('settings.topIsland') : t('settings.floatingIslandIcon')
  const islandDesc = isMac ? t('settings.topIslandMacDesc') : t('settings.floatingIslandIconDesc')

  return (
    <div style={{ display: 'flex', flexDirection: 'column', height: '100%' }}>

      <nav className="settings-sections" aria-label={t('settings.title')}>
        {NAV.map(n => (
          <button key={n.id} aria-pressed={sect === n.id} onClick={() => setSettingsSection(n.id)}>
            {t(n.labelKey)}
          </button>
        ))}
      </nav>

      {/* Content */}
      <div key={sect} style={{ flex: 1, overflowY: 'auto', padding: '28px 32px', background: 'var(--color-bg)', color: 'var(--color-text)' }}>

        {sect === 'sources' && <Sources />}

        {sect === 'general' && (
          <>
            <h2 style={{ fontFamily: 'var(--font-headline)', fontSize: 20, fontWeight: 700, color: 'var(--color-text)', marginBottom: 24 }}>{t('settings.general')}</h2>
            <Group label={t('settings.startup')}>
              <Row label={t('settings.autoStart')} desc={t('settings.autoStartDesc')}><Toggle /></Row>
              {!isWindows && (
                <>
                  <Row label={t('settings.minimizeToTray')} desc={t('settings.minimizeToTrayDesc')}><Toggle /></Row>
                  <Row label={islandLabel} desc={islandDesc}>
                    <Toggle checked={islandVisible} onChange={setIslandVisible} ariaLabel={islandLabel} />
                  </Row>
                </>
              )}
            </Group>
            {isWindows && <WindowsTraySettings />}
            <Group label={t('settings.dataCache')}>
              <Row label={t('settings.autoCleanLog')} desc={t('settings.autoCleanLogDesc')}><Toggle defaultOn /></Row>
              <Row label={t('settings.clearCache')} desc={t('settings.clearCacheDesc')}>
                <button style={{ padding: '6px 14px', borderRadius: 7, background: 'rgba(255,113,108,0.08)', border: '1px solid rgba(255,113,108,0.2)', color: '#ff716c', fontFamily: 'var(--font-headline)', fontSize: 10, fontWeight: 700, cursor: 'pointer' }}>{t('settings.clearNow')}</button>
              </Row>
            </Group>
            <Group label={t('settings.language')}>
              <Row label={t('settings.langLabel')} desc={t('settings.langDesc')}>
                <select
                  value={lang}
                  onChange={(e) => { const v = e.target.value as import('../../stores/appStore').Lang; setLang(v); i18n.changeLanguage(v) }}
                  style={{ background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 7, color: 'var(--color-text)', fontFamily: 'var(--font-headline)', fontSize: 11, padding: '6px 12px', outline: 'none', cursor: 'pointer' }}
                >
                  <option value="zh">简体中文</option>
                  <option value="en">English</option>
                  <option value="zh-tw">繁體中文</option>
                  <option value="ja">日本語</option>
                  <option value="ko">한국어</option>
                  <option value="es">Español</option>
                  <option value="fr">Français</option>
                </select>
              </Row>
            </Group>
          </>
        )}

        {sect === 'appearance' && (
          <>
            <h2 style={{ fontFamily: 'var(--font-headline)', fontSize: 20, fontWeight: 700, color: 'var(--color-text)', marginBottom: 24 }}>{t('settings.appearance')}</h2>
            <Group label={t('settings.themeLabel')}>
              <div style={{ display: 'flex', gap: 10 }}>
                {([{ key: 'dark', labelKey: 'settings.dark', preview: '#0e0e0f' }, { key: 'light', labelKey: 'settings.light', preview: '#f0f0f1' }, { key: 'system', labelKey: 'settings.system', preview: 'linear-gradient(135deg,#0e0e0f 50%,#f0f0f1 50%)' }] as const).map((th) => (
                  <div key={th.key} onClick={() => setTheme(th.key)} style={{ textAlign: 'center', cursor: 'pointer' }}>
                    <div style={{ width: 80, height: 52, borderRadius: 8, background: th.preview, border: theme === th.key ? '2px solid var(--color-primary)' : '2px solid var(--color-border)', marginBottom: 6, transition: 'border-color 0.15s' }} />
                    <div style={{ fontFamily: 'var(--font-headline)', fontSize: 10, color: theme === th.key ? 'var(--color-primary)' : 'var(--color-text-dim)' }}>{t(th.labelKey)}</div>
                  </div>
                ))}
              </div>
            </Group>
            <Group label={t('settings.accentColor')}>
              <div style={{ paddingTop: 6, display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                {ACCENT_PRESETS.map((p) => {
                  const color = `light-dark(${p.light}, ${p.dark})`
                  const selected = accent === p.key
                  return (
                    <div
                      key={p.key}
                      onClick={() => setAccent(p.key)}
                      style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, cursor: 'pointer' }}
                    >
                      <div style={{
                        width: 36, height: 36, borderRadius: '50%', background: color,
                        border: selected ? `3px solid var(--color-text)` : '3px solid transparent',
                        boxShadow: selected ? `0 0 0 2px color-mix(in srgb, ${color} 33%, transparent)` : 'none',
                        transition: 'all 0.15s',
                      }} />
                      <span style={{
                        fontFamily: 'var(--font-headline)', fontSize: 9, fontWeight: 700,
                        color: selected ? 'var(--color-text)' : 'var(--color-text-dim)',
                        letterSpacing: '0.06em',
                      }}>{t(p.labelKey)}</span>
                    </div>
                  )
                })}
              </div>
            </Group>
          </>
        )}

        {sect === 'agents-config' && <AgentConfigPanel />}

        {sect === 'shortcuts' && <ShortcutsPanel />}
        {sect === 'notifications' && <NotificationsPanel />}
        {sect === 'about' && (
          <>
            <h2 style={{ fontFamily: 'var(--font-headline)', fontSize: 20, fontWeight: 700, color: 'var(--color-text)', marginBottom: 24 }}>{t('settings.aboutTitle')} tokentier</h2>
            <Group label={t('settings.version')}>
              <Row label={t('settings.version')}>
                <span style={{ fontFamily: 'var(--font-headline)', fontSize: 12, color: 'var(--color-primary)' }}>v{appVersion}</span>
              </Row>
              <Row label={t('settings.buildNumber')}>
                <span style={{ fontFamily: 'var(--font-headline)', fontSize: 12, color: 'var(--color-text-dim)' }}>desktop-react-{appVersion}</span>
              </Row>
            </Group>
            <AppUpdates />
          </>
        )}

      </div>
    </div>
  )
}
