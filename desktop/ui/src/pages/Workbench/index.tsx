import SourceAccess from '../../components/SourceAccess'
import UsageCalendar from '../../components/UsageCalendar'
import UsagePoster from '../Stats/UsagePoster'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { useGatewayStore } from '../../stores/gatewayStore'
import { type LogScope, useAppStore } from '../../stores/appStore'
import UsageStatus from '../../lib/UsageStatus'
import { usePricingConfig } from '../../stores/pricingStore'
import { billingDisplay } from '../../lib/billingDisplay'
import { invoke } from '../../lib/tauri'
import { logsForRange, useUsageLogs, type RequestLog } from '../../lib/usage'
import { modelColorOrder, modelStack, rankingData, seriesColor } from './rankingData'
import { useUsageSeries } from '../../lib/useUsageSeries'
import type { UsageSeries } from '../../lib/usageSeries'
import { monthlyUsage, tokenBreakdown } from '../../lib/usageMetrics'
import OverviewTrend from './OverviewTrend'
import { priceText } from './rankingData'
import './dashboard.css'
import './charts.css'

const BillingOverview = lazy(() => import('../../components/BillingOverview').then(m => ({ default: m.BillingOverview })))

type DateRange = {
  start: string
  end: string
}

type ChartView = 'io' | 'total' | 'cache'
type ChartGranularity = 'hour' | 'day' | 'month'
type RefreshStatus = 'idle' | 'refreshing' | 'success' | 'failure'

type UsagePoint = {
  logs: RequestLog[]
  date?: Date
  label: string
  input: number | null
  output: number | null
  total: number
}

type RangeChoice = 'today' | 'last7' | 'last30' | 'all' | DateRange
const quickRanges = ['today', 'last7', 'last30', 'all'] as const

type PresetRange = {
  key: string
  label: string
  range: DateRange
}

const WORKBENCH_REFRESH_INTERVAL_MS = 10 * 60 * 1000
const WORKBENCH_REFRESH_SPIN_MIN_MS = 820
const WORKBENCH_REFRESH_RESULT_MS = 960
const toDateInputValue = (date: Date) => {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${year}-${month}-${day}`
}

const addDays = (date: Date, days: number) => {
  const next = new Date(date)
  next.setDate(next.getDate() + days)
  return next
}

const getDateLocale = (language: string) => language === 'zh-tw' ? 'zh-Hant' : language

const formatSlashDate = (value: string) => {
  const [year, month, day] = value.split('-')
  if (!year || !month || !day) return value
  return `${year}/${month}/${day}`
}

const formatDateLabel = (value: string, language: string) => {
  const date = parseDateValue(value)
  if (Number.isNaN(date.getTime())) return value
  return new Intl.DateTimeFormat(getDateLocale(language), {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  }).format(date)
}

const formatRangeLabel = (range: DateRange, language: string) => {
  if (range.start === range.end) return formatDateLabel(range.start, language)
  if (language.startsWith('zh') && range.start.slice(0,4) === range.end.slice(0,4)) {
    return formatDateLabel(range.start, language) + ' – ' + formatDayMonthLabel(parseDateValue(range.end), language)
  }
  return new Intl.DateTimeFormat(getDateLocale(language), { year: 'numeric', month: 'short', day: 'numeric' })
    .formatRange(parseDateValue(range.start), parseDateValue(range.end))
}

const parseDateValue = (value: string) => new Date(`${value}T00:00:00`)

const sameMonth = (a: Date, b: Date) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth()

const formatMonthTitle = (date: Date, language: string) => new Intl.DateTimeFormat(getDateLocale(language), {
  year: 'numeric',
  month: 'long',
}).format(date)

const formatDayMonthLabel = (date: Date, language: string) => new Intl.DateTimeFormat(getDateLocale(language), {
  month: 'short',
  day: 'numeric',
}).format(date)

const getWeekdayLabels = (language: string) => {
  const locale = getDateLocale(language)
  const sunday = new Date('2026-06-07T00:00:00')
  return Array.from({ length: 7 }, (_, index) => (
    new Intl.DateTimeFormat(locale, { weekday: 'short' }).format(addDays(sunday, index))
  ))
}

const getMonthMatrix = (month: Date) => {
  const first = new Date(month.getFullYear(), month.getMonth(), 1)
  const gridStart = addDays(first, -first.getDay())
  return Array.from({ length: 42 }, (_, index) => addDays(gridStart, index))
}

const normalizeRange = (range: DateRange): DateRange => {
  if (parseDateValue(range.start).getTime() <= parseDateValue(range.end).getTime()) return range
  return { start: range.end, end: range.start }
}

const getPresetRanges = (t: TFunction, today: string, first: string): PresetRange[] => {
  const now = parseDateValue(today)
  const yesterday = toDateInputValue(addDays(now, -1))
  return [
    { key: 'today', label: t('workbench.presetToday'), range: { start: today, end: today } },
    { key: 'yesterday', label: t('workbench.presetYesterday'), range: { start: yesterday, end: yesterday } },
    { key: 'last7', label: t('workbench.presetLast7'), range: { start: toDateInputValue(addDays(now, -6)), end: today } },
    { key: 'last30', label: t('workbench.presetLast30'), range: { start: toDateInputValue(addDays(now, -29)), end: today } },
    { key: 'all', label: t('dashboard.allTime'), range: { start: first, end: today } },
    { key: 'month', label: t('workbench.presetMonth'), range: { start: toDateInputValue(new Date(now.getFullYear(), now.getMonth(), 1)), end: today } },
    { key: 'sixMonths', label: t('workbench.lastSixMonths'), range: { start: toDateInputValue(new Date(now.getFullYear(), now.getMonth() - 5, 1)), end: today } },
  ]
}

const formatCompactNumber = (value: number) => {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(2)}M`
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`
  return String(value)
}

function usagePointsForRange(range: DateRange, logs: RequestLog[], granularity: ChartGranularity, view: ChartView) {
  const start = parseDateValue(range.start)
  const end = parseDateValue(range.end)
  const hourly = granularity === 'hour'
  if (granularity === 'month') {
    return monthlyUsage(logs, start, end).map(month => ({
      date: month.date, label: toDateInputValue(month.date).slice(0, 7), logs: month.logs,
      total: month.total, input: view === 'cache' ? month.cache : month.fresh,
      output: view === 'cache' ? month.write : month.output,
    }))
  }
  const points = new Map<string, UsagePoint>()
  if (hourly) {
    const lastHour = range.start === toDateInputValue(new Date()) ? new Date().getHours() : 23
    for (let hour = 0; hour <= lastHour; hour++) {
      const label = String(hour).padStart(2, '0')
      points.set(label, { label, input: null, output: null, total: 0, logs: [] })
    }
  } else {
    for (let date = start; date <= end; date = addDays(date, 1)) {
      const label = toDateInputValue(date)
      points.set(label, { date, label, input: null, output: null, total: 0, logs: [] })
    }
  }
  for (const log of logsForRange(logs, start, end)) {
    const date = new Date(log.timestampSecs * 1000)
    const key = hourly ? String(date.getHours()).padStart(2, '0') : toDateInputValue(date)
    const point = points.get(key)
    if (!point) continue
    point.logs.push(log)
    if (log.usageAvailable === false) continue
    point.total += log.totalTokens
    const input = view === 'cache' ? log.cacheReadTokens : log.promptTokens
    const output = view === 'cache' ? log.cacheWriteTokens : log.completionTokens
    if (input != null) point.input = (point.input ?? 0) + input
    if (output != null) point.output = (point.output ?? 0) + output
  }
  return Array.from(points.values())
}

function niceScaleTop(value: number) {
  const step = Math.max(1, 10 ** Math.floor(Math.log10(value / 4)))
  return Math.ceil(value / (step * 4)) * step * 4
}

export function UsageChart({
  series,
  onRecords,
  logContext,
  view,
  range,
  logs,
  granularity,
}: {
  range: DateRange
  logs: RequestLog[]
  view: ChartView
  series: UsageSeries
  granularity: ChartGranularity
  logContext?: Pick<LogScope, 'source' | 'model' | 'billing' | 'agent' | 'plan'>
  onRecords?: (logs: RequestLog[]) => void
}) {
  const { t, i18n } = useTranslation()
  const [hover, setHover] = useState<{ key: string; label: string; left: number; top: number } | null>(null)
  const openLogs = useAppStore(state => state.openLogs)
  const points = useMemo(() => usagePointsForRange(range, logs, granularity, view), [range, logs, granularity, view])
  const monthly = granularity === 'month'
  const config = usePricingConfig()
  const costs = useMemo(() => monthly ? points.map(point => billingDisplay(point.logs, config)) : [], [monthly, points, config])
  const hasCosts = costs.some(cost => cost.apiCount > 0)
  const activeCost = hover && monthly ? costs[points.findIndex(point => point.label === hover.key)] : undefined
  const active = points.find(point => point.label === hover?.key)
  const colors = useMemo(() => modelColorOrder(logs, series.modelKey), [logs, series])
  const stacks = useMemo(() => points.map(point => modelStack(
    rankingData(point.logs, 'model', 'tokens', config, series), colors, ''
  )), [points, config, colors, series])
  const calls = active ? stacks[points.indexOf(active)].rows : []
  const hourly = granularity === 'hour'
  const first = t(view === 'cache' ? 'usage.cacheRead' : 'usage.uncached')
  const second = t(view === 'cache' ? 'usage.cacheWrite' : 'workbench.outputToken')
  const hasTotalOnly = (point: UsagePoint) => view === 'total' || (view === 'io' && point.total > 0 && point.input == null && point.output == null)
  const max = points.reduce((largest, point) => Math.max(largest,
    hasTotalOnly(point) ? point.total : 0, point.input ?? 0, point.output ?? 0), 0)
  if (max === 0 && !(monthly && points.some(point => point.logs.length))) {
    return <p className="overview-empty">{t('common.noData')}</p>
  }
  const scaleTop = niceScaleTop(max || 1)
  const scaleValues = [scaleTop, scaleTop * 0.75, scaleTop * 0.5, scaleTop * 0.25, 0]

  const showTooltip = (target: HTMLElement, point: UsagePoint, label: string) => {
    const chart = target.closest('.workbench-usage-chart')
    if (!(chart instanceof HTMLElement)) return
    const chartRect = chart.getBoundingClientRect()
    const barRect = target.getBoundingClientRect()
    const width = Math.min(418, chartRect.width)
    const center = barRect.left + barRect.width / 2 - chartRect.left
    const offset = Math.min(20, barRect.width / 2)
    const left = center < chartRect.width / 2 ? center + offset : center - width - offset
    const mid = chartRect.top + chartRect.height / 2
    const inset = Math.min(155, window.innerHeight / 2)
    setHover({
      key: point.label, label,
      left: Math.max(0, Math.min(left, chartRect.width - width)),
      top: Math.max(inset, Math.min(mid, window.innerHeight - inset)) - chartRect.top,
    })
  }

  const openRecords = (point: UsagePoint) => {
    if (!point.logs.length) return
    setHover(null)
    if (onRecords) return onRecords(point.logs)
    const timestamp = point.logs[0].timestampSecs
    const date = new Date(timestamp * 1000)
    const day = toDateInputValue(date)
    if (hourly) return openLogs({ ...logContext, ...range, bucket: timestamp })
    if (!monthly) return openLogs({ ...logContext, start: day, end: day })
    const first = day.slice(0, 7) + '-01'
    const last = toDateInputValue(new Date(date.getFullYear(), date.getMonth() + 1, 0))
    openLogs({ ...logContext, start: first > range.start ? first : range.start, end: last < range.end ? last : range.end })
  }

  return (
    <div className={`workbench-usage-chart${hourly ? ' is-hourly' : monthly ? ' is-monthly' : ''}`} onMouseLeave={() => setHover(null)} role="group" aria-label={monthly ? t('workbench.usageTrend') + ' · ' + t('workbench.byMonth') : hourly ? t('workbench.hourlyUsageAria') : t('workbench.dailyUsageAria')}>
      <div className="workbench-chart-scale">
        {scaleValues.map((value) => (
          <span key={value}>{formatCompactNumber(value).replace(/\.0+(?=[KM]$)/, '')}</span>
        ))}
      </div>
      <div
        className="workbench-bar-stage"
        onScroll={() => setHover(null)}
      >
        {points.map((point, index) => {
          const label = monthly ? point.label : point.date ? formatDayMonthLabel(point.date, i18n.language) : point.label
          const tooltipLabel = hourly ? t('workbench.hourLabel', { hour: point.label }) : label
          const height = (value: number | null) => `${((value ?? 0) / scaleTop) * 100}%`
          return (
            <div className="workbench-bar-group" key={point.label}>
              <div
                className="workbench-bars-pair"
                tabIndex={point.logs.length ? 0 : undefined}
                role={point.logs.length ? 'button' : 'img'}
                onClick={() => openRecords(point)}
                onKeyDown={event => {
                  if (event.key === 'Escape') setHover(null)
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    openRecords(point)
                  }
                }}
                aria-label={`${tooltipLabel} · ${t('stats.calls')} ${point.logs.length} · ${first} ${point.input ?? '—'} · ${second} ${point.output ?? '—'} · ${t('workbench.total')} ${point.total}`}
                onMouseEnter={(event) => showTooltip(event.currentTarget, point, tooltipLabel)}
                onFocus={(event) => showTooltip(event.currentTarget, point, tooltipLabel)}
                onBlur={() => setHover(null)}
              >
                {hasTotalOnly(point) ? (
                  <i className="usage-stack" style={{ height: height(point.total) }}>
                    {stacks[index].rows.map(row => row.share != null && row.share > 0 &&
                      <i key={row.id} style={{ flexGrow: row.share * 100, background: seriesColor(row.index) }} />)}
                  </i>
                ) : (
                  <>
                    <i className="input" style={{ height: height(point.input) }} />
                    <i className="output" style={{ height: height(point.output) }} />
                  </>
                )}
              </div>
              <span>{label}{hasCosts && <small title={costs[index].text}>{costs[index].estimated > 0 && '≈ '}{costs[index].text}</small>}</span>
            </div>
          )
        })}
      </div>
      <div className="workbench-chart-legend">
        {view !== 'total' && <span><i className="input" /> {first}</span>}
        {view !== 'total' && <span><i className="output" /> {second}</span>}
        {points.some(hasTotalOnly) && [...colors].map(([id,index]) =>
          <span key={id} title={series.label(id)}><i style={{ background: seriesColor(index) }} />{series.caption(id)}</span>)}
      </div>
      {hover && active && (
        <div className="workbench-chart-tooltip is-visible" data-scroll={calls.length > 4} data-stack={view === 'total'} role="tooltip" style={{ left: hover.left, top: hover.top }}>
          <strong>{hover.label} · {t('stats.requestCount', { count: active.logs.length })}</strong>
          <span><i className="input" /> {first} <b>{active.input?.toLocaleString() ?? '—'}</b></span>
          <span><i className="output" /> {second} <b>{active.output?.toLocaleString() ?? '—'}</b></span>
          <span><i className="total" /> {t('stats.totalToken')} <b>{active.total.toLocaleString()}</b></span>
          {activeCost && activeCost.equivalentCount > 0 && (
            <span className="month-cost"><i />{t('fees.equivalent')} · {activeCost.equivalentCount}/{active.logs.length}<b>{activeCost.equivalentText}</b></span>
          )}
          {activeCost && activeCost.apiCount > 0 && (
            <span className="month-cost"><i />{t('fees.' + activeCost.basis)} · {t('fees.priced')} {activeCost.coverage}<b>{activeCost.text}</b></span>
          )}
          {calls.length > 0 && <>
            <div className="call-grid call-head"><div>{t('workbench.model')} · {t('logs.plan')}</div><div>{t('stats.calls')}</div><div>{t('dashboard.share')}</div><div>Token</div></div>
            <div className="call-rows">
              {calls.map(row => {
                const item = series.models.get(row.id)!
                return <div className="call-grid" key={row.id}>
                  <div><i style={{ background: seriesColor(row.index) }} />{item.model}<small>{series.detail(row.id)}</small></div>
                  <div>{row.calls.toLocaleString()}</div>
                  <div>{row.share == null ? '—' : row.share > 0 && row.share < .001 ? '<0.1%' : (row.share * 100).toFixed(1) + '%'}</div>
                  <div>{row.value?.toLocaleString() ?? '—'}</div>
                </div>
              })}
            </div>
            <small>{t('stats.openCalls')}</small>
          </>}
        </div>
      )}
    </div>
  )
}

function WorkbenchHeaderActions({
  dateRange, choice, presets, onDateRangeChange,
}: {
  dateRange: DateRange
  choice: RangeChoice
  presets: PresetRange[]
  onDateRangeChange: (range: RangeChoice) => void
}) {
  const { t, i18n } = useTranslation()
  const [open, setOpen] = useState(false)
  const [draftRange, setDraftRange] = useState<DateRange>(dateRange)
  const [activeField, setActiveField] = useState<'start' | 'end'>('start')
  const [currentMonth, setCurrentMonth] = useState(() => parseDateValue(dateRange.end))
  const popoverRef = useRef<HTMLDivElement>(null)
  const today = toDateInputValue(new Date())
  const todayDate = parseDateValue(today)

  useEffect(() => {
    const handler = (event: MouseEvent) => {
      if (!popoverRef.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', handler)
    return () => document.removeEventListener('mousedown', handler)
  }, [])

  const openDatePicker = () => {
    setDraftRange(dateRange)
    setActiveField('start')
    setCurrentMonth(parseDateValue(dateRange.end))
    setOpen(true)
  }

  const setPreset = (range: DateRange) => {
    const next = normalizeRange(range)
    setDraftRange(next)
    setCurrentMonth(parseDateValue(next.end))
    setActiveField('end')
  }

  const triggerLabel = typeof choice === 'string' ? t('workbench.presetCustom') : formatRangeLabel(dateRange, i18n.language)
  const weekdayLabels = getWeekdayLabels(i18n.language)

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
    const next = normalizeRange(draftRange)
    onDateRangeChange(next.start === today && next.end === today ? 'today' : next)
    setOpen(false)
  }

  return (
    <div className="workbench-date-control" ref={popoverRef}>
      <div className="range-choices" role="group" aria-label={t('workbench.datePickerTitle')}>
        {quickRanges.map(key => <button key={key} aria-pressed={choice === key}
          onClick={() => { setOpen(false); onDateRangeChange(key) }}>
          {presets.find(p => p.key === key)?.label}
        </button>)}
      </div>
      <button
        type="button"
        className="workbench-date-button"
        title={triggerLabel}
        aria-expanded={open}
        aria-label={triggerLabel}
        onClick={() => {
          if (open) {
            setOpen(false)
            return
          }
          openDatePicker()
        }}
      >
        <span className="material-symbols-outlined" aria-hidden="true">calendar_month</span>
        {typeof choice !== 'string' && triggerLabel}
      </button>
      {open && (
        <div className="workbench-date-popover">
          <div className="workbench-date-popover-head">
            <strong>{t('workbench.datePickerTitle')}</strong>
            <span>{t('workbench.selectedDates')}</span>
          </div>

          <div className="workbench-date-presets">
            {presets.filter(preset => preset.key !== 'all').map((preset) => (
              <button
                type="button"
                key={preset.key}
                className={draftRange.start === preset.range.start && draftRange.end === preset.range.end ? 'is-active' : undefined}
                onClick={() => setPreset(preset.range)}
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
                <span>{field === 'start' ? t('workbench.startDate') : t('workbench.endDate')}</span>
                <strong>{formatSlashDate(draftRange[field])}</strong>
              </button>
            ))}
          </div>

          <div className="workbench-calendar">
            <div className="workbench-calendar-head">
              <button type="button" onClick={() => setCurrentMonth((value) => new Date(value.getFullYear(), value.getMonth() - 1, 1))}>
                <span className="material-symbols-outlined">chevron_left</span>
              </button>
              <strong>{formatMonthTitle(currentMonth, i18n.language)}</strong>
              <button
                type="button"
                disabled={sameMonth(currentMonth, todayDate)}
                onClick={() => setCurrentMonth((value) => new Date(value.getFullYear(), value.getMonth() + 1, 1))}
              >
                <span className="material-symbols-outlined">chevron_right</span>
              </button>
            </div>
            <div className="workbench-calendar-week">
              {weekdayLabels.map((day) => <span key={day}>{day}</span>)}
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
            <span>{formatRangeLabel(draftRange, i18n.language)}</span>
            <button type="button" onClick={applyDraft}>{t('workbench.apply')}</button>
          </div>
        </div>
      )}
    </div>
  )
}

export default function Workbench() {
  const { t } = useTranslation()
  const refreshInFlightRef = useRef(false)
  const refreshFeedbackTimerRef = useRef<number | null>(null)
  const [currentTime, setCurrentTime] = useState(() => new Date())
  const today = toDateInputValue(currentTime)
  const [choice, setChoice] = useState<RangeChoice>('today')
  const [view, selectView] = useState<'usage' | 'quota'>('usage')
  const [quotaOpened, setQuotaOpened] = useState(false)
  function setView(next: 'usage' | 'quota') {
    if (next === 'quota') setQuotaOpened(true)
    selectView(next)
  }
  const setPage = useAppStore(state => state.setPage)
  const [revision, setRevision] = useState(0)
  const localUsage = useUsageLogs(revision, view === 'quota')
  const pricing = usePricingConfig()
  const openLogs = useAppStore(state => state.openLogs)
  const requestLogs = localUsage.logs
  const first = useMemo(() => toDateInputValue(new Date(requestLogs.reduce((min, log) =>
    Math.min(min, log.timestampSecs * 1000), parseDateValue(today).getTime()))), [requestLogs, today])
  const presets = useMemo(() => getPresetRanges(t, today, first), [t, today, first])
  const dateRange = typeof choice === 'string' ? presets.find(p => p.key === choice)!.range : choice
  const todayLogs = useMemo(() => logsForRange(requestLogs, parseDateValue(today), parseDateValue(today)), [requestLogs, today])
  const [refreshStatus, setRefreshStatus] = useState<RefreshStatus>('idle')
  const channels = useGatewayStore((state) => state.channels)
  const loadChannels = useGatewayStore((state) => state.loadChannels)
  const filtered = useMemo(() => choice === 'today' ? todayLogs :
    logsForRange(requestLogs, parseDateValue(dateRange.start), parseDateValue(dateRange.end)), [requestLogs, dateRange, todayLogs, choice])

  const breakdown = useUsageSeries(filtered)
  const refreshData = useCallback(async ({ showSuccess = false, quota = false } = {}) => {
    if (refreshInFlightRef.current) return
    refreshInFlightRef.current = true
    if (refreshFeedbackTimerRef.current !== null) {
      window.clearTimeout(refreshFeedbackTimerRef.current)
      refreshFeedbackTimerRef.current = null
    }
    setRefreshStatus('refreshing')
    const spinTimer = showSuccess ? new Promise((resolve) => window.setTimeout(resolve, WORKBENCH_REFRESH_SPIN_MIN_MS)) : null
    try {
      const results = await Promise.allSettled([loadChannels(), quota && invoke('refresh_local_quota'), spinTimer])
      if (results.some(result => result.status === 'rejected')) throw new Error('Refresh failed')
      if (showSuccess) {
        setRefreshStatus('success')
        refreshFeedbackTimerRef.current = window.setTimeout(() => {
          setRefreshStatus('idle')
          refreshFeedbackTimerRef.current = null
        }, WORKBENCH_REFRESH_RESULT_MS)
      } else {
        setRefreshStatus('idle')
      }
    } catch (error) {
      console.warn('[workbench] refresh failed', error)
      if (showSuccess) {
        if (spinTimer) await spinTimer
        setRefreshStatus('failure')
        refreshFeedbackTimerRef.current = window.setTimeout(() => {
          setRefreshStatus('idle')
          refreshFeedbackTimerRef.current = null
        }, WORKBENCH_REFRESH_RESULT_MS)
      } else {
        setRefreshStatus('idle')
      }
    } finally {
      if (showSuccess) {
        setCurrentTime(new Date())
        setRevision(n => n + 1)
      }
      refreshInFlightRef.current = false
    }
  }, [loadChannels])

  useEffect(() => {
    const initialRefreshTimer = window.setTimeout(() => {
      void refreshData()
    }, 0)
    const refreshTimer = window.setInterval(() => {
      void refreshData()
    }, WORKBENCH_REFRESH_INTERVAL_MS)

    return () => {
      window.clearTimeout(initialRefreshTimer)
      window.clearInterval(refreshTimer)
      if (refreshFeedbackTimerRef.current !== null) {
        window.clearTimeout(refreshFeedbackTimerRef.current)
      }
    }
  }, [refreshData])

  useEffect(() => {
    const timer = window.setInterval(() => {
      setCurrentTime(new Date())
    }, 60 * 1000)
    return () => window.clearInterval(timer)
  }, [])

  return (
    <div className="dashboard-frame">
      <div className="workbench-shell">
        <header className="dashboard-header">
          <h1>{t('workbench.title')}</h1>
          <div className="dashboard-tabs" role="tablist" aria-label={t('workbench.title')}>
            {(['usage', 'quota'] as const).map(key => <button type="button" role="tab" key={key}
              id={'tab-' + key} aria-controls={'panel-' + key} aria-selected={view === key}
              tabIndex={view === key ? 0 : -1} onClick={() => setView(key)}
              onKeyDown={event => {
                if (!['ArrowRight','ArrowLeft','Home','End'].includes(event.key)) return
                event.preventDefault()
                const next = event.key === 'Home' ? 'usage' : event.key === 'End' ? 'quota' : key === 'usage' ? 'quota' : 'usage'
                setView(next)
                document.getElementById('tab-' + next)?.focus()
              }}>{t('dashboard.' + key + 'Tab')}</button>)}
          </div>
          {(view === 'usage' ? localUsage.usageAllowed : localUsage.quotaAllowed) && <div className="dashboard-tools">
            {view === 'usage' ? <>
              <button className="overview-details" onClick={() => openLogs({ ...dateRange, source: 'local' })}>{t('fees.details')} ↗</button>
              <WorkbenchHeaderActions dateRange={dateRange} choice={choice} presets={presets} onDateRangeChange={setChoice} />
              <UsagePoster report="usage" logs={filtered} range={dateRange} scanning={localUsage.scanning}
                sessions pricing={{config:pricing,channels:localUsage.localChannels}}/>
            </> : <button className="overview-details" onClick={() => setPage('providers')}>{t('nav.providers')} ↗</button>}
            <button className="dashboard-refresh" disabled={refreshStatus === 'refreshing'} title={t('common.refresh')} onClick={() => void refreshData({ showSuccess: true, quota: view === 'quota' && localUsage.quotaAllowed })}>
              <span className={'material-symbols-outlined' + (refreshStatus === 'refreshing' ? ' animate-spin' : '')}>{refreshStatus === 'success' ? 'check' : refreshStatus === 'failure' ? 'error' : 'refresh'}</span>
            </button>
          </div>}
        </header>
        <div role="tabpanel" id="panel-usage" aria-labelledby="tab-usage" hidden={view !== 'usage'}>
          {!localUsage.usageAllowed ? <SourceAccess /> : <>
          <Summary logs={filtered} all={requestLogs} range={dateRange} />
          <OverviewTrend breakdown={breakdown} logs={filtered} range={dateRange}
            calendar={<UsageCalendar logs={requestLogs} end={dateRange.end} />} />
          {(!filtered.length || localUsage.warnings.length > 0) && <UsageStatus {...localUsage} />}</>}
        </div>
        <div role="tabpanel" id="panel-quota" aria-labelledby="tab-quota" hidden={view !== 'quota'}>
          {!localUsage.quotaAllowed ? <SourceAccess quota /> : quotaOpened && <Suspense fallback={<p>{t('common.loading')}</p>}>
            <BillingOverview allLogs={requestLogs} failed={localUsage.quotaFailed} snapshot={localUsage.localChannels}
              channels={channels} now={Math.max(currentTime.getTime() / 1000, localUsage.observedAt, localUsage.receivedAt ?? 0)} logs={todayLogs} />
          </Suspense>}
        </div>
      </div>
    </div>
  )
}

const shortTotal = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 2 })

function Summary({ logs, all, range }: { logs: RequestLog[]; all: RequestLog[]; range: DateRange }) {
  const { t } = useTranslation()
  const config = usePricingConfig()
  const metrics = useMemo(() => {
    const start = parseDateValue(range.start)
    const days = Math.round((parseDateValue(range.end).getTime() - start.getTime()) / 86400000) + 1
    return {
      tokens: tokenBreakdown(logs), metered: logs.some(r => r.usageAvailable !== false),
      cost: billingDisplay(logs, config, 8),
      previousCalls: logsForRange(all, addDays(start, -days), addDays(start, -1)).length,
    }
  }, [logs, all, range, config])
  function delta(value: number | null, before: number | null) {
    if (value == null || !before) return null
    const change = (value / before - 1) * 100
    return <small>{t('dashboard.previous')} {change > 0 ? '+' : ''}{change.toFixed(1)}%</small>
  }
  const { tokens, cost, metered, previousCalls } = metrics
  const format = (n: number | null) => n == null ? '—' : shortTotal.format(n)
  const coverage = cost.actualCount < cost.apiCount ? t('fees.priced') + ' ' + cost.actualCount + '/' + cost.apiCount : ''
  return <dl className="overview-summary">
    <div><dt>{t('stats.totalToken')}</dt>
      <dd title={metered ? tokens.total.toLocaleString() : undefined}>{format(metered ? tokens.total : null)}</dd>
      <small>{t('usage.uncached')} {format(tokens.fresh)} · {t('dashboard.output')} {format(tokens.output)}</small></div>
    <div><dt>{t('stats.calls')}</dt><dd>{logs.length.toLocaleString()}</dd>
      {delta(logs.length, previousCalls) ?? <small>{t('workbench.model')} {new Set(logs.map(row => row.model)).size}</small>}</div>
    <div title={t('fees.actualHint')}>
      <dt>{t('fees.actual')} {coverage && <small>{coverage}</small>}</dt>
      <dd className={Object.keys(cost.actualAmounts).length > 1 ? 'multi' : ''}>{priceText(cost.actualAmounts)}</dd>
      <small title={t('fees.equivalentHint')}>{t('fees.equivalent')} {cost.equivalentCount ? priceText(cost.equivalentAmounts) : logs.length ? t('fees.unpriced') : '—'}
        {cost.equivalentCount > 0 && cost.equivalentCount < logs.length && ` (${cost.equivalentCount}/${logs.length})`}</small></div>
    <div><dt>{t('dashboard.cacheRate')}</dt>
      <dd>{tokens.share == null ? '—' : tokens.share.toFixed(2) + '%'}</dd>
      <small>{t('usage.cacheRead')} {format(tokens.cache)} · {t('usage.cacheWrite')} {format(tokens.write)}</small></div>
  </dl>
}
