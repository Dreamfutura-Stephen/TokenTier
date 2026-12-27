import type { Drawing } from './posterDrawing'
import type { PosterTrend } from './posterTrend'

export const gold = '#ffdc76'
export const aqua = '#89ffee'

function tickLabels({ unit, points }: PosterTrend, locale: string) {
  if (unit === 'hour') return points.map(p => p.date.slice(-2) + ':00')
  const sameYear = points[0].date.slice(0, 4) === points.at(-1)!.date.slice(0, 4)
  const monthly = unit === 'month'
  const format = new Intl.DateTimeFormat(locale, {
    timeZone: 'UTC', month: monthly && sameYear ? 'short' : '2-digit',
    day: monthly ? undefined : '2-digit', year: monthly && !sameYear ? '2-digit' : undefined,
  })
  return points.map(p => format.format(new Date(p.date + (monthly ? '-01' : '') + 'T00:00:00Z')))
}

// Both lines share a zero baseline and a single currency. Never bridge an
// unpriced interval or convert it to a zero-valued observation.
export function drawCostTrend(d: Drawing, trend: PosterTrend, locale: string) {
  const { ctx, rect, line, text, circle } = d
  const { points } = trend
  const left = 202, right = 944, top = 937, bottom = 1133
  const last = points.length - 1
  const x = (i: number) => left + (right - left) * i / last
  const max = Math.max(...points.flatMap(p => [p.cost ?? 0, p.equivalent ?? 0]))
  const magnitude = 10 ** Math.floor(Math.log10(max || 1))
  const step = magnitude / (max < 2 * magnitude ? 5 : 2)
  const rounded = Math.ceil(max / step) * step
  const ceiling = Number.isFinite(rounded) && rounded > 0 ? rounded : max || 1
  const y = (value: number) => bottom - value / ceiling * (bottom - top)
  const format = new Intl.NumberFormat(locale, {
    maximumSignificantDigits: 4,
    notation: ceiling < .001 || ceiling >= 1e8 ? 'scientific' : ceiling >= 10000 ? 'compact' : 'standard',
  })
  const panel = '#042e30'
  rect(92,896,896,299,26,panel,'#7cd0c648',2)
  ctx.save()
  for (let i = 0; i <= 4; i++) {
    const value = ceiling * (i / 4)
    ctx.setLineDash(i ? [5, 9] : [])
    line(left,y(value),right,y(value),i ? '#9dd9d539' : '#9dd9d565',2)
    if (i % 2 === 0) text(value ? format.format(value) : '0',left-22,y(value),23,'#bcdfd9',75,'right',650)
  }
  ctx.setLineDash([])
  const labels = tickLabels(trend,locale)
  const ticks = Math.min(last, trend.unit === 'month' && points.length === 12 ? 11 : 6)
  for (let j = 0; j <= ticks; j++) {
    const i = trend.unit === 'hour' ? Math.min(4 * j,last) : Math.round(last * j / ticks)
    const cx = x(i)
    line(cx,top,cx,bottom,'#9dd9d518',2)
    text(labels[i],cx,1166,23,'#cbe9e3',Math.min(82,(right-left)/ticks-6),'center',650)
  }

  function plot(key: 'cost' | 'equivalent', color: string) {
    const tint = d.gradient(top,bottom,color+'45',color+'03')
    for (let i=0; i<=last; i++) {
      if (points[i][key] === null) continue
      const start = i
      ctx.beginPath()
      ctx.moveTo(x(i),y(points[i][key]!))
      while (i < last && points[i+1][key] !== null) {
        i++
        ctx.lineTo(x(i),y(points[i][key]!))
      }
      ctx.strokeStyle = color
      ctx.lineWidth = key === 'equivalent' ? 8 : 5
      ctx.stroke()
      ctx.lineTo(x(i),bottom)
      ctx.lineTo(x(start),bottom)
      ctx.fillStyle = tint
      ctx.fill()
      for (let j=start; j<=i; j++) {
        if (last > 30 && j !== start && j !== i) continue
        const r = last > 15 ? 5 : 8
        // A billed call can match list price exactly. Keep the teal ring visible.
        if (key === 'cost') circle(x(j),y(points[j][key]!),r-1,gold)
        else circle(x(j),y(points[j][key]!),r,panel,aqua,4)
      }
    }
  }
  plot('equivalent',aqua)
  plot('cost',gold)
  ctx.restore()
}
