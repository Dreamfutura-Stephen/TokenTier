import type { PosterCopy } from './posterCopy'
import type { PosterData } from './posterData'
import type { Template } from './aiReport'
import { valueAmount, type PosterValue } from './posterValue.ts'

export type PosterStyle = 'mixer' | 'receipt' | 'summary' | 'habits' | 'sessions' | 'costs' | 'bill' | 'value'
export type PosterReport = Template | 'usage'
const reports: PosterReport[] = ['summary', 'usage', 'sessions', 'habits', 'costs']

export type PosterSource = {
  data: PosterData
  comparison?: PosterValue
  loadSessions?: () => NonNullable<PosterData['sessions']>
  loadCosts?: () => { costs: NonNullable<PosterData['costs']>; comparison?: PosterValue }
}

// The first design is also used for quick sharing. Never select a monetary
// design by default or silently change the report when its data is missing.
export function reportStyles(report: PosterReport, data: PosterData, comparison?: PosterValue): PosterStyle[] {
  switch (report) {
    case 'usage': return data.agents.length ? ['mixer', 'receipt'] : []
    case 'summary': return ['summary']
    case 'habits': return data.habits ? ['habits'] : []
    case 'sessions': return data.sessions ? ['sessions'] : []
    case 'costs':
      if (!data.costs) return []
      return comparison && comparison.filtered === data.filtered && comparison.listCovered === data.costs.listCovered
        ? ['costs', 'bill', 'value'] : ['costs']
  }
}

export function posterTypes({ data, loadSessions, loadCosts }: PosterSource) {
  return reports.filter(id => (id === 'sessions' && loadSessions) || (id === 'costs' && loadCosts)
    || reportStyles(id, data).length > 0)
}

// Only live reports supply loaders. Keep computed totals with this open window,
// while always resetting the selected style to the safe default on type change.
export function selectPosterReport(source: PosterSource, report: PosterReport) {
  let { data, comparison } = source
  if (report === 'sessions' && !data.sessions && source.loadSessions) {
    data = { ...data, sessions: source.loadSessions() }
  }
  if (report === 'costs' && !data.costs && source.loadCosts) {
    const loaded = source.loadCosts()
    data = { ...data, costs: loaded.costs }
    comparison = loaded.comparison
  }
  const styles = reportStyles(report, data, comparison)
  if (!styles.length) return null
  return { ...source, data, comparison, report, styles, style: styles[0] }
}

function formats(locale: string) {
  const full = new Intl.NumberFormat(locale)
  // Keep the K/M/B units used by the Chinese artwork.
  const short = new Intl.NumberFormat(locale.startsWith('zh') ? 'en' : locale,
    { notation: 'compact', maximumFractionDigits: 2 })
  const percent = new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 })
  const exact = (n: number | null) => n == null ? '—' : full.format(n)
  const compact = (n: number | null) => n == null ? '—' : short.format(n)
  const money = (amounts: Record<string, number> | undefined) => valueAmount(amounts, locale)
  function pct(n: number | null) {
    if (n == null) return '—'
    if (n > 0 && n < .1) return '<' + percent.format(.001)
    if (n > 99.9 && n < 100) return '>' + percent.format(.999)
    return percent.format(n / 100)
  }
  return { exact, compact, pct, money }
}
type Formats = ReturnType<typeof formats>
export const { exact: exactTokens, compact: compactTokens, pct: percentage } = formats('en')

function calendar({ start, end }: PosterData, locale: string) {
  // The report stores local calendar dates, not timestamps. Don't shift them when the viewer travels.
  const date = (value: string, year = true, day = true) => {
    if (locale === 'zh-CN') return !year ? value.slice(5).replace('-', '.') : !day ? value.slice(0,7).replace('-', '.') : value
    return new Intl.DateTimeFormat(locale, {
      timeZone: 'UTC', year: year ? 'numeric' : undefined, month: '2-digit', day: day ? '2-digit' : undefined,
    }).format(new Date(value + 'T00:00:00Z'))
  }
  const dates = start === end ? date(start) : date(start) + ' — ' + date(end)
  const period = start === end ? date(start, false) :
    start.slice(0,7) === end.slice(0,7) ? date(start, true, false) :
    start.slice(0,4) === end.slice(0,4) ? start.slice(0,4) : start.slice(0,4) + '–' + end.slice(0,4)
  return { dates, period }
}

export function priceCoverage({ apiCalls, billed, estimated }: NonNullable<PosterData['costs']>) {
  return apiCalls ? (billed + estimated) / apiCalls * 100 : null
}

export function listCoverage({ costs, calls, excluded }: Pick<PosterData,'costs'|'calls'|'excluded'>): number | null {
  const recorded = calls + excluded
  return costs && recorded ? costs.listCovered / recorded * 100 : null
}

function highlights(data: PosterData, copy: PosterCopy, style: PosterStyle, { exact, pct }: Formats, peakDay: number | null) {
  const { sessions, costs } = data
  const metric = (key: Parameters<PosterCopy>[0], value: number | null) => copy(key) + ' ' + exact(value)
  if (style === 'habits') return [
    copy('heatmap') + ' · ' + metric('total', data.total),
    metric('days', data.days) + ' · ' + (peakDay == null ? copy('noDaily') : metric('peakDay', peakDay)) + ' · ' + metric('calls', data.calls),
  ]
  if (style === 'sessions' && sessions) return [
    copy('sessionReview') + ' · ' + metric('sessionCount', sessions.sessions),
    sessions.sessions === 0 ? copy('noSessions') :
      metric('linked', sessions.linkedCalls) + ' · ' + metric('median', sessions.median) + ' · ' + metric('p95', sessions.p95),
  ]
  if (style === 'costs' && costs?.apiCalls === 0) return [
    copy('listCoverage') + ' ' + pct(listCoverage(data)) + ' · ' + copy('noApi'),
    metric('listCovered', costs.listCovered) + ' · ' + metric('listMissing', data.calls + data.excluded - costs.listCovered),
  ]
  if (style === 'costs' && costs) return [
    copy('coverage') + ' ' + pct(priceCoverage(costs)) + ' · ' + metric('apiCalls', costs.apiCalls),
    metric('billed', costs.billed) + ' · ' + metric('estimated', costs.estimated) + ' · ' + metric('unpriced', costs.unpriced),
  ]
}

function valueLines(value: PosterValue, copy: PosterCopy, calls: number, { exact, money }: Formats) {
  const { filtered, total, apiCost, billed, estimated, plans, equivalent, listCovered, excluded } = value
  const details = [
    copy(filtered ? 'apiCost' : 'periodCost') + ' ' + money(filtered ? apiCost : total),
    copy('equivalent') + ' ' + money(equivalent),
  ]
  const breakdown = [
    copy('apiActual') + ' ' + money(billed),
    copy('apiEstimate') + ' ' + money(estimated),
    !filtered && copy('planCost') + ' ' + money(plans),
  ].filter(Boolean).join(' · ')
  const coverage = copy('partialPrice') + ' ' + exact(listCovered) + '/' + exact(calls)
  return {
    details,
    lines: [...details, !value.trend && breakdown, coverage + ' · ' + copy('notIncluded') + ' ' + exact(excluded), copy('benchmark')],
  }
}

type Fact = [string, string]
function billReadings(value: PosterValue, copy: PosterCopy, { money, exact }: Formats) {
  const { filtered, apiCost, total, plans, billed, estimated, excluded } = value
  const headline: Fact = [copy(filtered ? 'apiCost' : 'periodCost'), money(filtered ? apiCost : total)]
  const facts: Fact[] = []
  if (!filtered) facts.push([copy('planCost'), money(plans)])
  facts.push([copy('apiActual'), money(billed)], [copy('apiEstimate'), money(estimated)])
  return { headline, facts, note: copy('notIncluded') + ' ' + exact(excluded) }
}

// The poster and caption share the same privacy settings and frozen numbers.
export function posterContent(data: PosterData, copy: PosterCopy, signature: string, hideNames: boolean,
  style: PosterStyle = 'mixer', comparison?: PosterValue) {
  const format = formats(copy.locale)
  const { exact, pct } = format
  const name = signature.trim().replace(/[\p{Cc}\p{Bidi_Control}]/gu, '')
  const agents = data.agents.length ? data.agents.map((agent, i) => ({
    ...agent,
    name: agent.other ? copy('other') : hideNames || agent.name === 'Agent ' + (i + 1) ? copy('agent') + ' ' + (i + 1) : agent.name,
    percent: agent.total / data.total * 100,
  })) : [{ ...data, name:copy('sum'), other:false, percent:100 }]
  const { dates, period } = calendar(data, copy.locale)
  const value = (style === 'value' || style === 'bill') && comparison?.filtered === data.filtered ? comparison : undefined
  const prices = style === 'value' && value ? valueLines(value, copy, data.calls + data.excluded, format) : undefined
  const bill = style === 'bill' && value ? billReadings(value, copy, format) : undefined
  const peakDay = style === 'habits' && data.dailyTokens?.length
    ? data.dailyTokens.reduce<number>((peak, n) => Math.max(peak, n ?? 0), 0) : null
  const details = bill ? [
    bill.headline.join(' '),
    [...bill.facts.map(row => row.join(' ')), bill.note].join(' · '),
  ] : prices?.details ?? highlights(data, copy, style, format, peakDay)
  const classic = style === 'mixer' || style === 'receipt'
  const basis = style === 'costs' && data.costs?.apiCalls === 0
    ? copy('recorded') + ' ' + exact(data.calls + data.excluded)
    : copy(details && style !== 'habits' ? 'recorded' : 'metered')
  const scope = [basis, data.filtered && copy(value ? 'sharedPlanNote' : 'filtered')].filter(Boolean).join(' · ')
  const base = { ...data, ...format, agents, name, dates, period, scope, details, copy, ...(value && { value }) }
  const lines = prices?.lines ?? details ?? [
    copy('total') + ' ' + exact(data.total) + ' · ' + copy('days') + ' ' + exact(data.days),
    !classic && copy('calls') + ' ' + exact(data.calls) + ' · ' + copy('output') + ' ' + exact(data.output),
    data.share != null && copy('cacheRatio') + ' ' + pct(data.share),
    classic && data.agents.length>0 && agents.map(a => a.name + ' ' + pct(a.percent)).join(' · '),
  ]
  const caption = [
    [name, dates].filter(Boolean).join(' · '),
    ...lines,
    scope + '  #TokenTier',
  ].filter(Boolean).join('\n')
  return { ...base, bill, peakDay, caption }
}

export type PosterContent = ReturnType<typeof posterContent>
