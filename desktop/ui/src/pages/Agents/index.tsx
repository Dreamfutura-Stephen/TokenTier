import { useState, useRef, useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { quotaGuide, quotaPath, useAgentDetection } from '../../lib/detectedAgents'
import { directory, installedAgents, loadHiddenAgents, searchAgents, type DirectoryAgent } from '../../lib/agentDirectory'
import { AgentMark } from '../../components/AgentMark'
import { useAppStore } from '../../stores/appStore'
import { useUsageLogs } from '../../lib/usage'
import { useSources } from '../../stores/sourceStore'
import { agentOf, dayOf } from '../Stats/insights'
import { SubscriptionQuota } from './AgentSources'
import { agentSubscription } from './agentSubscription'
import { agentActivity, familyId } from './agentActivity'
import { sourceLabels } from '../Sources/labels'
import './agents.css'

function Icon({ name }: { name: string }) {
  return <span className="material-symbols-outlined" aria-hidden="true">{name}</span>
}

function AgentDirectory({ agents, current, select }: {
  agents: DirectoryAgent[]
  current: string
  select: (key: string) => void
}) {
  const { t } = useTranslation()
  const [search, setSearch] = useState('')
  const matches = searchAgents(agents, search, key => t(key))
  const first = matches[0]
  const selected = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!search) selected.current?.scrollIntoView({ block: 'nearest' })
  }, [current, search])
  return <aside className="agent-directory" aria-label={t('agents.selectAgent')}>
    <label className="agent-search">
      <Icon name="search" />
      <input type="search" placeholder={t('agents.search')} aria-label={t('agents.search')}
        value={search} onChange={event => setSearch(event.target.value)}
        onKeyDown={event => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing && first) {
            select(first.key)
          }
        }} />
    </label>
    <div className="agent-list">
      {first && <div>
        <h2>{t('agents.installed')} <span>{matches.length}</span></h2>
        {matches.map(item => <button key={item.key} type="button" className="agent-choice"
          ref={item.key === current ? selected : null} aria-pressed={item.key === current} onClick={() => select(item.key)}>
          <AgentMark id={item.key} />
          <span>{item.name}</span>
          {item.key === current && <Icon name="chevron_right" />}
        </button>)}
      </div>}
      {!matches.length && <p role="status">{t('agents.noMatch')}</p>}
    </div>
  </aside>
}

function SourceLink() {
  const { t } = useTranslation()
  const setPage = useAppStore(s => s.setPage)
  return <button type="button" className="agent-button" onClick={() => setPage('sources')}>
    <Icon name="database" />{t('nav.sources')}
  </button>
}

export default function Agents() {
  const { t, i18n } = useTranslation()
  const { data, error } = useSources()
  if (!data?.onboarded || !data.local.enabled) {
    const labels = sourceLabels(i18n.language)
    return <div className="agents-page">
      <h1>{t('agents.title')}</h1>
      <div className="agent-empty">
        <p role="status">{error ? labels.failed : !data ? t('common.loading') : labels.disabled}</p>
        <SourceLink />
      </div>
    </div>
  }
  return <LocalAgents quotaEnabled={data.quota.enabled} />
}

function LocalAgents({ quotaEnabled }: { quotaEnabled: boolean }) {
  const { t } = useTranslation()
  const { installed, status, refresh } = useAgentDetection()
  const [hidden] = useState(loadHiddenAgents)
  const [selected, setSelected] = useState('')
  const [revision, setRevision] = useState(0)
  const [refreshing, setRefreshing] = useState(false)
  const usage = useUsageLogs(revision, quotaEnabled)
  const setPage = useAppStore(s => s.setPage)
  const setSettingsSection = useAppStore(s => s.setSettingsSection)
  const visible = installedAgents(installed, hidden)
  const engine = visible.find(agent => agent.key === selected) ?? visible[0]
  const emptyText = {
    loading: 'common.loading',
    unavailable: 'usage.desktop',
    error: 'agents.scanFailed',
    ready: directory.some(agent => installed[agent.key]) ? 'agents.allHidden' : 'agents.noneInstalled',
  }[status]

  return <div className="agents-page">
    <header className="agent-header">
      <h1>{t('agents.title')}</h1>
      <div className="agent-actions">
        {status !== 'unavailable' && <button type="button" className="agent-button subtle"
          disabled={status === 'loading' || refreshing} onClick={() => {
            refresh()
            setRevision(v => v + 1)
            if (!quotaEnabled) return
            setRefreshing(true)
            void usage.refreshQuota().catch(() => undefined).finally(() => setRefreshing(false))
          }}>
          <Icon name="refresh" />{t(refreshing || status === 'loading' ? 'common.loading' : 'agents.rescan')}
        </button>}
        <SourceLink />
        <button className="agent-button" type="button" onClick={() => {
          setSettingsSection('agents-config')
          setPage('settings')
        }}><Icon name="tune" />{t('agents.manage')}</button>
      </div>
    </header>
    {engine ? <div className="agent-layout">
      <AgentDirectory current={engine.key} agents={visible} select={setSelected} />
      <AgentDetail engine={engine} usage={usage} />
    </div> : <div className="agent-empty" role={status === 'error' ? 'alert' : 'status'}>
      <p>{t(emptyText)}</p>
    </div>}
  </div>
}

function AgentDetail({ engine, usage }: { engine: DirectoryAgent; usage: ReturnType<typeof useUsageLogs> }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language
  const labels = sourceLabels(locale)
  const guide = quotaGuide(locale)
  const path = quotaPath(engine.key, guide)
  const openLogs = useAppStore(s => s.openLogs)
  const subscription = agentSubscription(engine.key, usage.localChannels, usage.observedAt)
  const family = familyId(engine.key)
  const channel = usage.localChannels?.channels.find(item => item.agentType === family)
  const apiAccount = family === 'codex' && usage.localChannels?.codexMode === 'api'
  const mode = apiAccount ? 'api' : channel?.planType
  const activity = useMemo(() => agentActivity(engine.key, usage.logs, new Date()), [engine.key, usage.logs])
  const { latest, tokens, calls, sources } = activity
  const sourceNames = sources.map(id => id === 'cc_switch' ? 'CC Switch' : id === 'magpie' ? 'Magpie' : t('usage.local'))

  return <section className="agent-detail" aria-label={engine.name}>
    <header className="agent-identity">
      <AgentMark large id={engine.key} />
      <div className="agent-title">
        <h2>{engine.name}<span className="detected">{t('agents.installed')}</span></h2>
        <p>{'descKey' in engine ? t(engine.descKey) : engine.vendor + ' · ' + engine.kind}</p>
      </div>
      {latest && <button type="button" className="agent-button subtle" onClick={() => {
        const day = dayOf(latest)
        openLogs({ start: day, end: day, agent: agentOf(latest) })
      }}>{t('fees.details')}<Icon name="arrow_forward" /></button>}
    </header>
    {subscription && <SubscriptionQuota subscription={subscription} />}
    {!subscription && latest && ['codex_desktop', 'claudecode_desktop'].includes(engine.key)
      && <p>{t('agents.sharedQuotaSource', { source: agentOf(latest) })}</p>}
    {usage.warnings.includes('read_error') && <p role="alert">{t('usage.read_error')}</p>}
    {usage.quotaFailed && <p role="alert">{t('agents.quotaReadFailed')}</p>}
    <dl className="agent-info">
      {!subscription && mode && mode !== 'unknown' && <div>
        <dt><Icon name="payments" />{t('fees.mode')}</dt>
        <dd>{apiAccount && channel?.planType !== 'api' ? 'OpenAI API' : [channel?.provider, channel?.planLabel || t('fees.' + mode)].filter(Boolean).join(' · ')}</dd>
      </div>}
      {path && !subscription?.windows.length && <div>
        <dt><Icon name="speed" />{guide.view}</dt><dd>{engine.name} → {path}</dd>
      </div>}
      {latest ? <>
        <div><dt><Icon name="data_usage" />{t('workbench.statTodayToken')}</dt>
          <dd>{tokens?.toLocaleString(locale) ?? '—'}</dd></div>
        <div><dt><Icon name="bar_chart" />{t('workbench.statTodayRequests')}</dt>
          <dd>{calls.toLocaleString(locale)}</dd></div>
        {!!sourceNames.length && <div><dt><Icon name="database" />{t('usage.source')}</dt>
          <dd>{sourceNames.join(' · ')}</dd></div>}
        <div><dt><Icon name="schedule" />{labels.recent}</dt>
          <dd>{new Date(latest.timestampSecs * 1000).toLocaleString(locale)}<code>{latest.model}</code></dd></div>
      </> : <div><dt><Icon name="data_usage" />{t('usage.local')}</dt>
        <dd role="status">{usage.scanning ? t('usage.scanning') : labels.unavailable}</dd></div>}
    </dl>
  </section>
}
