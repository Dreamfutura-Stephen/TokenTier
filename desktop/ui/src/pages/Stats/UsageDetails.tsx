import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { UsageSeries } from '../../lib/usageSeries'
import type { RequestLog } from '../../lib/usageMetrics'
import { useAppStore, type LogScope } from '../../stores/appStore'
import Conversation from '../Logs/Conversation'
import '../Logs/logs.css'
import { bins, requestDistribution, sessionRanking, usageBranches, type Level } from './usageDetailsData'
import './usageDetails.css'

const labels = {
  zh: ['项目明细', '高消耗会话', '单次请求分布', '无可识别的会话', '已知用量'],
  'zh-tw': ['專案明細', '高用量工作階段', '單次請求分布', '沒有可識別的工作階段', '已知用量'],
  en: ['Projects', 'Top sessions', 'Request sizes', 'No identifiable sessions', 'Metered calls'],
  ja: ['プロジェクト', '上位セッション', 'リクエスト別分布', '識別できるセッションなし', '計測済み'],
  ko: ['프로젝트', '상위 세션', '요청별 분포', '식별된 세션 없음', '측정된 요청'],
  fr: ['Projets', 'Sessions principales', 'Taille des requêtes', 'Aucune session identifiée', 'Appels mesurés'],
  es: ['Proyectos', 'Sesiones principales', 'Tamaño de solicitudes', 'Sin sesiones identificadas', 'Llamadas medidas'],
}

type Props = { logs: RequestLog[]; context: LogScope }
type TreeProps = Props & { series: UsageSeries }
type Branch = ReturnType<typeof usageBranches>[number]
const short = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 2 })
const initial = 5

function More({ size, limit, change }: { size: number; limit: number; change: (n: number) => void }) {
  const { t } = useTranslation()
  if (size <= initial) return null
  return <div className="ud-more">
    {size > limit && <button onClick={() => change(limit + 20)}>{t('fees.more')} · {limit}/{size}</button>}
    {limit > initial && <button onClick={() => change(initial)}>{t('dashboard.less')}</button>}
  </div>
}

function Amounts({ group }: { group: Pick<Branch, 'tokens' | 'items' | 'measured'> }) {
  const { t } = useTranslation()
  const { tokens, measured, items } = group
  const partial = measured > 0 && measured < items.length
  return <>
    <span className="ud-calls">{t('stats.calls')} {items.length.toLocaleString()}</span>
    <strong title={tokens == null ? t('usage.unknown') : tokens.toLocaleString() + ' Token'}>
      {partial && <small title={t('usage.incomplete')}>{measured}/{items.length}</small>}
      {tokens == null ? '—' : short.format(tokens)} Token
    </strong>
    <span aria-hidden="true" className="material-symbols-outlined">chevron_right</span>
  </>
}

function BranchRow({ row, level, context, series }: { row: Branch; level: Level; context: LogScope; series: UsageSeries }) {
  const { t } = useTranslation()
  const [expanded, setExpanded] = useState(false)
  const openLogs = useAppStore(state => state.openLogs)
  const scope = { ...context, ...(level === 'model' ? series.models.get(row.id) : { [level]: row.id }) }
  const name = row.name || t('logs.unknownProject')
  const next = level === 'projectId' ? 'agent' : level === 'agent' ? 'model' : null
  return <li>
    <div className="ud-row">
      {next && <button className="ud-expand" aria-expanded={expanded} title={name} onClick={() => setExpanded(!expanded)}>
        <span aria-hidden="true" className="material-symbols-outlined">{expanded ? 'expand_more' : 'chevron_right'}</span>
        <span className="ud-name">{name}</span>
      </button>}
      <button className="ud-open" title={t('fees.details')} aria-label={name + ' · ' + t('fees.details')} onClick={() => openLogs(scope)}>
        {!next && <span className="ud-name">{name}</span>}
        <Amounts group={row} />
      </button>
    </div>
    {expanded && next && <ProjectTree series={series} logs={row.items} context={scope} level={next} />}
  </li>
}

function ProjectTree({ logs, context, series, level = 'projectId' }: TreeProps & { level?: Level }) {
  const [limit, setLimit] = useState(initial)
  const rows = useMemo(() => usageBranches(logs, level, series), [logs, level, series])
  return <div className="ud-tree">
    <ul>{rows.slice(0, limit).map(row =>
      <BranchRow series={series} key={row.id} row={row} context={context} level={level} />)}</ul>
    <More size={rows.length} limit={limit} change={setLimit} />
  </div>
}

function TopSessions({ logs, empty }: Props & { empty: string }) {
  const { t } = useTranslation()
  const [limit, setLimit] = useState(initial)
  const [selected, setSelected] = useState<RequestLog[]>()
  const rows = useMemo(() => sessionRanking(logs), [logs])
  if (!rows.length) return <p>{empty}</p>
  return <>
    {rows.slice(0, limit).map(row => {
      const log = row.items[0]
      const project = log.projectName || t('logs.unknownProject')
      const agent = log.agentName || log.agentType
      return <button key={JSON.stringify([log.projectId, log.agentType, log.sessionId])} className="ud-row ud-session"
        onClick={() => setSelected(row.items)} title={project + ' · ' + agent + ' · ' + log.sessionId}>
        <span className="ud-name">{project} · {agent}</span>
        <span className="ud-id">#{log.sessionId?.slice(-8)}</span>
        <Amounts group={row} />
      </button>
    })}
    <More size={rows.length} limit={limit} change={setLimit} />
    {selected && <Conversation calls={selected} fromSession close={() => setSelected(undefined)} />}
  </>
}

function Distribution({ logs, coverage }: Pick<Props, 'logs'> & { coverage: string }) {
  const { t } = useTranslation()
  const { measured, counts } = useMemo(() => requestDistribution(logs), [logs])
  if (!measured) return <p>{t('usage.unknown')}</p>
  return <>
    {bins.map(({ label }, index) => <div className="ud-bin" key={label}>
      <span>{label} Token</span>
      <progress value={counts[index]} max={measured} aria-label={label + ' Token'} />
      <span>{t('stats.calls')} {counts[index].toLocaleString()}</span>
      <strong>{(counts[index] / measured * 100).toFixed(1)}%</strong>
    </div>)}
    {measured < logs.length && <p>{coverage} {measured.toLocaleString()}/{logs.length.toLocaleString()}</p>}
  </>
}

export default function UsageDetails({ logs, context, series }: TreeProps) {
  const { t, i18n } = useTranslation()
  const [view, setView] = useState(0)
  const words = labels[i18n.language.toLowerCase() as keyof typeof labels] ?? labels.en
  return <section className="usage-details">
    <div className="report-line">
      <h2>{t('dashboard.breakdown')}</h2>
      <div className="ud-options" role="group" aria-label={t('dashboard.breakdown')}>
        {words.slice(0, 3).map((label, i) => <button key={label} aria-pressed={view === i} onClick={() => setView(i)}>{label}</button>)}
      </div>
    </div>
    <div key={JSON.stringify(context)}>
      {view === 0 ? <ProjectTree series={series} logs={logs} context={context} /> :
        view === 1 ? <TopSessions logs={logs} context={context} empty={words[3]} /> :
        <Distribution logs={logs} coverage={words[4]} />}
    </div>
  </section>
}
