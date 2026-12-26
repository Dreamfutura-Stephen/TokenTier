import { useMemo, useState } from 'react'
import type { Point } from '../../lib/quotaHistory'
import { quotaPaths } from './quotaPaths'

type Series = { id: string; label: string; unit: string; color: string; period: { points: Point[] } }

function plotData(rows: Series[], cumulative?: boolean) {
  const times = new Set<number>()
  const percent = rows[0]?.unit === '%'
  let low = 0, high = percent ? 100 : 0
  for (const row of rows) {
    for (const [at, value] of row.period.points) {
      times.add(at)
      low = Math.min(low, value)
      high = Math.max(high, value)
    }
  }
  if (low === high) high++
  const ticks = [...times].sort((a,b) => a - b)
  const start = ticks[0], end = ticks[ticks.length - 1]
  const x = (time: number) => end === start ? 50 : (time - start) / (end - start) * 100
  const y = (value: number) => (high - value) / (high - low) * 100
  const lines = rows.map(row => {
    const values = new Map(row.period.points.map(([at, value]) => [at, value]))
    return { ...row, ...quotaPaths(row.period.points, percent, x, y, cumulative), values }
  })
  return { lines, ticks, start, end, x, y, low, high }
}

function nearest(ticks: number[], target: number) {
  let lo = 0, hi = ticks.length - 1
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (ticks[mid] < target) lo = mid + 1
    else hi = mid
  }
  return lo && target - ticks[lo - 1] < ticks[lo] - target ? lo - 1 : lo
}

export default function QuotaTrend({ rows, locale, time, cumulative }: {
  rows: Series[]; locale: string; cumulative?: boolean; time: (t: number) => string
}) {
  const [cursor, setCursor] = useState<number>()
  const { lines, ticks, start, end, x, y, low, high } = useMemo(() => plotData(rows, cumulative), [rows, cumulative])
  const zh = locale.startsWith('zh')
  if (!ticks.length) return <p className="qi-empty">{zh ? '所选日期内暂无额度记录。' : 'No readings in this period.'}</p>
  const active = Math.min(cursor ?? ticks.length - 1, ticks.length - 1)
  const at = ticks[active]
  const readout = lines.map(line => {
    const observed = cursor == null ? line.period.points.at(-1)?.[0] ?? at : at
    const value = line.values.get(observed)
    const text = value == null ? '—' : value.toLocaleString(locale, { maximumFractionDigits: 8 }) + ' ' + line.unit
    return { ...line, value, text, observed }
  })
  return <div className="qi-chart">
    <div className="qi-readout">
      <span>{time(at)}</span>
      {readout.map(line => <span key={line.id}><i className="qi-key" style={{background:line.color}}/>
        {line.label} <strong>{line.text}</strong>
        {line.observed !== at && <em>{(zh ? '上次 ' : 'Last ') + time(line.observed)}</em>}</span>)}
    </div>
    <div className="qi-scale"><span>{high.toLocaleString(locale)}</span><span>{low.toLocaleString(locale)}</span></div>
    <div className="qi-plot" role="slider" aria-label={cumulative ? (zh ? '累计已用积分' : 'Cumulative usage') : (zh ? '剩余额度趋势' : 'Remaining quota history')}
      tabIndex={0} aria-valuemin={1} aria-valuemax={ticks.length} aria-valuenow={active + 1}
      aria-valuetext={readout.map(line => line.label + ' ' + time(line.observed) + ' ' + line.text).join(', ')}
      onPointerMove={e => {
        const bounds = e.currentTarget.getBoundingClientRect()
        setCursor(nearest(ticks, start + (e.clientX - bounds.left) / bounds.width * (end - start)))
      }}
      onPointerLeave={() => setCursor(undefined)}
      onKeyDown={e => {
        if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return
        e.preventDefault()
        setCursor(Math.max(0, Math.min(ticks.length - 1, active + (e.key === 'ArrowRight' ? 1 : -1))))
      }}>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        {lines.map(line => <g key={line.id} stroke={line.color}>
          {line.bridge && <path className="qi-bridge" d={line.bridge} vectorEffect="non-scaling-stroke"/>}
          {line.path && <path d={line.path} vectorEffect="non-scaling-stroke"/>}
        </g>)}
      </svg>
      {cursor != null && <b style={{left: x(at) + '%'}} />}
      {readout.map(line => {
        const single = line.period.points.length === 1 ? line.period.points[0] : undefined
        const value = line.value ?? single?.[1]
        return value != null && <i key={line.id}
          style={{left: x(single?.[0] ?? line.observed) + '%', top: y(value) + '%', background:line.color}} />
      })}
    </div>
    <div className="qi-times">{start === end
      ? <span>{zh ? '已记录一次，后续读数将形成趋势。' : 'One reading recorded. The next will show the trend.'}</span>
      : <><span>{time(start)}</span><span>{time(end)}</span></>}</div>
  </div>
}
