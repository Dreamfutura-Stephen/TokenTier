import OfficialResets from './OfficialResets'
import BackupSettings from './BackupSettings'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { isMacPlatform, useAppStore, ACCENT_PRESETS, type SettingsSection } from '../../stores/appStore'
import AppUpdateButton from '../../components/AppUpdateButton'
import { updateBusy, useAppUpdate } from '../../stores/appUpdateStore'
import { releaseNotes } from './releaseNotes'
import { isTauri, isWindowsPlatform, notificationPermission, openExternalUrl } from '../../lib/tauri'
import { resetAlertsEnabled, resetAlertSelection, resetLeadOptions, useNotificationStore, type NotificationConfig, type NotificationFailure } from '../../stores/notificationStore'
import './notifications.css'
import Sources from '../Sources'
import ShortcutsPanel from './ShortcutsPanel'
import { useAgentDetection, quotaGuide, quotaPath } from '../../lib/detectedAgents'
import { installedAgents, searchAgents } from '../../lib/agentDirectory'
import { version as packageVersion } from '../../../package.json'
import { AgentMark } from '../../components/AgentMark'

const appVersion = packageVersion.replace('+', '.')
type Sect = SettingsSection

const NAV: { id: Sect; labelKey: string }[] = [
  { id: 'general',       labelKey: 'settings.general' },
  { id: 'sources',       labelKey: 'nav.sources' },
  { id: 'appearance',    labelKey: 'settings.appearance' },
  { id: 'shortcuts',     labelKey: 'settings.shortcuts' },
  { id: 'agents-config', labelKey: 'agents.localAgents' },
  { id: 'notifications', labelKey: 'settings.notifications' },
  { id: 'about',         labelKey: 'settings.about' },
]

function Toggle({ checked, onChange, ariaLabel }: { checked?: boolean; onChange?: (next: boolean) => void; ariaLabel?: string }) {
  const [localOn, setLocalOn] = useState(false)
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

function Row({ label, desc, children, divider = true }: { label: string; desc?: string; children: React.ReactNode; divider?: boolean }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 0', borderBottom: divider ? '1px solid var(--color-border)' : undefined, gap: 16 }}>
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

function noteText(text: string) {
  return text.split(/\*\*([^*]+)\*\*/g).map((part, i) => i % 2 ? <strong key={i}>{part}</strong> : part)
}

function AppUpdates() {
  const { t, i18n } = useTranslation()
  const automatic = useAppStore(s => s.checkOnStartup)
  const setAutomatic = useAppStore(s => s.setCheckOnStartup)
  const { phase, release, error, check, openRelease } = useAppUpdate()
  const notes = releaseNotes(release?.notes, i18n.language)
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
    {release && notes.length > 0 && (
      <details className="app-update-notes" key={release.version} open>
        <summary>{t('updates.notes', { version: release.version })}</summary>
        {notes.map((block, i) => {
          if (block.type === 'list') return <ul key={i}>
            {block.items.map((item, j) => <li key={j}>{noteText(item)}</li>)}
          </ul>
          if (block.type === 'heading') return <h3 key={i}>{block.text}</h3>
          return <p key={i}>{noteText(block.text)}</p>
        })}
      </details>
    )}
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

type NotificationPermission = Awaited<ReturnType<typeof notificationPermission>>

function NotificationsPanel() {
  const { t } = useTranslation()
  const setConfig = useNotificationStore(state => state.setConfig)
  const emit = useNotificationStore(state => state.emit)
  const [config, setDraft] = useState(() => useNotificationStore.getState().config)
  const [permission, setPermission] = useState<NotificationPermission>()
  const [pending, setPending] = useState<'permission' | 'test'>()
  const [feedback, setFeedback] = useState<'saved' | 'saveFailed' | 'sent' | 'failed'>()
  const [failures, setFailures] = useState<NotificationFailure[]>([])
  const windows = isWindowsPlatform()
  const visible = useAppStore(s => s.islandVisible && (!windows || s.trayVisible))
  const islandLabel = t(windows ? 'settings.trayNotify' : 'settings.islandNotify')

  useEffect(() => {
    if (!config.systemEnabled) return
    let active = true
    const refresh = () => {
      void notificationPermission().then(value => {
        if (active) setPermission(value)
      })
    }
    refresh()
    window.addEventListener('focus', refresh)
    return () => { active = false; window.removeEventListener('focus', refresh) }
  }, [config.systemEnabled])

  function update(patch: Partial<NotificationConfig>) {
    setDraft(prev => ({
      ...prev, ...patch,
      ...(patch.resetFeeds === false && { resetSocial: false }),
      // Clearing a required field and then disabling the event hides that field.
      // Keep the last valid saved time so other changes can still be saved.
      expiryTime: patch.planExpiry === false && !prev.expiryTime
        ? useNotificationStore.getState().config.expiryTime : patch.expiryTime ?? prev.expiryTime,
    }))
    setFeedback(undefined)
  }

  async function authorize() {
    setPending('permission')
    setFeedback(undefined)
    try { setPermission(await notificationPermission(true)) }
    catch { setPermission('unavailable') }
    finally { setPending(undefined) }
  }

  async function test() {
    setPending('test')
    setFeedback(undefined)
    try {
      const failed = await emit({
        type: 'system',
        title: t('settings.testNotificationTitle'),
        body: t('settings.testNotificationBody'),
      }, config)
      setFailures(failed)
      setFeedback(failed.length ? 'failed' : 'sent')
      if (config.systemEnabled) setPermission(await notificationPermission())
    } finally { setPending(undefined) }
  }

  const methods = {
    system: t('settings.systemNotify'), island: islandLabel,
    voice: t('settings.voiceNotify'), storage: t('windowChrome.notifCenter'),
  }
  const labels = {
    popupEnabled: t('settings.popupNotify'), systemEnabled: methods.system,
    islandEnabled: islandLabel, voiceEnabled: methods.voice,
    planExpiry: t('settings.expiryReminder'), quotaWarning: t('settings.quotaWarning'),
    resetFeeds: t('settings.resetFeedOptIn'),
    resetSocial: t('settings.resetSocial'),
    quotaRefresh: t('settings.quotaRefresh'),
    quotaEarlyReset: t('settings.quotaEarlyReset'),
    quotaResetSoon: t('settings.quotaResetSoon'),
  }
  function toggle(key: keyof typeof labels, desc?: string) {
    const withControls = (key === 'planExpiry' || key === 'quotaWarning' || key === 'systemEnabled') && config[key]
    return <Row key={key} label={labels[key]} desc={desc} divider={!withControls && key !== 'quotaResetSoon' && key !== 'quotaWarning'}>
      <Toggle ariaLabel={labels[key]} checked={config[key]} onChange={value => update({ [key]: value })} />
    </Row>
  }
  return <form className="notification-settings" onSubmit={e => {
    e.preventDefault()
    setFeedback(setConfig(config) ? 'saved' : 'saveFailed')
  }}>
    <header>
      <h2>{t('settings.notifications')}</h2>
      <span role={feedback === 'saveFailed' ? 'alert' : 'status'}>
        {feedback === 'saved' && t('settings.saved')}
        {feedback === 'saveFailed' && t('settings.notifySaveFailed')}
      </span>
      <button className="notification-action" type="submit" disabled={!!pending}>{t('settings.saveConfig')}</button>
    </header>
    <div className="notification-columns">
      <section>
        <h3>{t('settings.notificationMethods')}</h3>
        {toggle('popupEnabled', t('settings.popupNotifyDesc'))}
        {toggle('systemEnabled', t('settings.systemNotifyDesc'))}
        {config.systemEnabled && <div className="notification-permission">
          <span role="status">{t('settings.permissionStatus.' + (permission ?? 'checking'))}</span>
          {permission === 'default' &&
            <button className="notification-action" type="button" disabled={!!pending} onClick={authorize}>
              {t('settings.allowNotifications')}
            </button>}
        </div>}
        {toggle('islandEnabled', t(config.islandEnabled && !visible ? 'settings.notifyHidden' :
          windows ? 'settings.trayNotifyDesc' : 'settings.islandNotifyDesc'))}
        {toggle('voiceEnabled', t('settings.voiceNotifyDesc'))}
        <div className="notification-test">
          <button className="notification-action" type="button" onClick={test} disabled={!!pending}>
            {t('settings.sendTestNotification')}
          </button>
          <span role={feedback === 'failed' ? 'alert' : 'status'}>
            {feedback === 'sent' && t('settings.notifyTestSent')}
            {feedback === 'failed' && t('settings.notifyTestFailed', { methods: failures.map(key => methods[key]).join(' · ') })}
          </span>
        </div>
      </section>
      <section>
        <h3>{t('settings.resetGroup')}</h3>
        <Row label={t('settings.resetAlerts')} desc={t('settings.resetAlertsDesc')}>
          <Toggle ariaLabel={t('settings.resetAlerts')} checked={resetAlertsEnabled(config)}
            onChange={value => update(resetAlertSelection(value))} />
        </Row>
        {toggle('quotaRefresh', t('settings.quotaRefreshDesc'))}
        {toggle('quotaEarlyReset', t('settings.quotaEarlyResetDesc'))}
        {toggle('quotaResetSoon', t('settings.quotaResetSoonDesc'))}
        {config.quotaResetSoon && <div className="notification-timing">
          <label>{t('settings.resetLead')}
            <select value={config.resetLeadMinutes} onChange={e => update({ resetLeadMinutes: Number(e.target.value) })}>
              {resetLeadOptions.map(minutes =>
                <option key={minutes} value={minutes}>{t('settings.resetMinutes', { minutes })}</option>)}
            </select>
          </label>
        </div>}
        <p className="notification-coverage">{t('settings.resetCoverage')}</p>
      </section>
      <section>
        <h3>{t('settings.notificationEvents')}</h3>
        {toggle('planExpiry', t('settings.expiryReminderDesc'))}
        {config.planExpiry && <div className="notification-timing">
          <label>{t('settings.expiryDays')}
            <select value={config.expiryDays} onChange={e => update({ expiryDays: Number(e.target.value) })}>
              {Array.from({ length: 30 }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
            </select>
          </label>
          <label>{t('settings.expiryTime')}
            <input type="time" required value={config.expiryTime} onChange={e => update({ expiryTime: e.target.value })} />
          </label>
        </div>}
        {toggle('quotaWarning', t('settings.quotaWarningDesc', { threshold: config.quotaThreshold }))}
        {config.quotaWarning && <label className="notification-threshold">
          <input type="range" min={5} max={50} step={5} aria-label={t('settings.quotaThreshold')}
            value={config.quotaThreshold} onChange={e => update({ quotaThreshold: Number(e.target.value) })} />
          <strong>{config.quotaThreshold}%</strong>
        </label>}
      </section>
    </div>
    <section className="notification-feeds">
      <h3>{t('settings.resetFeeds')}</h3>
      {toggle('resetFeeds', t('settings.resetFeedsDesc'))}
      {config.resetFeeds && toggle('resetSocial', t('settings.resetSocialRules'))}
      <OfficialResets config={config} update={update} />
    </section>
  </form>
}

function AgentConfigPanel() {
  const { t, i18n } = useTranslation()
  const guide = quotaGuide(i18n.language)
  const { installed, status, refresh } = useAgentDetection()
  const [search, setSearch] = useState('')
  const detected = installedAgents(installed)
  const matches = searchAgents(detected, search, key => t(key))
  const [linkFailed, setLinkFailed] = useState(false)
  const issue = new URL('https://github.com/Dreamfutura-Stephen/TokenTier/issues/new')
  issue.searchParams.set('title', '[Agent integration] ')
  issue.searchParams.set('body', [
    '智能体名称与厂商 / Agent and vendor',
    '官网与公开文档 / Website and public documentation',
    '支持的系统与客户端类型 / Platforms and client type (CLI, IDE, desktop)',
    '可提供的用量或额度接口 / Usage or quota API documentation',
    '请勿提交密钥、账号或真实会话数据。Do not include secrets, accounts or private logs.',
  ].join('\n\n'))

  return <div className="settings-agent-config">
    <header className="settings-agent-head">
      <div>
        <h2>{t('agents.localAgents')}</h2>
        <p>{t('settings.agentCardSubtitle')}</p>
      </div>
      <button type="button" className="agent-integration" onClick={() => {
        setLinkFailed(false)
        void openExternalUrl(issue.href).catch(() => setLinkFailed(true))
      }}>{t('settings.agentIntegration')} <span aria-hidden="true">↗</span></button>
    </header>
    {linkFailed && <p role="alert">GitHub · https://github.com/Dreamfutura-Stephen/TokenTier/issues/new</p>}
    {status !== 'unavailable' && <div className="settings-agent-toolbar">
      <label className="settings-agent-search">
        <span className="material-symbols-outlined" aria-hidden="true">search</span>
        <input type="search" value={search} onChange={event => setSearch(event.target.value)}
          placeholder={t('agents.search')} aria-label={t('agents.search')} />
      </label>
      <button type="button" disabled={status === 'loading'} onClick={refresh}>
        <span className="material-symbols-outlined" aria-hidden="true">refresh</span>
        {t(status === 'loading' ? 'common.loading' : 'agents.rescan')}
      </button>
    </div>}
    {status === 'error' && <p role="alert">{t('agents.scanFailed')}</p>}
    {status === 'unavailable' && <p role="status">{t('usage.desktop')}</p>}
    {status === 'ready' && !matches.length && <p role="status">
      {t(detected.length ? 'agents.noMatch' : 'agents.noneInstalled')} {t('settings.agentIntegrationHint')}
    </p>}
    {matches.length > 0 && <section aria-label={t('agents.installed')}>
        <h3>{t('agents.installed')} <span>{matches.length}{matches.length !== detected.length && ' / ' + detected.length}</span></h3>
        <div className="settings-agent-entries">
          {matches.map(agent => {
            const description = 'descKey' in agent ? t(agent.descKey)
              : quotaPath(agent.key, guide) ?? agent.vendor + ' · ' + agent.kind
            return <div className="settings-agent-entry" key={agent.key}>
              <AgentMark id={agent.key} />
              <div>
                <strong>{agent.name}</strong>
                <p title={description}>{description}</p>
              </div>
            </div>
          })}
        </div>
      </section>}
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
            <BackupSettings />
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
