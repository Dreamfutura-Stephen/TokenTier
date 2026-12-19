import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ProviderIcon } from '../../components/icons/ProviderIcons'
import { openExternalUrl } from '../../lib/tauri'
import { useSources, type Preferences } from '../../stores/sourceStore'
import { sourceLabels } from './labels'
import './sources.css'

const empty: Preferences = { local: false, quota: false, magpie: false, cc_switch: false }
const suggested: Preferences = { ...empty, local: true, quota: true }
const options = [
  { id: 'local', icon: 'devices' },
  { id: 'quota', icon: 'speed' },
  { id: 'magpie', icon: 'receipt_long' },
  { id: 'cc_switch', icon: 'database' },
] as const

const consoles = [
  ['openai', 'OpenAI', 'https://platform.openai.com/usage'],
  ['anthropic', 'Anthropic', 'https://platform.claude.com/usage'],
  ['google', 'Gemini', 'https://aistudio.google.com/usage'],
  ['deepseek', 'DeepSeek', 'https://platform.deepseek.com/usage'],
  ['minimax', 'MiniMax', 'https://platform.minimax.io/'],
  ['qwen', 'Qwen', 'https://bailian.console.aliyun.com/'],
] as const

function Icon({ name }: { name: string }) {
  return <span className="material-symbols-outlined" aria-hidden="true">{name}</span>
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
  const [status, setStatus] = useState<'idle' | 'busy' | 'saved' | 'failed'>('idle')
  const busy = status === 'busy'
  const current = !onboarding && data?.onboarded ? {
    local: data.local.enabled,
    quota: data.quota.enabled,
    magpie: data.magpie.enabled,
    cc_switch: data.ccSwitch.enabled,
  } : empty
  const chosen = draft ?? (onboarding ? suggested : current)
  const changed = options.some(({ id }) => current[id] !== chosen[id])
  const legacy = data?.legacyEnabled || !!data?.legacyAgents.length

  async function update(next?: Preferences) {
    setStatus('busy')
    try {
      if (next) await save(next)
      else await reload()
      setDraft(undefined)
      setStatus(next ? 'saved' : 'idle')
    } catch {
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
        onClick={() => void update()}><Icon name="refresh" />{t('common.refresh')}</button>}
    </header>
    {legacy && <p role="alert">
      {!!data?.legacyAgents.length && <strong>{data.legacyAgents.join(' · ')} — </strong>}{labels.legacy}
    </p>}
    {!data && !error && <p role="status">{t('common.loading')}</p>}
    {data && <fieldset disabled={busy} aria-label={t('nav.sources')}>
      {options.map(({ id, icon }) => {
        const name = id === 'magpie' ? 'Magpie' : id === 'cc_switch' ? 'CC Switch' : labels[id]
        const hint = id === 'local' ? labels.localHint : id === 'quota' ? labels.quotaHint : labels[id]
        const external = id === 'magpie' ? data.magpie : id === 'cc_switch' ? data.ccSwitch : null
        return <label key={id}>
          <Icon name={icon} />
          <span>
            <strong>{name}
              {external && <small>{external.detected ? t('agents.installed') : labels.missing}</small>}
            </strong>
            <span id={'source-hint-' + id}>{hint}</span>
          </span>
          <input type="checkbox" checked={chosen[id]} aria-label={name} aria-describedby={'source-hint-' + id}
            onChange={e => {
              setDraft({ ...chosen, [id]: e.target.checked })
              setStatus('idle')
            }} />
        </label>
      })}
    </fieldset>}
    {(error || status === 'failed') && <p role="alert">{labels.failed}</p>}
    <footer>
      <p role="status"><Icon name={status === 'saved' ? 'check_circle' : 'lock'} />
        {status === 'saved' ? labels.saved : labels.privacy}</p>
      {onboarding ? <button type="button" disabled={busy} onClick={() => void update(empty)}>{labels.skip}</button>
        : changed && <button type="button" disabled={busy} onClick={() => {
          setDraft(undefined)
          setStatus('idle')
        }}>{t('common.cancel')}</button>}
      <button type="button" className="authorize" disabled={!data || busy || !changed}
        onClick={() => void update(chosen)}>{onboarding ? labels.grant : t('common.save')}</button>
    </footer>
    {!onboarding && <ProviderGuides />}
  </div>
}
