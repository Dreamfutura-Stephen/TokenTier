import React, { useState, useRef, useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { quotaGuide, quotaPath, useAgentDetection } from '../../lib/detectedAgents'
import { directory, installedAgents, loadHiddenAgents, searchAgents, type DirectoryAgent } from '../../lib/agentDirectory'
import { AgentMark } from '../../components/AgentMark'
import { useAppStore } from '../../stores/appStore'
import { useUsageLogs, type RequestLog } from '../../lib/usage'
import { channelQuota } from '../../lib/quota'
import { mergeStrategyWithChannels, updateRoute } from './agentRoutes'
import { channelsForAgent } from './agentProviders'
import { ProviderChecklist, SubscriptionQuota } from './AgentSources'
import { useAgentQuota } from './useAgentQuota'
import GatewaySwitch from './GatewaySwitch'
import GatewaySetup from './GatewaySetup'
import { isManualGateway } from '../../lib/gatewaySetup'
import { isTauri } from '../../lib/tauri'
import './agents.css'
import { useAgentStrategyStore, type AgentStrategy, type AgentStrategyEntry, type AgentToolAdapter } from '../../stores/agentStrategyStore'
import { findModel } from '../../lib/pricing/quote'
import { usePricingStore } from '../../stores/pricingStore'
import { useGatewayStore, type Channel } from '../../stores/gatewayStore'

const STRATEGIES = [
  {
    key: 'sequential',
    labelKey: 'agents.stratSequential',
    descKey: 'agents.stratSequentialDesc',
    bestForKey: 'agents.stratSequentialBestFor',
    noteKey: 'agents.stratSequentialNote',
    icon: 'format_list_numbered',
  },
  {
    key: 'fallback',
    labelKey: 'agents.stratFallback',
    descKey: 'agents.stratFallbackDesc',
    bestForKey: 'agents.stratFallbackBestFor',
    noteKey: 'agents.stratFallbackNote',
    icon: 'alt_route',
  },
  {
    key: 'parallel',
    labelKey: 'agents.stratParallel',
    descKey: 'agents.stratParallelDesc',
    bestForKey: 'agents.stratParallelBestFor',
    noteKey: 'agents.stratParallelNote',
    icon: 'hub',
  },
] as const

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

function ConnectionInfo({ adapter, subscription }: { adapter: AgentToolAdapter; subscription?: boolean }) {
  const { t } = useTranslation()
  const connection = { proxy: 'proxy', direct: 'direct', 'direct-or-proxy': 'hybrid' }[adapter.connectionMode]
  return <dl className="agent-info">
    <div><dt><Icon name="description" />{t('agents.configFile')}</dt><dd><code>{adapter.configPath}</code></dd></div>
    <div><dt><Icon name="cable" />{t('agents.connection')}</dt>
      <dd>{subscription && <span>{t('agents.localSubscription')} ·</span>}
        {connection ? t('agents.' + connection) : adapter.connectionMode}</dd></div>
    <div><dt><Icon name="data_object" />{t('agents.protocols')}</dt>
      <dd>{adapter.protocols.map(protocol => <code key={protocol}>{protocol}</code>)}</dd></div>
    {adapter.defaultToolModel && <div><dt><Icon name="deployed_code" />{t('agents.defaultModel')}</dt>
      <dd><code>{adapter.defaultToolModel}</code></dd></div>}
  </dl>
}

type Modal = 'strategy' | 'restore' | null
type Feedback = 'added' | 'saved' | 'restored' | 'noBackup' | 'failed'

export default function Agents() {
  const { t } = useTranslation()
  const { installed, status, refresh } = useAgentDetection()
  const [hidden] = useState(loadHiddenAgents)
  const [pending, setPending] = useState(false)
  const setPage = useAppStore(s => s.setPage)
  const setSettingsSection = useAppStore(s => s.setSettingsSection)
  const selected = useAgentStrategyStore(s => s.selectedAgent)
  const setSelected = useAgentStrategyStore(s => s.selectAgent)
  const visible = installedAgents(installed, hidden)
  const engine = visible.find(agent => agent.key === selected) ?? visible[0]
  const quota = useAgentQuota(engine?.key)
  const hasConfigurable = visible.some(agent => 'descKey' in agent || isManualGateway(agent.key))
  useEffect(() => {
    if (!hasConfigurable) return
    const { loadAdapters, loadStrategies } = useAgentStrategyStore.getState()
    void loadAdapters()
    void loadStrategies()
    void useGatewayStore.getState().loadChannels()
  }, [hasConfigurable])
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
        {isTauri && <GatewaySwitch />}
        {status !== 'unavailable' && <button type="button" className="agent-button subtle"
          disabled={pending || status === 'loading' || quota.refreshing} onClick={() => {
            refresh()
            void quota.refreshQuota()
            if (hasConfigurable) void useGatewayStore.getState().loadChannels()
          }}>
          <Icon name="refresh" />{t(quota.refreshing || status === 'loading' ? 'common.loading' : 'agents.rescan')}
        </button>}
        <button className="agent-button" type="button" disabled={pending} onClick={() => {
          setSettingsSection('agents-config')
          setPage('settings')
        }}><Icon name="tune" />{t('agents.manage')}</button>
      </div>
    </header>
    {engine ? <div className="agent-layout">
      <AgentDirectory current={engine.key} agents={visible} select={key => {
        if (!pending) setSelected(key)
      }} />
      <AgentDetail key={engine.key} engine={engine} local={quota} pending={pending} setPending={setPending} />
    </div> : <div className="agent-empty" role={status === 'error' ? 'alert' : 'status'}>
      <p>{t(emptyText)}</p>
    </div>}
  </div>
}

function AgentDetail({ engine, local, pending, setPending }: {
  local: ReturnType<typeof useAgentQuota>
  engine: DirectoryAgent
  pending: boolean
  setPending: (pending: boolean) => void
}) {
  const { t, i18n } = useTranslation()
  const guide = quotaGuide(i18n.language)
  const [modal, setModal] = useState<Modal>(null)
  const [feedback, setFeedback] = useState<Feedback>()
  const setPage = useAppStore(s => s.setPage)
  const channels = useGatewayStore(s => s.channels)
  const loading = useGatewayStore(s => s.isLoading)
  const { adapters, strategies, saveStrategy, restoreLatestBackup, isLoading } = useAgentStrategyStore()
  const manual = isManualGateway(engine.key) ? engine.key : undefined
  const readOnly = !manual && !('descKey' in engine)

  useEffect(() => {
    if (!feedback || feedback === 'failed') return
    const timeout = window.setTimeout(() => setFeedback(undefined), 3500)
    return () => window.clearTimeout(timeout)
  }, [feedback])

  const name = engine.name
  const quota = quotaPath(engine.key, guide)
  const adapter = adapters.find(item => item.agentType === engine.key)
  const { available, linked } = useMemo(() => channelsForAgent(channels, engine.key, adapter), [channels, engine.key, adapter])
  const strategy = useMemo(() => mergeStrategyWithChannels(
    strategies.find(item => item.agentType === engine.key), linked, engine.key, adapter,
  ), [strategies, linked, engine.key, adapter])
  const hasRoutes = strategy.entries.length > 0
  const subscription = local.subscription && <SubscriptionQuota subscription={local.subscription} />
  const mode = STRATEGIES.find(item => item.key === strategy.mode) ?? STRATEGIES[0]

  const changeModal = (next: Modal) => {
    setFeedback(undefined)
    setModal(next)
  }
  async function commit(next?: AgentStrategy) {
    if (pending || readOnly) return
    setPending(true)
    setFeedback(undefined)
    const outcome = next
      ? (await saveStrategy(next) ? 'saved' : 'failed')
      : await restoreLatestBackup(engine.key)
    setPending(false)
    setFeedback(outcome)
    if (outcome !== 'failed') setModal(null)
  }
  const message = feedback && <span className="agent-feedback" role={feedback === 'failed' ? 'alert' : 'status'}>
    {t(feedback === 'saved' ? 'settings.saved' : 'agents.' + feedback)}
  </span>

  return <>
    <section className="agent-detail" aria-label={name} aria-busy={pending || isLoading || loading}>
      <header className="agent-identity">
        <AgentMark large id={engine.key} />
        <div className="agent-title">
          <h2>{name}
            <span className="detected">{t('agents.installed')}</span>
          </h2>
          <p>{'descKey' in engine ? t(engine.descKey) : manual ? t('gatewaySetup.manual') : guide.heading}</p>
        </div>
        {!modal && message}
        {!readOnly && <button className="agent-button subtle" disabled={pending || isLoading} onClick={() => changeModal('restore')}>
          <Icon name="history" />{t('agents.restoreBackup')}
        </button>}
      </header>
      {readOnly ? <>
        <dl className="agent-info">
          <div><dt><Icon name="category" />{t('agents.toolType')}</dt>
            <dd>{engine.vendor} · {engine.kind}</dd></div>
          {quota && <div><dt><Icon name="speed" />{guide.view}</dt>
            <dd>{name} → {quota}</dd></div>}
          {!subscription && <div><dt><Icon name="info" />{t('agents.support')}</dt>
            <dd>{t(engine.key === 'dsh' ? 'usage.local' : quota ? 'agents.quotaHint' : 'agents.detectOnly')}</dd></div>}
        </dl>
        {subscription}
      </> : <>
        {manual ? <>
          {quota && <p className="agent-quota-path">{guide.view} · {name} → {quota}</p>}
          {subscription}
          {isLoading || loading ? <p role="status">{t('common.loading')}</p>
            : <GatewaySetup agent={manual} entries={strategy.entries} />}
        </> : adapter && <ConnectionInfo adapter={adapter} subscription={local.subscription?.planKnown} />}
        <header className="agent-routes-header">
          <h3>{t('agents.routes')}</h3>
          {hasRoutes && <span>{t(mode.labelKey)}</span>}
          <div className="agent-actions">
            {hasRoutes && <button className="agent-button" onClick={() => changeModal('strategy')} disabled={pending || isLoading || loading}>
              <Icon name="low_priority" />{t('agents.editStrategy')}
            </button>}
            <button className="agent-button" disabled={pending} onClick={() => setPage('gateway')}>
              <Icon name="add" />{t('agents.configureProvider')}
            </button>
          </div>
        </header>
        <div className="agent-sources">
          {!manual && subscription}
          {local.failed && <p role="alert">{t('agents.quotaReadFailed')}</p>}
          {loading || isLoading ? <p role="status">{t('common.loading')}</p> : <>
            {available.length > 0 && <ProviderChecklist agentType={engine.key} available={available}
              pending={pending} setPending={setPending} onAdded={() => setFeedback('added')} />}
            {hasRoutes && <Routes strategy={strategy} channels={linked} pending={pending}
              onChange={(entry, patch) => void commit({ ...strategy, entries: updateRoute(strategy.entries, entry, patch) })} />}
            {!manual && !hasRoutes && !available.length && !subscription && !local.failed &&
              <p className="agent-source-note" role="status">{t(local.loading ? 'common.loading' : 'agents.linkHint', { name })}</p>}
          </>}
        </div>
      </>}
    </section>
    {modal && <ConfigurationDialog kind={modal} name={name} strategy={strategy} adapter={adapter}
      pending={pending} message={message} onCommit={commit} onClose={() => changeModal(null)} />}
  </>
}

type RoutePatch = (entry: AgentStrategyEntry, patch: Partial<AgentStrategyEntry>) => void

function RouteControls({ entry, count, disabled, change }: {
  entry: AgentStrategyEntry; count: number; disabled: boolean; change: RoutePatch
}) {
  const { t } = useTranslation()
  const label = entry.channelName + ' · ' + entry.model
  return <div className="agent-controls">
    <select aria-label={label + ' · ' + t('agents.editPriority')} disabled={disabled}
      value={entry.priority} onChange={event => change(entry, { priority: Number(event.target.value) })}>
      {Array.from({ length: count }, (_, i) => <option key={i} value={i + 1}>
        {t('agents.priorityOption', { value: String(i + 1).padStart(2, '0') })}
      </option>)}
    </select>
    <button type="button" role="switch" aria-checked={entry.enabled} aria-label={label}
      title={entry.enabled ? t('agents.enabled') : t('agents.statusDisabled')} disabled={disabled}
      onClick={() => change(entry, { enabled: !entry.enabled })}><span /></button>
  </div>
}

function routeMetrics(logs: RequestLog[], strategy: AgentStrategy, now: number) {
  const stats = new Map<string, { calls: number; successes: number; latency: number }>()
  const targets = new Map<string, number | null>()
  for (const entry of strategy.entries) {
    const id = (entry.upstreamModel || entry.model).toLowerCase()
    targets.set(id, targets.has(id) ? null : entry.channelId)
  }
  for (const log of logs) {
    if (log.agentType !== strategy.agentType || log.timestampSecs < now - 86400 || log.timestampSecs > now) continue
    const model = log.model.toLowerCase()
    const channel = log.channelId ?? targets.get(model)
    if (channel == null) continue
    const key = channel + ':' + model
    const data = stats.get(key) ?? { calls: 0, successes: 0, latency: 0 }
    data.calls++
    if (/^2\d\d$/.test(log.status)) data.successes++
    data.latency += log.latencyMs
    stats.set(key, data)
  }
  return stats
}

function Routes({ strategy, channels, pending, onChange }: {
  strategy: AgentStrategy; channels: Channel[]; pending: boolean; onChange: RoutePatch
}) {
  const { t } = useTranslation()
  const catalog = usePricingStore(s => s.catalog)
  const { logs } = useUsageLogs(true)
  const now = new Date().getTime() / 1000
  const stats = routeMetrics(logs, strategy, now)
  return <div className="agent-routes">
    {strategy.entries.map(entry => {
      const channel = channels.find(ch => ch.id === entry.channelId)
      if (!channel) return null
      const model = entry.upstreamModel || entry.model
      const data = stats.get(channel.id + ':' + model.toLowerCase())
      const rate = findModel(model, catalog)?.model
      const upper = rate?.long ?? rate?.peak ?? rate?.tiers?.at(-1)
      const price = rate ? '$' + rate.input + (upper ? '–' + upper.input : '') + ' / 1M' : undefined
      const { remaining, limit, unit } = channelQuota(channel, now)
      const suffix = unit && {
        credits: t('channelCard.creditUnit'), requests: t('channelCard.requestUnit'),
        percent: '%', balance: channel.currency ?? t('channelCard.balanceUnit'), tokens: 'Token',
      }[unit]
      return <div className="agent-route" key={entry.channelId + ':' + entry.model}>
        <details>
          <summary>
            <Icon name="chevron_right" />
            <span className="agent-route-title">
              <strong>{channel.name}</strong>
              <code>{model}</code>
            </span>
          </summary>
          <dl>
            <div><dt>{t(rate ? 'usage.uncached' : 'agents.metricPrice')}</dt><dd>{price ?? '—'}</dd></div>
            <div><dt>{t('agents.metricQuota')}</dt><dd>{remaining == null ? '—' : <>
              {remaining.toLocaleString()}{unit !== 'percent' && limit != null && limit > 0 && ' / ' + limit.toLocaleString()} {suffix}
            </>}</dd></div>
            <div><dt>{t('agents.callsDay')}</dt><dd>{data?.calls.toLocaleString() ?? '—'}</dd></div>
            <div><dt>{t('agents.metricSuccessRate')}</dt><dd>{data ? (data.successes / data.calls * 100).toFixed(1) + '%' : '—'}</dd></div>
            <div><dt>{t('workbench.latency')}</dt><dd>{data ? Math.round(data.latency / data.calls) + ' ms' : '—'}</dd></div>
          </dl>
        </details>
        <RouteControls entry={entry} change={onChange} count={strategy.entries.length} disabled={pending} />
      </div>
    })}
  </div>
}

function ConfigurationDialog({ kind, name, strategy, adapter, pending, message, onCommit, onClose }: {
  kind: NonNullable<Modal>; name: string; strategy: AgentStrategy; adapter?: AgentToolAdapter
  pending: boolean; message: React.ReactNode
  onCommit: (draft?: AgentStrategy) => Promise<void>; onClose: () => void
}) {
  const { t } = useTranslation()
  const dialog = useRef<HTMLDialogElement>(null)
  const [draft, setDraft] = useState(strategy)
  const restore = kind === 'restore'
  const mode = STRATEGIES.find(item => item.key === draft.mode) ?? STRATEGIES[0]
  const edit: RoutePatch = (entry, patch) => setDraft(prev => ({
    ...prev, entries: updateRoute(prev.entries, entry, patch),
  }))
  useEffect(() => {
    const node = dialog.current!
    node.showModal()
    return () => node.close()
  }, [])

  return <dialog ref={dialog} className={'agent-dialog ' + kind} aria-labelledby="agent-dialog-title"
    onCancel={event => { event.preventDefault(); if (!pending) onClose() }}>
    <header>
      <h2 id="agent-dialog-title">{t(restore ? 'agents.restoreBackup' : 'agents.channelStrategy')} · {name}</h2>
      <button type="button" className="agent-button subtle" aria-label={t('common.close')} disabled={pending}
        onClick={onClose}><Icon name="close" /></button>
    </header>
    <div className="agent-dialog-body">
      {restore ? <p>{t('agents.restoreConfirm', { name })}</p> : <>
        <h3>{t('agents.callMode')}</h3>
        <div className="agent-modes">
          {STRATEGIES.map(item => <button key={item.key} disabled={pending} type="button"
            aria-pressed={draft.mode === item.key} onClick={() => setDraft({ ...draft, mode: item.key })}>
            <Icon name={item.icon} />{t(item.labelKey)}
          </button>)}
        </div>
        <p>{t(mode.descKey)}</p>
        <details className="agent-notes">
          <summary>{t('agents.modeBestFor')} · {t('agents.modeNote')}</summary>
          <p>{t(mode.bestForKey)}</p><p>{t(mode.noteKey)}</p>
        </details>
        <h3>{t('agents.routes')}</h3>
        {draft.entries.map(entry => <fieldset className="agent-mapping" disabled={pending} key={entry.channelId + ':' + entry.model}>
          <div>
            <strong>{entry.channelName} · {entry.model}</strong>
            <RouteControls entry={entry} count={draft.entries.length} change={edit} disabled={pending} />
          </div>
          <div>
            <label>{t('agents.toolSafeModel')}
              <input value={entry.toolModel ?? entry.model} onChange={e => edit(entry, { toolModel: e.target.value })} />
            </label>
            <Icon name="arrow_forward" />
            <label>{t('agents.upstreamModel')}
              {isManualGateway(strategy.agentType) ? <input value={entry.model} readOnly />
                : <input value={entry.upstreamModel ?? entry.model} onChange={e => edit(entry, { upstreamModel: e.target.value })} />}
            </label>
          </div>
        </fieldset>)}
        {adapter && adapter.writeMode !== 'manual' && <p>{adapter.writeMode} · {t(adapter.supportsModelConfig ? 'agents.modelConfigWritable' : 'agents.modelConfigLocked')}</p>}
      </>}
    </div>
    <footer>
      {message}
      <button className="agent-button" disabled={pending} onClick={onClose}>{t('common.cancel')}</button>
      <button className="agent-button primary" disabled={pending} onClick={() => void onCommit(restore ? undefined : draft)}>
        {t(pending ? 'common.loading' : restore ? 'agents.restoreBackup' : 'agents.saveStrategy')}
      </button>
    </footer>
  </dialog>
}
