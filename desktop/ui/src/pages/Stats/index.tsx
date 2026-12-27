import SourceAccess from '../../components/SourceAccess'
import { mediaText, mediaTotals } from '../../lib/mediaUsage'
import PriceInfo from './PriceInfo'
import UsageCalendar from '../../components/UsageCalendar'
import { useAppStore, type LogScope } from '../../stores/appStore'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import UsageFilters from '../../components/UsageFilters'
import { useUsageSeries } from '../../lib/useUsageSeries'
import type { UsageSeries } from '../../lib/usageSeries'
import { tokenBreakdown } from '../../lib/usageMetrics'
import { logsForRange, useUsageLogs, type RequestLog } from '../../lib/usage'
import UsageStatus from '../../lib/UsageStatus'
import { BillingFilters } from '../../components/BillingOverview'
import { allBilling, filterBilling } from '../../lib/billingFilter'
import { billingDisplay } from '../../lib/billingDisplay'
import type { BillingConfig } from '../../lib/billingTypes'
import { usePricingConfig } from '../../stores/pricingStore'
import './billing.css'
import './insights.css'
import { agentOf, comparisonLogs, daysIn, localDay } from './insights'
import { coverage, coverageExport } from './coverage'
import InsightOverview from './InsightOverview'
import UsageDetails from './UsageDetails'
import CostInsights, { CostOverview } from './CostInsights'
import { costExport, costFormat, savedRate, saveRate } from './costView'
import { costInsights } from './costMetrics'
import QuotaInsights from './QuotaInsights'
import Behavior from './Behavior'
import ProjectSessions from './ProjectSessions'
import ReportStudio from './ReportStudio'
import UsagePoster from './UsagePoster'
import './reportStudio.css'
import { reportCopy } from './copy'
import { sessionGroups } from '../Logs/groups'
import { resolveBilling } from '../../lib/billing'
import OverviewTrend from '../Workbench/OverviewTrend'
import { UsageChart } from '../Workbench'

type DateRange = {
  start: string
  end: string
}

type RangePreset = {
  key: string
  label: string
  range: DateRange
}

const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 2 }).format

const parseDateValue = (value: string) => new Date(`${value}T00:00:00`)
const toDateInputValue = localDay

const addDays = (date: Date, days: number) => {
  const next = new Date(date)
  next.setDate(next.getDate() + days)
  return next
}

const normalizeRange = (range: DateRange): DateRange => {
  if (parseDateValue(range.start).getTime() <= parseDateValue(range.end).getTime()) return range
  return { start: range.end, end: range.start }
}

const sameMonth = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth()

const formatSlashDate = (value: string) => {
  const [year, month, day] = value.split('-')
  if (!year || !month || !day) return value
  return `${year}/${month}/${day}`
}

const formatMonthTitle = (date: Date, t: TFunction) => t('stats.monthTitle', {
  year: date.getFullYear(),
  month: date.getMonth() + 1,
})

const formatRangeLabel = (range: DateRange) => (
  range.start === range.end ? formatSlashDate(range.start) : `${formatSlashDate(range.start)} ~ ${formatSlashDate(range.end)}`
)

const getMonthMatrix = (month: Date) => {
  const first = new Date(month.getFullYear(), month.getMonth(), 1)
  const gridStart = addDays(first, -first.getDay())
  return Array.from({ length: 42 }, (_, index) => addDays(gridStart, index))
}

const getPresetRanges = (t: TFunction,lang:string): RangePreset[] => {
  const now = new Date()
  const today = toDateInputValue(now)
  const yesterday = toDateInputValue(addDays(now, -1))
  return [
    { key: 'today', label: t('stats.presetToday'), range: { start: today, end: today } },
    { key: 'yesterday', label: t('stats.presetYesterday'), range: { start: yesterday, end: yesterday } },
    { key: 'last7', label: t('stats.presetLast7'), range: { start: toDateInputValue(addDays(now, -6)), end: today } },
    { key: 'last30', label: t('stats.presetLast30'), range: { start: toDateInputValue(addDays(now, -29)), end: today } },
    { key: 'month', label: t('stats.presetMonth'), range: { start: toDateInputValue(new Date(now.getFullYear(), now.getMonth(), 1)), end: today } },
    { key: 'year',label:reportCopy(lang)('year'),range:{start:toDateInputValue(new Date(now.getFullYear(),0,1)),end:today} },
    { key: 'sixMonths', label: t('workbench.lastSixMonths'), range: { start: toDateInputValue(new Date(now.getFullYear(), now.getMonth() - 5, 1)), end: today } },
  ]
}

const toRequestMs = (log: RequestLog) => log.timestampSecs * 1000

const resolveLogAgent = agentOf

const resolveLogModel = (log: RequestLog) => log.model || '—'

function filterRequestLogs(logs: RequestLog[], range: DateRange, asOf: Date) {
  return logsForRange(logs, parseDateValue(range.start), parseDateValue(range.end))
    .filter(log=>log.timestampSecs<=asOf.getTime()/1000)
    .sort((a, b) => a.timestampSecs - b.timestampSecs)
}

export function StatsDateRangeControl({
  dateRange,
  onDateRangeChange,
}: {
  dateRange: DateRange
  onDateRangeChange: (range: DateRange) => void
}) {
  const { t, i18n } = useTranslation()
  const [calendarOpen, setCalendarOpen] = useState(false)
  const [presetOpen, setPresetOpen] = useState(false)
  const [draftRange, setDraftRange] = useState<DateRange>(dateRange)
  const [activeField, setActiveField] = useState<'start' | 'end'>('start')
  const [currentMonth, setCurrentMonth] = useState(() => parseDateValue(dateRange.end))
  const controlRef = useRef<HTMLDivElement>(null)
  const today = toDateInputValue(new Date())
  const todayDate = parseDateValue(today)
  const presets = getPresetRanges(t,i18n.language)
  if (dateRange.start<today && dateRange.end===today) {
    presets.unshift({key:'excludeToday',label:i18n.language.startsWith('zh')?'排除今天':'Exclude today',
      range:{start:dateRange.start,end:toDateInputValue(addDays(todayDate,-1))}})
  }
  const presetLabel = presets.find(p=>p.range.start===dateRange.start && p.range.end===dateRange.end)?.label ?? t('stats.presetCustom')

  useEffect(() => {
    const handler = (event: MouseEvent) => {
      if (!controlRef.current?.contains(event.target as Node)) {
        setCalendarOpen(false)
        setPresetOpen(false)
      }
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  const applyRange = (range: DateRange) => onDateRangeChange(normalizeRange(range))

  const openCalendar = () => {
    setPresetOpen(false)
    if (!calendarOpen) {
      setDraftRange(dateRange)
      setActiveField('start')
      setCurrentMonth(parseDateValue(dateRange.end))
    }
    setCalendarOpen((value) => !value)
  }

  const openPresets = () => {
    setCalendarOpen(false)
    setPresetOpen((value) => !value)
  }

  const setPreset = (preset: RangePreset) => {
    applyRange(preset.range)
    setPresetOpen(false)
  }

  const selectDate = (value: string) => {
    setDraftRange((current) => {
      const next = activeField === 'start'
        ? { start: value, end: parseDateValue(value) > parseDateValue(current.end) ? value : current.end }
        : { start: parseDateValue(value) < parseDateValue(current.start) ? value : current.start, end: value }
      return normalizeRange(next)
    })
    if (activeField === 'start') setActiveField('end')
  }

  const applyDraft = () => {
    applyRange(draftRange)
    setCalendarOpen(false)
  }

  return (
    <div className={`stats-date-control${calendarOpen || presetOpen ? ' is-open' : ''}`} ref={controlRef}>
      <button type="button" className="stats-date-button" aria-label={formatRangeLabel(dateRange)} title={formatRangeLabel(dateRange)} onClick={openCalendar}>
        {formatRangeLabel(dateRange)}
        <span className="material-symbols-outlined">calendar_month</span>
      </button>
      <button type="button" className="stats-preset-button" onClick={openPresets}>
        {presetLabel}
        <span className="material-symbols-outlined">expand_more</span>
      </button>

      {presetOpen && (
        <div className="stats-preset-menu">
          {presets.map((preset) => (
            <button
              type="button"
              key={preset.key}
              className={presetLabel === preset.label ? 'is-active' : undefined}
              onClick={() => setPreset(preset)}
            >
              <span>{preset.label}</span>
              <small>{formatRangeLabel(preset.range)}</small>
            </button>
          ))}
          <button type="button" className={presetLabel === t('stats.presetCustom') ? 'is-active' : undefined} onClick={openCalendar}>
            <span>{t('stats.presetCustom')}</span>
            <small>{t('stats.customRangeHint')}</small>
          </button>
        </div>
      )}

      {calendarOpen && (
        <div className="workbench-date-popover stats-date-popover">
          <div className="workbench-date-popover-head">
            <strong>{t('stats.selectPeriod')}</strong>
            <span>{t('stats.currentRangeDays', { count: daysIn(draftRange) })}</span>
          </div>

          <div className="workbench-date-presets">
            {presets.map((preset) => (
              <button
                type="button"
                key={preset.key}
                className={draftRange.start === preset.range.start && draftRange.end === preset.range.end ? 'is-active' : undefined}
                onClick={() => {
                  setDraftRange(preset.range)
                  setCurrentMonth(parseDateValue(preset.range.end))
                  setActiveField('end')
                }}
              >
                {preset.label}
              </button>
            ))}
          </div>

          <div className="workbench-date-fields">
            {(['start', 'end'] as const).map((field) => (
              <button
                type="button"
                key={field}
                className={activeField === field ? 'is-active' : undefined}
                onClick={() => setActiveField(field)}
              >
                <span>{field === 'start' ? t('stats.startDate') : t('stats.endDate')}</span>
                <strong>{formatSlashDate(draftRange[field])}</strong>
              </button>
            ))}
          </div>

          <div className="workbench-calendar">
            <div className="workbench-calendar-head">
              <button type="button" onClick={() => setCurrentMonth((value) => new Date(value.getFullYear(), value.getMonth() - 1, 1))}>
                <span className="material-symbols-outlined">chevron_left</span>
              </button>
              <strong>{formatMonthTitle(currentMonth, t)}</strong>
              <button
                type="button"
                disabled={sameMonth(currentMonth, todayDate)}
                onClick={() => setCurrentMonth((value) => new Date(value.getFullYear(), value.getMonth() + 1, 1))}
              >
                <span className="material-symbols-outlined">chevron_right</span>
              </button>
            </div>
            <div className="workbench-calendar-week">
              {[t('stats.weekSunShort'), t('stats.weekMonShort'), t('stats.weekTueShort'), t('stats.weekWedShort'), t('stats.weekThuShort'), t('stats.weekFriShort'), t('stats.weekSatShort')].map((day) => <span key={day}>{day}</span>)}
            </div>
            <div className="workbench-calendar-grid">
              {getMonthMatrix(currentMonth).map((date) => {
                const value = toDateInputValue(date)
                const timestamp = date.getTime()
                const start = parseDateValue(draftRange.start).getTime()
                const end = parseDateValue(draftRange.end).getTime()
                const disabled = timestamp > todayDate.getTime()
                const selected = value === draftRange.start || value === draftRange.end
                const inRange = timestamp > start && timestamp < end
                return (
                  <button
                    type="button"
                    key={value}
                    disabled={disabled}
                    className={[
                      sameMonth(date, currentMonth) ? '' : 'is-muted',
                      selected ? 'is-selected' : '',
                      inRange ? 'is-in-range' : '',
                      value === today ? 'is-today' : '',
                    ].filter(Boolean).join(' ')}
                    onClick={() => selectDate(value)}
                  >
                    {date.getDate()}
                  </button>
                )
              })}
            </div>
          </div>

          <div className="workbench-date-popover-foot">
            <span>{formatRangeLabel(draftRange)}</span>
            <button type="button" onClick={applyDraft}>{t('stats.apply')}</button>
          </div>
        </div>
      )}
    </div>
  )
}

type Dimension = 'plan' | 'model' | 'agent' | 'provider' | 'project' | 'account' | 'date'
type ReportTab = 'projects' | 'ai' | 'overview' | 'usage' | 'cost' | 'quota' | 'activity'
const count = (n: number | null) => n == null ? '—' : compact(n)
const pct = (n: number, total: number) => total ? (100 * n / total).toFixed(1) + '%' : '—'

function Activity({ logs, range, context }: { logs: RequestLog[]; range: DateRange; context: Pick<LogScope, 'source' | 'model' | 'billing' | 'agent' | 'plan'> }) {
  const { t } = useTranslation()
  const hours = [0, 0, 0, 0]
  for (const log of logs) {
    if (log.usageAvailable !== false) hours[Math.floor(new Date(toRequestMs(log)).getHours() / 6)] += log.totalTokens
  }
  const total = hours.reduce((a, b) => a + b, 0)
  return <>
    <UsageCalendar logs={logs} {...range} context={context} />
    <section><h2>{t('stats.timeDistribution')}</h2>
      <div className="report-times">{hours.map((value, i) => <div key={i}>
        <span>{String(i * 6).padStart(2, '0')}:00 – {String(i * 6 + 6).padStart(2, '0')}:00</span>
        <progress value={value} max={total || 1} /><b>{compact(value)}</b><span>{pct(value, total)}</span>
      </div>)}</div>
    </section>
  </>
}

const logDate = (log: RequestLog) => toDateInputValue(new Date(toRequestMs(log)))

function groupRows(logs: RequestLog[], dimension: Dimension, config: BillingConfig, series: UsageSeries) {
  const groups = new Map<string, RequestLog[]>()
  for (const log of logs) {
    let id: string
    switch (dimension) {
      case 'model': id = series.modelKey(log); break
      case 'plan': id = series.planKey(log); break
      case 'agent': id = resolveLogAgent(log); break
      case 'date': id = logDate(log); break
      case 'project': id = log.projectId ?? ''; break
      case 'account': id = resolveBilling(log, config).account?.id ?? ''; break
      case 'provider': id = log.provider && log.provider.toLowerCase() !== 'unknown' ? log.provider : '—'; break
    }
    const rows = groups.get(id)
    if (rows) rows.push(log)
    else groups.set(id, [log])
  }

  const names = new Set<string>()
  const duplicates = new Set<string>()
  const grouped = Array.from(groups, ([id, items]) => {
    const name = dimension === 'model' ? series.label(id) : dimension === 'plan' ? series.plans.get(id) :
      dimension === 'project' ? items[0].projectName :
      dimension === 'account' ? config.accounts.find(a => a.id === id)?.name : id
    if (name && names.has(name)) duplicates.add(name)
    if (name) names.add(name)
    return { id, items, name, totals: tokenBreakdown(items) }
  })
  for (const row of grouped) {
    if (row.name && duplicates.has(row.name)) row.name += ' · ' + row.id.slice(-6)
  }
  return grouped.sort((a, b) => dimension === 'date' ? b.id.localeCompare(a.id) : b.totals.total - a.totals.total)
}

function downloadReport(rows: string[][], range: DateRange) {
  const cell = (value: string) => {
    const safe = /^[\s]*[=+@-]/.test(value) ? "'" + value : value
    return '"' + safe.replaceAll('"', '""') + '"'
  }
  const csv = rows.map(row => row.map(cell).join(',')).join('\r\n')
  const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'TokenTier-' + range.start + '-' + range.end + '.csv'
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 30000)
}

function activityTotals(logs: RequestLog[]) {
  return {
    days: new Set(logs.map(logDate)).size,
    sessions: sessionGroups(logs).length || null,
  }
}

export default function Stats() {
  const { t, i18n } = useTranslation()
  const copy = useMemo(() => reportCopy(i18n.language), [i18n.language])
  const [rate, setRate] = useState(savedRate)
  const [agent, setAgent] = useState('')
  const [plan, setPlan] = useState('')
  const config = usePricingConfig()
  const [billingFilter, setBillingFilter] = useState(allBilling)
  const openLogs = useAppStore(state => state.openLogs)
  const [tab, setTab] = useState<ReportTab>('overview')
  const [projectId,setProjectId] = useState<string>()
  const usage = useUsageLogs(0, tab === 'quota')
  const series = useUsageSeries(usage.logs)
  const requestLogs = useMemo(() => usage.logs.filter(log =>
    (!agent || resolveLogAgent(log) === agent) && (!plan || series.planKey(log) === plan)), [agent, plan, series, usage.logs])
  const [dateRange, setDateRange] = useState<DateRange>(() => ({
    start: toDateInputValue(addDays(new Date(), -29)),
    end: toDateInputValue(new Date()),
  }))
  const [model, setModel] = useState('')
  const [filtersOpen, setFiltersOpen] = useState(false)
  const {scopedLogs,asOf} = useMemo(() => {
    const asOf=new Date()
    return {asOf,scopedLogs:filterBilling(filterRequestLogs(requestLogs,dateRange,asOf),config,billingFilter)}
  }, [requestLogs,dateRange,config,billingFilter])
  const models = useMemo(() => Array.from(new Set(scopedLogs.map(resolveLogModel))).sort(), [scopedLogs])
  const selected = models.includes(model) ? model : ''
  const filteredLogs = useMemo(() => selected ? scopedLogs.filter(log => resolveLogModel(log) === selected) : scopedLogs, [scopedLogs, selected])
  const [monthly, setMonthly] = useState(false)
  const granularity = monthly ? 'month' : dateRange.start === dateRange.end ? 'hour' : 'day'
  const previous = useMemo(()=>{
    if (tab!=='overview' && tab!=='projects') return []
    const rows = filterBilling(comparisonLogs(requestLogs,dateRange,asOf),config,billingFilter)
    return selected ? rows.filter(r=>resolveLogModel(r)===selected) : rows
  },[tab,requestLogs,dateRange,config,billingFilter,selected,asOf])
  const [view, setView] = useState<'io' | 'total' | 'cache'>('total')
  const [dimension, setDimension] = useState<Dimension>('model')
  const dimensions = {
    plan: t('logs.plan'), model: t('workbench.model'), agent: t('workbench.configAgents'), project: t('stats.project'),
    provider: t('workbench.configProviders'), account: copy('account'), date: copy('date'),
  }
  const zh = i18n.language.startsWith('zh')
  const tabs = { overview:copy('overview'), usage: copy('usage'), projects:zh?'项目与会话':'Projects & sessions', cost: t('stats.costAnalysis'), quota:copy('quota'), activity: copy('activity') }
  const filterCount = [agent, plan, selected, billingFilter.mode !== 'all', billingFilter.account].filter(Boolean).length
  const logContext = { agent, plan, model: selected, billing: billingFilter }
  const groupBy = tab==='overview' ? 'model' : dimension
  const showLogs = (id?: string) => openLogs({
    ...logContext, ...dateRange,
    ...(groupBy === 'date' && id && { start: id, end: id }),
    ...(groupBy === 'account' && id && { billing: { ...billingFilter, account: id } }),
    ...(groupBy === 'model' && id && series.models.get(id)),
    ...(groupBy === 'plan' && id && { plan: id }),
    ...(groupBy === 'agent' && id && { agent: id }),
    vendor: groupBy === 'provider' ? id : undefined,
    projectId: groupBy === 'project' ? id : undefined,
  })
  const [order,setOrder]=useState<keyof ReturnType<typeof tokenBreakdown> | 'calls' | 'default'>('default')
  const groups = useMemo(() => tab==='quota' || tab==='ai' || tab==='projects' ? [] : groupRows(filteredLogs, groupBy, config, series), [tab,filteredLogs, groupBy, config, series])
  const totals = useMemo(() => tokenBreakdown(filteredLogs), [filteredLogs])
  const calls = filteredLogs.length
  const costs = useMemo(() => tab === 'cost'
    ? costInsights(filteredLogs, dateRange, config, new Date(), usage.localChannels, !!filterCount) : null,
    [tab, filteredLogs, dateRange, config, usage.localChannels, filterCount])
  const summary = useMemo(() => {
    const measured = filteredLogs.some(log => log.usageAvailable !== false)
    const activity = tab === 'activity' && activityTotals(filteredLogs)
    return activity ? [
      [copy('days'), activity.days.toLocaleString()],
      [t('logs.sessions'), count(activity.sessions)],
      [t('stats.calls'), calls.toLocaleString()],
      [copy('daily'), (calls / daysIn(dateRange)).toFixed(1)],
    ] : [
      [t('stats.totalToken'), measured ? compact(totals.total) : '—', measured ? totals.total.toLocaleString() : undefined],
      [t('usage.uncached'), count(totals.fresh), totals.fresh?.toLocaleString()],
      [t('workbench.outputToken'), count(totals.output), totals.output?.toLocaleString()],
      [t('usage.cacheRead'), count(totals.cache), totals.cache?.toLocaleString()],
      [zh?'缓存读取 / 输入':'Cache reads / input', totals.share == null ? '—' : totals.share.toFixed(2) + '%'],
    ]
  }, [filteredLogs, tab, calls, totals, t, copy, dateRange, zh])
  const { amounts } = useMemo(() => costFormat(i18n.language, rate), [i18n.language, rate])
  const columns = tab === 'usage' || tab === 'overview'
    ? [t('usage.uncached'), t('workbench.outputToken'), t('usage.cacheRead'), t('usage.cacheWrite'), t('stats.totalToken')]
    : tab === 'cost' ? [zh ? 'API 等效官价' : 'API list value',
      zh ? 'API 调用费用' : 'API call cost', zh ? 'API 实付' : 'Billed API cost', copy('coverage'), copy('actualCoverage')]
    : [copy('days'), t('logs.sessions'), t('stats.callShare'), t('stats.totalToken')]
  const withMedia = tab !== 'activity' && filteredLogs.some(log => log.media)
  const headings = [dimensions[groupBy], t('stats.calls'), ...(withMedia ? [t('media.usage')] : []), ...columns]
  const sortedGroups = useMemo(()=>{
    if (tab!=='usage'||order==='default') return groups
    const value = (g:typeof groups[number])=>order==='calls'?g.items.length:g.totals[order]??-1
    return [...groups].sort((a,b)=>value(b)-value(a))
  },[groups,order,tab])
  const rows = useMemo(() => sortedGroups.map(({ id, name, items, totals }) => {
    const total = items.some(log => log.usageAvailable !== false) ? totals.total : null
    const cost = tab === 'cost' && billingDisplay(items, config, 12)
    const activity = tab === 'activity' && activityTotals(items)
    const values = cost
      ? [amounts(cost.officialAmounts), amounts(cost.apiCostAmounts), amounts(cost.actualAmounts), pct(cost.officialCount, items.length), pct(cost.actualCount, cost.apiCount)]
      : activity ? [activity.days, activity.sessions, pct(items.length, calls), total]
      : [totals.fresh, totals.output, totals.cache, totals.write, total]
    if (withMedia) values.unshift(mediaText(mediaTotals(items), t) || '—')
    return { id, label: name || t(groupBy === 'project' ? 'logs.unknownProject' : 'fees.unknown'), calls: items.length, values }
  }), [sortedGroups, calls, config, groupBy, tab, t, withMedia, amounts])
  const exportRows = () => downloadReport([
    ...(tab==='overview' ? coverageExport(coverage(filteredLogs,previous,dateRange,asOf),zh) : []),
    ...(costs ? costExport(costs, i18n.language, rate) : []), headings, ...rows.map(row => [
    row.label, String(row.calls), ...row.values.map(value => String(value ?? '')),
  ])], dateRange)
  const [limit, setLimit] = useState(50)

  const posterLogs = useMemo(()=>projectId===undefined ? filteredLogs :
    filteredLogs.filter(r=>(r.projectId??'')===projectId),[filteredLogs,projectId])
  const reportLogs = useMemo(()=>tab!=='ai'?[]:filterBilling(requestLogs,config,billingFilter).filter(r=>
    (!selected||resolveLogModel(r)===selected) && (projectId===undefined||(r.projectId??'')===projectId)),
    [tab,requestLogs,config,billingFilter,selected,projectId])
  const reportScope = {...logContext,...dateRange,projectId}
  const switchTab = (key:ReportTab)=>{
    if(key!=='ai' && key!=='projects') setProjectId(undefined)
    setTab(key)
  }
  return <div className="stats-shell report">
    <header className="stats-hero">
      <h1>{t('nav.stats')}</h1>
      <StatsDateRangeControl dateRange={dateRange} onDateRangeChange={range => {
        setDateRange(range)
        setMonthly(daysIn(range) > 62)
      }} />
      {tab!=='quota' && <>
      <button className="report-control" aria-expanded={filtersOpen} onClick={() => setFiltersOpen(!filtersOpen)}>
        <span className="material-symbols-outlined" aria-hidden="true">filter_list</span>
        {copy('filters')}{filterCount > 0 && ' · ' + filterCount}
      </button>
      {tab!=='ai' && tab!=='projects' && <button className="report-control" title={copy('export')} aria-label={copy('export')} disabled={!calls} onClick={exportRows}>
        <span className="material-symbols-outlined" aria-hidden="true">download</span>
      </button>}
      {tab!=='ai' && usage.usageAllowed && <UsagePoster logs={posterLogs} range={dateRange}
        report={({overview:'summary',usage:'usage',projects:'sessions',cost:'costs',activity:'habits'} as const)[tab]}
        sessions pricing={{config,rate,channels:usage.localChannels,costs:posterLogs===filteredLogs ? costs : null}}
        filtered={!!filterCount || projectId!==undefined} scanning={usage.scanning}/>}
      {tab!=='ai' && <button className="guide-primary" onClick={()=>switchTab('ai')}>
        <span className="material-symbols-outlined" aria-hidden="true">auto_awesome</span>{zh?'生成报告':'Create report'}</button>}
      </>}
    </header>
    {tab!=='quota' && filtersOpen && <div className="fee-filters">
      <UsageFilters logs={usage.logs} series={series} agent={agent} plan={plan}
        onAgent={value => { setAgent(value); setPlan('') }} onPlan={setPlan} />
      <select value={selected} aria-label={t('workbench.model')} onChange={e => setModel(e.target.value)}>
        <option value="">{t('stats.allModels')}</option>
        {models.map(name => <option key={name} value={name}>{name}</option>)}
      </select>
      <BillingFilters value={billingFilter} onChange={setBillingFilter} />
      <button onClick={() => { setBillingFilter(allBilling); setAgent(''); setPlan(''); setModel('') }}>{t('common.reset')}</button>
    </div>}
    <div className="report-tabs">
      {(Object.keys(tabs) as (keyof typeof tabs)[]).map(key => <button key={key} aria-pressed={tab === key} onClick={() => switchTab(key)}>{tabs[key]}</button>)}
      <button aria-pressed={tab==='ai'} onClick={()=>switchTab('ai')}>{copy('ai')}</button>
      {tab!=='quota' && tab!=='ai' && tab!=='projects' && <button className="report-link" disabled={!calls} onClick={() => showLogs()}>{t('fees.details')} →</button>}
    </div>
    {!(tab==='quota' ? usage.quotaAllowed : usage.usageAllowed) ? <SourceAccess quota={tab==='quota'} /> : tab==='quota' ? <QuotaInsights allLogs={usage.logs} range={dateRange} config={config} snapshot={usage.localChannels}
      observedAt={Math.max(usage.observedAt, usage.receivedAt ?? 0)} failed={usage.quotaFailed} refresh={usage.refreshQuota} /> : <>
    {(usage.scanning || usage.warnings.length > 0 || !calls) && <UsageStatus {...usage} />}
    {!calls && costs && <><PriceInfo /><CostInsights rate={rate} data={costs} range={dateRange} /></>}
    {tab==='ai' ? <>
      {projectId!==undefined && <button className="report-control" onClick={()=>setProjectId(undefined)}>
        {reportLogs[0]?.projectName||t('logs.unknownProject')} ×</button>}
      <ReportStudio key={JSON.stringify(reportScope)} logs={reportLogs} scope={reportScope} config={config}
        snapshot={usage.localChannels} active={!usage.scanning} allLogs={usage.logs}/>
    </> : !calls ? <p className="report-empty">{t(usage.scanning ? 'usage.scanning' : 'workbench.emptyUsageDesc')}</p> : tab==='overview'
      ? <InsightOverview asOf={asOf} onProject={id=>{setProjectId(id);setTab('projects')}} series={series} logs={filteredLogs} previous={previous} config={config} context={{...logContext,...dateRange}} range={dateRange} />
      : tab==='projects' ? <ProjectSessions logs={filteredLogs} previous={previous} config={config}
        context={{...logContext,...dateRange}} initialProjectId={projectId} onProjectChange={setProjectId}/>
      : <>
      {costs ? <CostOverview data={costs} rate={rate} onRateChange={value => { setRate(value); saveRate(value) }} /> : <dl>{summary.map(([label,value,hint]) => <div key={label} title={hint}><dt>{label}</dt><dd>{(value ?? '—').split(' · ').map(line => <div key={line}>{line}</div>)}</dd></div>)}</dl>}
      <div className={'report-charts is-' + tab}>
        {tab === 'activity' ? <Activity logs={filteredLogs} range={dateRange} context={logContext} />
          : tab === 'cost' ? <OverviewTrend breakdown={series} logs={filteredLogs} range={dateRange} costsOnly logContext={logContext} />
          : <section>
            <div className="report-line">
              <h2>{t('workbench.usageTrend')}</h2>
              <select aria-label={t('workbench.usageTrend')} value={view} onChange={e => setView(e.target.value as typeof view)}>
                <option value="total">{t('stats.totalToken')}</option><option value="io">{t('fees.io')}</option><option value="cache">{t('fees.cache')}</option>
              </select>
              <select aria-label={t('workbench.interval')} value={granularity} onChange={e => setMonthly(e.target.value === 'month')}>
                {dateRange.start === dateRange.end ? <option value="hour">{t('workbench.byHour')}</option> : <option value="day">{t('workbench.byDay')}</option>}
                <option value="month">{t('workbench.byMonth')}</option>
              </select>
            </div>
            <UsageChart series={series} logContext={logContext} key={[view,granularity,selected,dateRange.start,dateRange.end,agent,plan,billingFilter.mode,billingFilter.account].join()} range={dateRange} logs={filteredLogs} view={view} granularity={granularity} />
          </section>}
      </div>
      {tab==='usage' && <UsageDetails series={series} logs={filteredLogs} context={{...logContext,...dateRange}}/>}
      {costs && <><PriceInfo /><CostInsights rate={rate} data={costs} range={dateRange}/></>}
      {tab==='activity' && <Behavior key={JSON.stringify([dateRange,logContext])} logs={filteredLogs} range={dateRange} local/>}
      <div className="report-line">
        <h2>{copy('details')}</h2>
        {tab==='usage' && <select aria-label={zh?'排序':'Sort'} value={order} onChange={e=>setOrder(e.target.value as typeof order)}>
          {Object.entries({default:zh?'默认排序':'Default order',total:t('stats.totalToken'),fresh:t('usage.uncached'),output:t('workbench.outputToken'),cache:t('usage.cacheRead'),write:t('usage.cacheWrite'),calls:t('stats.calls')}).map(([id,name])=><option key={id} value={id}>{id==='default'?'':'↓ '}{name}</option>)}
        </select>}
        <select aria-label={copy('group')} value={dimension} onChange={e => {setDimension(e.target.value as Dimension); setLimit(50)}}>
          {(Object.keys(dimensions) as Dimension[]).map(key => <option key={key} value={key}>{dimensions[key]}</option>)}
        </select>
      </div>
      <div className="report-scroll">
        <table>
          <thead><tr>{headings.map(heading => <th key={heading} scope="col">{heading}</th>)}</tr></thead>
          <tbody>{rows.slice(0,limit).map(row => <tr key={row.id}>
            <th scope="row">{dimension === 'account' && !row.id ? row.label :
              <button title={t('fees.details')} onClick={() => showLogs(row.id)}>{row.label} ›</button>}</th>
            <td>{row.calls.toLocaleString()}</td>
            {row.values.map((value, i) => <td key={i} title={value?.toLocaleString()}>{typeof value === 'string' ? value : count(value)}</td>)}
          </tr>)}</tbody>
        </table>
      </div>
      {limit < rows.length && <button className="report-link" onClick={() => setLimit(limit + 50)}>{t('fees.more')} · {limit}/{rows.length}</button>}
      <p>{tab === 'cost' ? t('fees.actualHint') : t('usage.unknown')}</p>
    </>}
    </>}
  </div>
}
