import UsageFilters from '../../components/UsageFilters'
import { useUsageSeries } from '../../lib/useUsageSeries'
import type { UsageSeries } from '../../lib/usageSeries'
import SourceAccess from '../../components/SourceAccess'
import { mediaTotals, mediaText } from '../../lib/mediaUsage'
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { StatsDateRangeControl } from '../Stats'
import { UsageChart } from '../Workbench'
import { logsForRange, useUsageLogs, type RequestLog } from '../../lib/usage'
import { usageAgent, sourceLabel, tokenBreakdown } from '../../lib/usageMetrics'
import { allBilling, filterBilling } from '../../lib/billingFilter'
import { billingDisplay } from '../../lib/billingDisplay'
import { useAppStore } from '../../stores/appStore'
import { usePricingConfig } from '../../stores/pricingStore'
import UsageStatus from '../../lib/UsageStatus'
import Conversation from './Conversation'
import { projectGroups, sessionGroups, type Project } from './groups'
import './logs.css'

const pageSize = 40
const short = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 2 })
const localDate = (date: Date) => [date.getFullYear(), String(date.getMonth()+1).padStart(2,'0'), String(date.getDate()).padStart(2,'0')].join('-')
const count = (value: number | null) => value == null ? '—' : short.format(value)
const unique = (values: string[]) => Array.from(new Set(values)).sort()
const provider = (log: RequestLog) => log.provider && log.provider.toLowerCase() !== 'unknown' ? log.provider : ''

export default function Logs() {
  const { t } = useTranslation()
  const scope = useAppStore(state => state.logScope)
  const returnToStats = useAppStore(state => state.returnToStats)
  const back = returnToStats && <button type="button" className="cursor-pointer text-sm"
    onClick={() => useAppStore.getState().setPage('stats')}>← {t('nav.stats')}</button>
  const [projectId, setProjectId] = useState(scope?.projectId)
  const [agent, setAgent] = useState(scope?.agent ?? '')
  const [plan, setPlan] = useState(scope?.plan ?? '')
  const [source, setSource] = useState(scope?.source === 'excluded' ? 'excluded' : 'local')
  const [billing, setBilling] = useState(scope?.billing ?? allBilling)
  const [model, setModel] = useState(scope?.model ?? '')
  const [vendor, setVendor] = useState(scope?.vendor ?? '')
  const [status, setStatus] = useState('')
  const [sessions, setSessions] = useState(false)
  const [page, setPage] = useState(0)
  const [selection, setSelection] = useState<RequestLog[]>()
  const [bucket, setBucket] = useState(scope?.bucket)
  const [collapsed, setCollapsed] = useState(false)
  const [range, setRange] = useState(() => {
    if (scope) return { start: scope.start, end: scope.end }
    const today = localDate(new Date())
    return { start: today, end: today }
  })
  const excluded = source === 'excluded'
  const usage = useUsageLogs()
  const config = usePricingConfig()
  const billingLabel = [
    billing.mode !== 'all' && t('fees.' + billing.mode),
    billing.account && (config.accounts.find(account => account.id === billing.account)?.name || t('fees.unknown')),
  ].filter(Boolean).join(' · ')
  const hourly = range.start === range.end
  const dated = useMemo(() => logsForRange(excluded ? usage.excluded ?? [] : usage.logs,
    new Date(range.start + 'T00:00:00'), new Date(range.end + 'T00:00:00'))
    .sort((a,b) => b.timestampSecs - a.timestampSecs), [usage.logs, usage.excluded, excluded, range])
  const base = useMemo(() => filterBilling(dated, config, billing), [dated, config, billing])
  const series = useUsageSeries(base)
  const models = useMemo(() => unique(base.map(row => row.model || '—')), [base])
  const vendors = useMemo(() => unique(base.map(provider).filter(Boolean)), [base])
  const filtered = useMemo(() => base.filter(row => (projectId === undefined || (row.projectId ?? '') === projectId) &&
    (!agent || usageAgent(row) === agent) && (!plan || series.planKey(row) === plan) &&
    (!model || (row.model || '—') === model) &&
    (!vendor || (provider(row) || '—') === vendor) && (!status || row.status === status)), [base, projectId, agent, plan, series, model, vendor, status])
  const mediaOnly = filtered.length > 0 && filtered.every(row => row.agentType === 'media')
  const requestInfo = excluded || base.some(row => row.sources?.some(id => id !== 'local'))
  const totals = useMemo(() => tokenBreakdown(filtered), [filtered])
  const cost = useMemo(() => billingDisplay(filtered, config), [filtered, config])
  const logs = useMemo(() => {
    if (bucket == null) return filtered
    const selected = new Date(bucket * 1000)
    return filtered.filter(row => {
      const date = new Date(row.timestampSecs * 1000)
      return hourly ? date.getHours() === selected.getHours() : date.toDateString() === selected.toDateString()
    })
  }, [bucket, filtered, hourly])
  const groups = useMemo(() => sessionGroups(logs.filter(log => log.agentType !== 'media')), [logs])
  const projects = useMemo(() => projectGroups(groups), [groups])
  const size = sessions && !mediaOnly ? projects.length : logs.length
  const pages = Math.max(1, Math.ceil(size / pageSize))
  const current = Math.min(page, pages - 1)
  const start = current * pageSize
  const reset = () => { setPage(0); setBucket(undefined) }
  const changeScope = () => { reset(); setProjectId(undefined); setBilling(allBilling); setAgent(''); setPlan(''); setModel(''); setVendor(''); setStatus('') }
  const hasTokens = filtered.some(row => row.usageAvailable !== false)
  const metrics = [
    { label: t('fees.equivalent'), value: cost.equivalentText, priceCount: cost.equivalentCount, hint: t('fees.equivalentHint') },
    { label: t('fees.actual'), value: cost.actualText, priceCount: cost.actualCount, hint: t('fees.actualHint') },
    { label: t('stats.reportTotalRequests'), value: filtered.length.toLocaleString() },
    { label: t('stats.totalToken'), value: hasTokens ? short.format(totals.total) : '—', hint: totals.total.toLocaleString() },
    mediaOnly ? { label: t('fees.unpriced'), value: (filtered.length - cost.equivalentCount).toLocaleString() }
      : { label: t('fees.cacheRate'), value: totals.share == null ? '—' : totals.share.toFixed(2) + '%' },
  ]
  if (!usage.usageAllowed) return <div className="stats-shell log-page">
    <header className="stats-hero">{back}<h1>{t('logs.title')}</h1></header>
    <SourceAccess />
  </div>
  return <div className="stats-shell log-page">
    <header className="stats-hero">
      {back}
      <h1>{t('logs.title')}</h1>
      <UsageFilters logs={base} series={series} agent={agent} plan={plan}
        onAgent={value => { reset(); setAgent(value); setPlan(''); setSessions(false) }}
        onPlan={value => { reset(); setPlan(value); setSessions(false) }} />
      <StatsDateRangeControl dateRange={range} onDateRangeChange={next => { changeScope(); setRange(next) }} />
    </header>
    {mediaOnly && <p className="media-help">{t('media.import')} <code>~/.tokentier/media/*.jsonl</code></p>}
    {(usage.scanning || usage.warnings.length > 0) && <UsageStatus {...usage} />}
    {excluded ? <p className="media-help">{t('usage.excludedHint')}</p> : <section className="log-summary">
      <dl>{metrics.map(({label, value, priceCount, hint}) => <div key={label} title={hint}>
        <dt>{label}{priceCount != null && filtered.length > 0 && <small> · {t('fees.priced')} {priceCount}/{filtered.length}</small>}</dt>
        <dd>{value.split(' · ').map(line => <div key={line}>{line}</div>)}</dd>
      </div>)}</dl>
      {hasTokens && <button className="log-toggle material-symbols-outlined" aria-label={t('workbench.usageTrend')} aria-expanded={!collapsed}
        onClick={() => setCollapsed(!collapsed)}>{collapsed ? 'expand_more' : 'expand_less'}</button>}
      {!collapsed && hasTokens && <div className="log-chart">
        <h2>Token · {t(hourly ? 'workbench.byHour' : 'workbench.byDay')}</h2>
        <UsageChart series={series} view="total" range={range} logs={filtered} granularity={hourly ? 'hour' : 'day'}
          onRecords={items => { setBucket(items[0].timestampSecs); setPage(0) }} />
      </div>}
    </section>}
    <section className="log-list">
      <div className="log-tools">
        <button aria-pressed={!sessions || mediaOnly} onClick={() => { setSessions(false); setPage(0) }}>{t('logs.calls')} <span>{logs.length.toLocaleString()}</span></button>
        {!excluded && !mediaOnly && <button aria-pressed={sessions} onClick={() => { setSessions(true); setPage(0) }}>{t('logs.sessions')} <span>{groups.length.toLocaleString()}</span></button>}
        {billingLabel && <button onClick={() => { reset(); setBilling(allBilling) }}>{billingLabel} ×</button>}
        {projectId !== undefined && <button onClick={() => { reset(); setProjectId(undefined) }}>
          {base.find(row => row.projectId === projectId)?.projectName || projectId || t('logs.unknownProject')} ×
        </button>}
        {bucket != null && <button onClick={reset}>{hourly ? new Date(bucket*1000).getHours() + ':00' : localDate(new Date(bucket*1000))} ×</button>}
        <div className="log-options">
          <select value={source} aria-label={t('usage.source')} onChange={e => { changeScope(); setSource(e.target.value); setSessions(false) }}>
            <option value="local">{t('usage.combined')}</option>
            <option value="excluded">{t('usage.excluded')}</option>
          </select>
          {(vendors.length > 0 || vendor) && <select aria-label={t('workbench.configProviders')} value={vendor} onChange={e => { reset(); setVendor(e.target.value) }}>
            <option value="">{t('workbench.configProviders')} · {vendors.length}</option>
            {vendor && !vendors.includes(vendor) && <option>{vendor}</option>}
            {vendors.map(v => <option key={v}>{v}</option>)}
          </select>}
          <select aria-label={t('workbench.model')} value={model} onChange={e => { reset(); setModel(e.target.value) }}>
            <option value="">{t('stats.allModels')} · {models.length}</option>
            {model && !models.includes(model) && <option>{model}</option>}
            {models.map(m => <option key={m}>{m}</option>)}
          </select>
          {requestInfo && <select aria-label={t('common.status')} value={status} onChange={e => { reset(); setStatus(e.target.value) }}>
            <option value="">{t('logs.allStatus')}</option>
            {unique(base.map(row => row.status)).map(code => <option key={code}>{code}</option>)}
          </select>}
        </div>
      </div>
      {!size ? <p className="log-empty">{t(usage.scanning ? 'usage.scanning' : 'logs.noData')}</p> :
        sessions && !mediaOnly ? projects.slice(start, start + pageSize).map(project =>
          <ProjectFolder key={project.id} project={project} onSelect={setSelection} />) :
        <RecordTable series={series} visible={logs.slice(start, start + pageSize).map(row => [row])}
          mediaOnly={mediaOnly} requestInfo={requestInfo} hourly={hourly} onSelect={setSelection} />}
      {pages > 1 && <footer>
        <button aria-label={t('logs.previous')} disabled={current === 0} onClick={() => setPage(current-1)}>‹</button>
        {current+1} / {pages}
        <button aria-label={t('logs.next')} disabled={current === pages-1} onClick={() => setPage(current+1)}>›</button>
      </footer>}
    </section>
    {selection && <Conversation fromSession={sessions && !mediaOnly} calls={selection} close={() => setSelection(undefined)} />}
  </div>
}

function ProjectFolder({ project, onSelect }: { project: Project; onSelect: (items: RequestLog[]) => void }) {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const [limit, setLimit] = useState(pageSize)
  return <section className="log-project">
    <button className="log-project-title" aria-expanded={open} onClick={() => setOpen(!open)}>
      <span className="material-symbols-outlined">{open ? 'expand_more' : 'chevron_right'}</span>
      <span className="material-symbols-outlined">{open ? 'folder_open' : 'folder'}</span>
      <strong title={project.name}>{project.name || t('logs.unknownProject')}</strong>
      <span>{t('logs.sessions')} {project.sessions.length}</span>
      <span>{t('stats.calls')} {project.calls.toLocaleString()}</span>
      <b>{count(project.tokens)} Token</b>
    </button>
    {open && <>
      <RecordTable visible={project.sessions.slice(0,limit)} sessions onSelect={onSelect} />
      {project.sessions.length > limit && <button className="more-sessions" onClick={() => setLimit(limit + pageSize)}>
        {t('fees.more')} · {limit}/{project.sessions.length}
      </button>}
    </>}
  </section>
}

function RecordTable({ visible, series, mediaOnly = false, sessions = false, requestInfo = false, hourly = false, onSelect }: {
  visible: RequestLog[][]
  series?: UsageSeries
  mediaOnly?: boolean
  sessions?: boolean
  requestInfo?: boolean
  hourly?: boolean
  onSelect: (items: RequestLog[]) => void
}) {
  const { t } = useTranslation()
  const config = usePricingConfig()
  return (
    <div className="log-scroll"><table>
      <thead><tr>
        {[sessions ? 'logs.sessions' : 'workbench.time','workbench.configAgents',sessions ? 'stats.calls' : 'workbench.configProviders','workbench.model','fees.equivalent','fees.actual',
          ...(mediaOnly ? ['media.usage', 'media.resolution'] : ['usage.uncached','workbench.outputToken','usage.cacheRead']), 'stats.totalToken',
          ...(requestInfo ? ['common.status','workbench.latency'] : [])].map(key => <th key={key}>{t(key)}</th>)}
        <th />
      </tr></thead>
      <tbody>{visible.map((items,i) => {
        const first = items[0]
        const when = new Date(first.timestampSecs * 1000)
        const values = tokenBreakdown(items)
        const media = mediaText(mediaTotals(items), t)
        const total = items.some(log => log.usageAvailable !== false) ? values.total : null
        const fee = billingDisplay(items, config, 4)
        const plan = series?.plans.get(series.planKey(first))
        const names = unique(items.map(row => row.model || '—'))
        return <tr key={first.eventId ?? i} onClick={() => onSelect(items)}>
          <td><button title={when.toLocaleString()} onClick={event => {event.stopPropagation(); onSelect(items)}}>
            {sessions && <strong>#{first.sessionId?.slice(-8)}</strong>}
            {!hourly && <small>{localDate(when)} </small>}{when.toTimeString().slice(0,8)}
          </button></td>
          <td>{usageAgent(first)}
            {!sessions && first.projectName && <small title={first.projectName}>{first.projectName}</small>}
          </td>
          <td>{sessions ? items.length : provider(first) || (first.sources ? '—' : t('logs.sessionLog'))}
            {!sessions && first.sources && <small>{sourceLabel(first, t('logs.sessionLog'))}</small>}
            {first.excludedReason && <small>{t('usage.' + first.excludedReason)}</small>}
          </td>
          <td title={[names.join(', '), plan, media].filter(Boolean).join(' · ')}>{names[0]}{names.length > 1 && ' +' + (names.length - 1)}
            {plan && <small>{plan}</small>}
            {!mediaOnly && media && <small>{media}</small>}
          </td>
          {(['equivalent', 'actual'] as const).map(kind => {
            if (first.excludedReason) return <td key={kind}>—</td>
            const priced = fee[`${kind}Count`]
            const amount = fee[`${kind}Text`]
            return <td key={kind} title={`${amount} · ${t('fees.' + kind + 'Hint')}`}>
              {amount}
              {priced > 0 && priced < items.length && <small>{t('fees.priced')} {priced}/{items.length}</small>}
            </td>
          })}
          {mediaOnly ? <><td title={media}>{media || '—'}</td><td>{first.media?.resolution || '—'}</td></>
            : [values.fresh,values.output,values.cache].map((value,j) =>
              <td key={j} title={value?.toLocaleString()}>{count(value)}</td>)}
          <td title={total?.toLocaleString()}>{count(total)}</td>
          {requestInfo && <><td>{first.status}</td><td>{first.latencyMs ? first.latencyMs + ' ms' : '—'}</td></>}
          <td><span className="material-symbols-outlined">chevron_right</span></td>
        </tr>
      })}</tbody>
    </table></div>
  )
}
