import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ProviderIcon } from '../../components/icons/ProviderIcons'
import ResetRules from '../../components/ResetRules'
import { initialNotifications, resetAlertsEnabled, resetAlertSelection, useNotificationStore } from '../../stores/notificationStore'
import { isWindowsPlatform, notificationPermission, openExternalUrl } from '../../lib/tauri'
import { relayName } from '../../lib/relayPlatforms'
import { relayKeys, selectGateways, sourcePreferences, useSources, type Preferences } from '../../stores/sourceStore'
import { sourceLabels } from './labels'
import './sources.css'

const empty = sourcePreferences()
const options = [
  { id: 'local', icon: 'devices' },
  { id: 'quota', icon: 'speed' },
] as const
const gateways = ['magpie', 'cc_switch', ...relayKeys] as const
const icons = {
  devices: 'M14 17H3V4h15v4M1 20h12m3-10h6v11h-6z',
  speed: 'M4 19a10 10 0 1 1 16 0H4zm7-6 6-5-4 7a1.5 1.5 0 1 1-2-2z',
  hub: 'M9 3h6v5H9zM3 16h6v5H3zm12 0h6v5h-6zM12 8v4m-6 4v-4h12v4',
  bell: 'M6 10a6 6 0 1 1 12 0v4l2 3H4l2-3zm4 10a3 3 0 0 0 4 0',
  lock: 'M5 10h14v11H5zM8 10V7a4 4 0 1 1 8 0v3m-4 5v2',
  refresh: 'M20 10a8 8 0 1 0-1 7m1-13v6h-6',
  open_in_new: 'M10 5H4v15h15v-6M14 4h6v6m0-6L10 14',
  check_circle: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M8 12l3 3 5-6',
}

const consoles = [
  ['openai', 'OpenAI', 'https://platform.openai.com/usage'],
  ['anthropic', 'Anthropic', 'https://platform.claude.com/usage'],
  ['google', 'Gemini', 'https://aistudio.google.com/usage'],
  ['deepseek', 'DeepSeek', 'https://platform.deepseek.com/usage'],
  ['minimax', 'MiniMax', 'https://platform.minimax.io/'],
  ['qwen', 'Qwen', 'https://bailian.console.aliyun.com/'],
] as const

function Icon({ name }: { name: keyof typeof icons }) {
  return <svg className="source-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={icons[name]} /></svg>
}

function ProviderGuides() {
  const { i18n } = useTranslation()
  const labels = sourceLabels(i18n.language)
  const [failedUrl, setFailedUrl] = useState('')
  return <section className="source-guides">
    <h2>{labels.guide}</h2>
    <p>{labels.guideNote}</p>
    <div className="source-links">
      {consoles.map(([id, name, url]) => {
        const href = id === 'minimax' && i18n.language === 'zh' ? 'https://platform.minimaxi.com/' : url
        return <a key={id} href={href} rel="noopener noreferrer" target="_blank" onClick={event => {
          event.preventDefault()
          setFailedUrl('')
          void openExternalUrl(href).catch(() => setFailedUrl(href))
        }}>
          <strong><ProviderIcon providerId={id} size={18} />{name}<Icon name="open_in_new" /></strong>
          <span>{labels[id]}</span>
        </a>
      })}
    </div>
    {failedUrl && <p role="alert">{labels.openFailed} <code>{failedUrl}</code></p>}
  </section>
}

export default function Sources({ onboarding = false }: { onboarding?: boolean }) {
  const { t, i18n } = useTranslation()
  const labels = sourceLabels(i18n.language)
  const { data, save, reload, error } = useSources()
  const [draft, setDraft] = useState<Preferences>()
  const [status, setStatus] = useState<'idle' | 'busy' | 'saved' | 'failed' | 'notifyFailed'>('idle')
  const [notifications, setNotifications] = useState(() => initialNotifications(useNotificationStore.getState().config))
  const [permission, setPermission] = useState<Awaited<ReturnType<typeof notificationPermission>>>()
  const blocked = permission === 'denied' || permission === 'unavailable'
  useEffect(() => {
    if (!onboarding) return
    let active = true
    void notificationPermission().then(value => { if (active) setPermission(value) })
    return () => { active = false }
  }, [onboarding])
  const busy = status === 'busy'
  const current = sourcePreferences(data)
  const chosen = draft ?? (onboarding ? sourcePreferences(data, true) : current)
  const allSelected = chosen.magpie && chosen.cc_switch && (!chosen.quota || relayKeys.every(id => chosen.relays[id]))
  const changed = options.some(({ id }) => current[id] !== chosen[id])
    || current.magpie !== chosen.magpie || current.cc_switch !== chosen.cc_switch
    || relayKeys.some(id => current.relays[id] !== chosen.relays[id])
  const legacy = data?.legacyEnabled || !!data?.legacyAgents.length

  function edit(next: Preferences) {
    setDraft(next)
    setStatus('idle')
  }

  function notificationHint() {
    if (!notifications.systemEnabled && !blocked) return labels.notifyHint
    if (permission === 'default') return labels.notifyRequest
    return t('settings.permissionStatus.' + (permission ?? 'checking'))
  }

  async function update(action: 'authorize' | 'skip' | 'refresh') {
    setStatus('busy')
    const previous = useNotificationStore.getState().config
    try {
      if (onboarding && action === 'authorize') {
        let result = permission
        if (notifications.systemEnabled && result === 'default') {
          result = await notificationPermission(true)
          setPermission(result)
        }
        const saved = useNotificationStore.getState().setConfig({
          ...notifications, systemEnabled: notifications.systemEnabled && result === 'granted',
        })
        if (!saved) {
          setStatus('notifyFailed')
          return
        }
      }
      // Skipping cannot grant a public subscription even if the draft was checked.
      if (onboarding && action === 'skip') useNotificationStore.getState().setConfig(initialNotifications(previous))
      if (action === 'refresh') await reload()
      else await save(action === 'skip' ? empty : chosen)
      setDraft(undefined)
      setStatus(action === 'refresh' ? 'idle' : 'saved')
    } catch {
      if (onboarding && action !== 'refresh') useNotificationStore.getState().setConfig(previous)
      setStatus('failed')
    }
  }

  return <div className={'sources-page' + (onboarding ? ' onboarding' : '')}>
    <header>
      <div>
        <h1>{onboarding ? labels.start : t('nav.sources')}</h1>
        <p>{onboarding ? labels.intro : labels.manage}</p>
      </div>
      {(!onboarding || error) && <button type="button" disabled={busy || (!onboarding && changed)}
        onClick={() => void update('refresh')}><Icon name="refresh" />{t('common.refresh')}</button>}
    </header>
    {legacy && <p role="alert">
      {!!data?.legacyAgents.length && <strong>{data.legacyAgents.join(' · ')} — </strong>}{labels.legacy}
    </p>}
    {!data && !error && <p role="status">{t('common.loading')}</p>}
    {data && <fieldset disabled={busy} aria-label={t('nav.sources')}>
      {options.map(({ id, icon }) => <label key={id} className="source-option">
        <Icon name={icon} />
        <span>
          <strong>{labels[id]}{onboarding && <small>{labels.required}</small>}</strong>
          <span id={'source-hint-' + id}>{id === 'local' ? labels.localHint : labels.quotaHint}</span>
        </span>
        <input type="checkbox" disabled={onboarding} checked={chosen[id]} aria-label={labels[id]}
          aria-describedby={'source-hint-' + id} onChange={e => {
            const checked = e.target.checked
            edit({ ...chosen, [id]: checked, relays: id === 'quota' && !checked ? empty.relays : chosen.relays })
          }} />
      </label>)}
      <section className="source-gateways" aria-labelledby="gateway-heading">
        <div className="gateway-heading">
          <h2 id="gateway-heading"><Icon name="hub" />{labels.gateways}</h2>
          <button type="button" onClick={() => edit(selectGateways(chosen, !allSelected))}>
            {allSelected ? labels.clearAll : labels.selectAll}
          </button>
        </div>
        <p id="gateway-hint">{labels.gatewayHint}{!chosen.quota && ' ' + labels.gatewayDisabled}</p>
        <div className="gateway-list">
          {gateways.map(id => {
            const logs = id === 'magpie' || id === 'cc_switch'
            const name = id === 'magpie' ? 'Magpie' : id === 'cc_switch' ? 'CC Switch' : relayName(id)
            const source = id === 'magpie' ? data.magpie : id === 'cc_switch' ? data.ccSwitch : data.relays?.[id]
            return <label key={id} title={logs ? labels[id] : undefined}>
              <input type="checkbox" disabled={!logs && !chosen.quota} checked={logs ? chosen[id] : chosen.relays[id]}
                aria-label={name} aria-describedby="gateway-hint" onChange={e => {
                  const checked = e.target.checked
                  edit(logs ? { ...chosen, [id]: checked } : { ...chosen, relays: { ...chosen.relays, [id]: checked } })
                }} />
              <span>{name}</span>
              {source?.detected && <small className="detected">{t('agents.installed')}</small>}
            </label>
          })}
        </div>
      </section>
      {onboarding && <section className="source-notifications" aria-labelledby="notification-heading">
        <h2 id="notification-heading"><Icon name="bell" />{t('settings.notifications')}</h2>
        <div className="notification-choices">
          {([
            ['popupEnabled', t('settings.popupNotify')],
            ['islandEnabled', t(isWindowsPlatform() ? 'settings.trayNotify' : 'settings.islandNotify')],
            ['systemEnabled', t('settings.systemNotify')],
          ] as const).map(([key, name]) => {
            const system = key === 'systemEnabled'
            return <label key={key}>
              <input type="checkbox" disabled={system && blocked} checked={notifications[key] && !(system && blocked)}
                aria-describedby={system ? 'notification-hint' : undefined}
                onChange={e => setNotifications({ ...notifications, [key]: e.target.checked })} />
              {name}
            </label>
          })}
        </div>
        <p id="notification-hint" role="status">{notificationHint()}</p>
      </section>}
      {onboarding && <section className="source-notifications" aria-labelledby="reset-heading">
        <h2 id="reset-heading"><Icon name="refresh" />{t('settings.resetGroup')}</h2>
        <div className="notification-choices">
          <label>
            <input type="checkbox" checked={resetAlertsEnabled(notifications)} aria-describedby="reset-alerts-hint"
              onChange={e => setNotifications({ ...notifications, ...resetAlertSelection(e.target.checked) })} />
            {t('settings.resetAlerts')}
          </label>
          <label>
            <input type="checkbox" checked={notifications.resetFeeds} aria-describedby="reset-feed-hint"
              onChange={e => setNotifications({ ...notifications, resetFeeds: e.target.checked, resetSocial: false })} />
            {t('settings.resetFeedOptIn')}
          </label>
          {notifications.resetFeeds && <label>
            <input type="checkbox" checked={notifications.resetPriorityOnly}
              onChange={e => setNotifications({ ...notifications, resetPriorityOnly: e.target.checked })} />
            {t('settings.resetFeedOnly')}
          </label>}
          {notifications.resetFeeds && <label>
            <input type="checkbox" checked={notifications.resetSocial} aria-describedby="reset-social-hint"
              onChange={e => setNotifications({ ...notifications, resetSocial: e.target.checked })} />
            {t('settings.resetSocial')}
          </label>}
        </div>
        <p id="reset-alerts-hint">{t('settings.resetAlertsDesc')}</p>
        <p id="reset-feed-hint">{t('settings.resetFeedsDesc')}</p>
        {notifications.resetFeeds && <p id="reset-social-hint">{t('settings.resetSocialRules')}</p>}
        {notifications.resetFeeds && !resetAlertsEnabled(notifications) && <p role="status">{t('settings.resetFeedReadOnly')}</p>}
        <ResetRules />
      </section>}
    </fieldset>}
    {(error || status === 'failed') && <p role="alert">{labels.failed}</p>}
    {status === 'notifyFailed' && <p role="alert">{t('settings.notifySaveFailed')}</p>}
    <footer>
      <p role="status"><Icon name={status === 'saved' ? 'check_circle' : 'lock'} />
        {status === 'saved' ? labels.saved : labels.privacy}</p>
      {onboarding ? <button type="button" disabled={busy} onClick={() => void update('skip')}>{labels.skip}</button>
        : changed && <button type="button" disabled={busy} onClick={() => {
          setDraft(undefined)
          setStatus('idle')
        }}>{t('common.cancel')}</button>}
      <button type="button" className="authorize" disabled={!data || busy || !changed || (onboarding && notifications.systemEnabled && !permission)}
        onClick={() => void update('authorize')}>{onboarding ? labels.grant : t('common.save')}</button>
    </footer>
    {!onboarding && <ProviderGuides />}
  </div>
}
