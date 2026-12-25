import { useState, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { quotaGuide, quotaPath, useAgentDetection } from '../../lib/detectedAgents'
import { installedAgents, searchAgents, type DirectoryAgent } from '../../lib/agentDirectory'
import { AgentMark } from '../../components/AgentMark'
import { useAppStore } from '../../stores/appStore'
import { useUsageLogs } from '../../lib/usage'
import { useSources } from '../../stores/sourceStore'
import { agentOf, dayOf } from '../Stats/insights'
import { SubscriptionQuota } from './AgentSources'
import { agentSubscription } from './agentSubscription'
import { agentActivity, familyId } from './agentActivity'
import { sourceLabels } from '../Sources/labels'
import { useBillingStore } from '../../stores/billingStore'
import { ConnectionMap } from './ConnectionMap'
import { agentRoutes, matches, relayRoutes, usageBreakdown, usageRoutes, type Selection } from './routes'
import './agents.css'

function Icon({ name }: { name: string }) {
  return <span className="material-symbols-outlined" aria-hidden="true">{name}</span>
}

function AgentBoard({ agents, usage }: { agents: DirectoryAgent[]; usage: ReturnType<typeof useUsageLogs> }) {
  const { t, i18n } = useTranslation()
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState<'all' | 'active' | 'none'>('all')
  const [selected, select] = useState<Selection>()
  const config = useBillingStore(s => s.config)
  const { logs, localChannels, observedAt } = usage
  const lang = i18n.language
  const routes = useMemo(() => {
    const live = usage.quotaFailed ? [] : agentRoutes(agents, { localChannels, observedAt }, lang.startsWith('zh'))
    const seen = new Set(live.map(route => route.agent))
    return [
      ...live,
      ...usageRoutes(logs, observedAt).filter(route => !seen.has(route.agent)),
      ...relayRoutes(config, lang.startsWith('zh')),
    ]
  }, [agents, localChannels, observedAt, lang, usage.quotaFailed, config, logs])
  const history = useMemo(() => usageBreakdown(logs, config, lang.startsWith('zh')), [logs, config, lang])
  const rows = useMemo(() => {
    const now = new Date()
    const byAgent = new Map<string, typeof logs>()
    for (const log of logs) {
      const key = log.agentType === 'gemini' ? 'gemini_cli' : log.agentType
      if (!key) continue
      const group = byAgent.get(key)
      if (group) group.push(log)
      else byAgent.set(key, [log])
    }
    return agents.map(agent => ({
      agent,
      shared: ['claudecode_desktop', 'codex_desktop'].includes(agent.key),
      ...agentActivity(agent.key, byAgent.get(familyId(agent.key)) ?? [], now),
    }))
      .sort((a, b) => (b.latest?.timestampSecs ?? 0) - (a.latest?.timestampSecs ?? 0))
  }, [agents, logs])
  const chosen = selected && routes.some(r => matches(r, selected)) ? selected : undefined
  const linked = chosen ? routes.filter(r => matches(r, chosen)) : routes
  const found = searchAgents(agents, search, key => t(key))
  const all = rows.filter(({ agent }) => found.includes(agent) && (!chosen || linked.some(r => r.agent === agent.key)))
  const groups = { all, active: all.filter(r => r.calls && !r.shared), none: all.filter(r => !r.latest) }
  const format = new Intl.NumberFormat(lang)
  const date = new Intl.DateTimeFormat(lang, { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })
  return <>
    <ConnectionMap routes={routes} agents={agents} selected={chosen} select={node => {
      select(node)
      setSearch('')
      setFilter('all')
    }}/>
    {usage.warnings.includes('read_error') && <p role="alert">{t('usage.read_error')}</p>}
    {usage.quotaFailed && <p role="alert">{t('agents.quotaReadFailed')}</p>}
    <div className="agent-tools">
      {(['all', 'active', 'none'] as const).map(key => <button key={key} aria-pressed={filter === key}
        onClick={() => setFilter(key)}>{t('connections.' + key)} <span>{groups[key].length}</span></button>)}
      <label className="agent-search">
        <Icon name="search" />
        <input type="search" placeholder={t('agents.search')} aria-label={t('agents.search')}
          value={search} onChange={event => setSearch(event.target.value)} />
      </label>
    </div>
    <div className="agent-board">
      <div className="agent-row board-labels">
        <span>{t('connections.agent')}</span><span>{t('connections.plan')}</span>
        <span>{t('connections.via')}</span><span>{t('workbench.statTodayToken')}</span>
        <span>{t('workbench.statTodayRequests')}</span><span>{t('connections.recent')}</span>
      </div>
      {groups[filter].map(({ agent, latest, tokens, calls, shared, sources }) => {
        const path = linked.find(r => r.agent === agent.key)
        const records = shared ? undefined : history.get(familyId(agent.key))
        return <details key={agent.key}>
          <summary className="agent-row">
            <span><AgentMark id={agent.key}/><span>{agent.name}{records?.length && <small>{t('connections.history')} · {records.length}</small>}{latest && shared && <small>{t('connections.shared')}</small>}</span></span>
            <span className="agent-paths">
              <span>{path?.plan || '—'}</span>
              <span>{path?.via === 'direct' ? t('connections.direct') : path?.via || '—'}</span>
            </span>
            <span>{tokens == null ? '—' : format.format(tokens)}</span>
            <span>{latest ? format.format(calls) : '—'}</span>
            <span>{latest ? date.format(latest.timestampSecs * 1000) : t('connections.none')}</span>
            <Icon name="chevron_right" />
          </summary>
          {records?.length && <div className="agent-history">
            <table>
              <caption>{t('connections.history')} · {t('connections.range')}</caption>
              <thead><tr><th>{t('connections.plan')}</th><th>{t('connections.via')}</th>
                <th>{t('connections.calls')}</th><th>Token</th></tr></thead>
              <tbody>{records.map((row, index) => <tr key={index}>
                <td>{row.plan || t('connections.unassigned')}</td><td>{row.via || '—'}</td>
                <td>{format.format(row.calls)}</td><td>{row.tokens == null ? '—' : format.format(row.tokens)}</td>
              </tr>)}</tbody>
            </table>
          </div>}
          <AgentDetail engine={agent} usage={usage} activity={{ latest, tokens, calls, sources }} />
        </details>
      })}
      {!groups[filter].length && <p role="status">{t('agents.noMatch')}</p>}
    </div>
  </>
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
      <h1>{t('nav.agents')}</h1>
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
  const [revision, setRevision] = useState(0)
  const [refreshing, setRefreshing] = useState(false)
  const usage = useUsageLogs(revision, quotaEnabled)
  const setPage = useAppStore(s => s.setPage)
  const setSettingsSection = useAppStore(s => s.setSettingsSection)
  const visible = useMemo(() => installedAgents(installed), [installed])
  const emptyText = {
    loading: 'common.loading',
    unavailable: 'usage.desktop',
    error: 'agents.scanFailed',
    ready: 'agents.noneInstalled',
  }[status]

  return <div className="agents-page">
    <header className="agent-header">
      <h1>{t('nav.agents')}</h1>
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
        }}><Icon name="devices" />{t('agents.localAgents')}</button>
      </div>
    </header>
    {visible.length ? <AgentBoard agents={visible} usage={usage} /> : <div className="agent-empty" role={status === 'error' ? 'alert' : 'status'}>
      <p>{t(emptyText)}</p>
    </div>}
  </div>
}

function AgentDetail({ engine, usage, activity }: { activity: ReturnType<typeof agentActivity>; engine: DirectoryAgent; usage: ReturnType<typeof useUsageLogs> }) {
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
