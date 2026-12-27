import { usageLevel } from '../../lib/usageCalendar.ts'
import type { PosterContent } from './posterContent'
import type { Drawing } from './posterDrawing'

const colors = ['#37274f', '#7651bd', '#d475f5', '#ff95bf', '#daff39']
const muted = '#d9c3ed'

// Stored dates already represent local calendar days. UTC arithmetic keeps
// their weekday and spacing fixed across DST changes and when travelling.
export function drawUsageHeatmap({ text, rect }: Drawing, data: PosterContent) {
  const { copy, dailyTokens, peakDay } = data
  const missing = dailyTokens?.includes(null)
  const titleWidth = text(copy('heatmap'),108,842,34,'#fffefd',missing ? 305 : 508,'left',800)
  if (!dailyTokens || peakDay == null) {
    text(copy('noDaily'),540,995,32,muted,810,'center')
    return
  }
  if (missing) text('— '+copy('excluded'),130+titleWidth,842,22,muted,472-titleWidth)
  text(copy('less'),704,842,24,muted,86,'right')
  colors.forEach((color,i) => rect(719+i*34,830,26,24,5,color))
  text(copy('more'),896,842,24,muted,80)

  const start = Date.parse(data.start)
  const day = (index: number) => new Date(start + index * 86400000)
  const format = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(copy.locale, { ...options, timeZone:'UTC' }).format
  const weekday = format({ weekday:'short' })
  const date = format({ month:'numeric', day:'numeric' })
  const month = format({ month:'short' })
  const offset = (day(0).getUTCDay()+6)%7
  const weeks = Math.ceil((offset+dailyTokens.length)/7)
  const top = (label:string, x:number, width:number) => text(label,x,889,23,muted,width,'center',650)
  const side = (label:string, y:number) => text(label,174,y,22,muted,76,'right',650)
  function tile(n:number|null, x:number, y:number, w:number, h:number, label='', max=peakDay ?? 0) {
    const level = usageLevel(n,max)
    const ink = level < 2 ? '#fff9ff' : '#201131'
    rect(x,y,w,h,Math.min(9,w/5,h/5),colors[level])
    if (n===null || label) text(n===null?'—':label,x+w/2,y+h/2,Math.min(27,h*.76),ink,w-5,'center',750)
    return ink
  }

  // Keep a full week of context. Outlines have no value and sit outside
  // the date range, unlike filled cells for days with zero usage.
  if (dailyTokens.length<=7) {
    const pad = Math.min(offset,7-dailyTokens.length)
    for (let col=0; col<7; col++) {
      const i = col-pad, n = dailyTokens[i]
      const x = 108+col*125
      top(weekday(day(i)),x+57,110)
      if (n===undefined) {
        rect(x,916,114,135,9,'transparent','#473662',2)
        continue
      }
      const ink = tile(n,x,916,114,135)
      if (n!=null) text(data.compact(n),x+57,985,34,ink,98,'center',850)
      text(date(day(i)),x+57,1093,27,muted,112,'center')
    }
    return
  }

  if (weeks<=7) {
    const pitch = 220/weeks
    for (let i=0; i<7; i++) top(weekday(day(i-offset)),165+i*125,110)
    dailyTokens.forEach((n,i)=>{
      const index = i+offset, current = day(i)
      const label = !i || current.getUTCDate()===1 ? date(current) : String(current.getUTCDate())
      tile(n,108+index%7*125,911+Math.floor(index/7)*pitch,114,pitch-6,label)
    })
    return
  }

  if (weeks<=78) {
    const pitch = 790/weeks
    for (let i=0; i<7; i+=2) side(weekday(day(i-offset)),924+i*31)
    let monthStart = 0
    dailyTokens.forEach((n,i)=>{
      const index = i+offset, x = 189+Math.floor(index/7)*pitch
      if (i===dailyTokens.length-1 || day(i+1).getUTCDate()===1) {
        const width = (i+1-monthStart)*pitch/7
        if (width>=40) top(month(day(i)),189+(monthStart+offset)*pitch/7+width/2,Math.min(83,width-4))
        monthStart = i+1
      }
      tile(n,x,911+index%7*31,pitch-Math.min(6,pitch*.22),25)
    })
    return
  }

  // Multi-year reports would otherwise have subpixel cells. Group by
  // calendar month (or year for more than a decade), keeping both ends.
  const first = day(0).getUTCFullYear()
  const years = day(dailyTokens.length-1).getUTCFullYear()-first+1
  const yearly = years>10
  const columns = yearly ? 10 : 12
  const rows = yearly ? Math.ceil(years/10) : years
  const bins = new Map<number,number|null>()
  dailyTokens.forEach((n,i)=>{
    const current = day(i)
    const year = current.getUTCFullYear()-first
    const key = yearly ? year : year*12+current.getUTCMonth()
    bins.set(key,n==null ? bins.get(key) ?? null : (bins.get(key) ?? 0)+n)
  })
  const peak = Math.max(...Array.from(bins.values(),n=>n??0))
  const w = 790/columns, h = 220/rows
  for (let i=0; i<columns; i++) top(yearly ? '+'+i : month(new Date(Date.UTC(2024,i))),189+(i+.5)*w,w-5)
  for (let i=0; i<rows; i++) side(String(first+i*(yearly?10:1)),908+(i+.5)*h)
  bins.forEach((n,key)=>{
    const label = n == null ? '' : data.compact(Number(n.toPrecision(3)))
    tile(n,189+key%columns*w,911+Math.floor(key/columns)*h,w-6,h-5,label,peak)
  })
}
