import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { usageCalendar } from '../lib/usageCalendar'
import type { RequestLog } from '../lib/usageMetrics'
import { useAppStore, type LogScope } from '../stores/appStore'
import './UsageCalendar.css'

type Props = {
  logs: RequestLog[]
  end: string
  start?: string
  context?: Pick<LogScope, 'source' | 'model' | 'billing' | 'agent' | 'plan'>
}

export default function UsageCalendar({logs, start, end, context}: Props) {
  const { t, i18n } = useTranslation()
  const openLogs = useAppStore(s => s.openLogs)
  const [hover, setHover] = useState<number>()
  const { days, weeks, first } = useMemo(() => usageCalendar(logs, end, start), [logs, start, end])
  const locale = i18n.language
  const weekday = new Intl.DateTimeFormat(locale, {weekday:'short'})
  const month = new Intl.DateTimeFormat(locale, {month:'short'})
  const compact = weeks <= 9
  const labels = days.flatMap((day,i) => {
    if (day.outside) return []
    const col = Math.floor(i/7)
    const date = new Date(day.iso + 'T12:00:00')
    if (compact) {
      if (i % 7 && day.iso !== first) return []
      return [{col, label: date.toLocaleDateString(locale,{month:'numeric',day:'numeric'})}]
    }
    if (day.iso !== first && date.getDate() !== 1) return []
    return [{col, label:month.format(date)}]
  })
  const describe = (i: number) => {
    const day = days[i]
    return [day.iso, (day.tokens?.toLocaleString(locale) ?? '—') + ' Token', t('stats.calls') + ' ' + day.calls.toLocaleString(locale)].join(' · ')
  }
  return <section className={compact ? 'usage-calendar is-compact' : 'usage-calendar'}>
    <header>
      <h2>{t('stats.usageHeatmap')}</h2>
      {!start && <span title={first + ' – ' + end}>{t('workbench.lastSixMonths')}</span>}
      <div className="calendar-key">{t('stats.less')}
        {[0,1,2,3,4].map(level => <i key={level} data-level={level} />)}
        {t('stats.more')}
      </div>
    </header>
    <div className="calendar-content">
      <div className="calendar-days">{[0,2,4,6].map(i =>
        <span key={i} style={{gridRow:i+1}}>{weekday.format(new Date(2024,0,1+i))}</span>)}</div>
      <div className="calendar-scroll">
        <div className="calendar-grid" style={{gridTemplateColumns:'repeat(' + weeks + ',minmax(0,1fr))', minWidth:weeks*(compact ? 42 : 11)}}>
          {labels.map(({col,label},i) => labels[i+1]?.col - col < 3 && !compact ? null :
            <span key={col} style={{gridRow:1,gridColumn:col+1}}>{label}</span>)}
          {days.map((d,i) => d.outside ? null : <button key={d.iso} data-level={d.level}
            className={d.tokens == null ? 'unknown' : undefined}
            style={{gridColumn:Math.floor(i/7)+1, gridRow:2+i%7}}
            aria-label={describe(i)} aria-disabled={!d.calls} tabIndex={d.calls ? 0 : -1}
            onFocus={() => setHover(i)} onBlur={() => setHover(undefined)}
            onMouseEnter={() => setHover(i)} onMouseLeave={() => setHover(undefined)}
            onKeyDown={e => { if (e.key === 'Escape') setHover(undefined) }}
            onClick={() => d.calls && openLogs({source:'local',...context,start:d.iso,end:d.iso})} />)}
        </div>
      </div>
      {hover != null && days[hover] && <div className="calendar-tooltip" role="tooltip"
        style={{bottom: ((7-hover%7)/7*100)+'%'}}>{describe(hover)}</div>}
    </div>
  </section>
}
