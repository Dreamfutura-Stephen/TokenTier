import summary from '../../assets/posters/summary.webp'
import habits from '../../assets/posters/habits.webp'
import sessions from '../../assets/posters/sessions.webp'
import costs from '../../assets/posters/costs.webp'
import mixer from '../../assets/posters/mixer.webp'
import receipt from '../../assets/posters/receipt.webp'
import bill from '../../assets/posters/bill.webp'
import value from '../../assets/posters/value.webp'
import type { PosterContent, PosterStyle } from './posterContent'
import { drawUsageHeatmap } from './posterHeatmap'
import { ink, leds, mono, paper, type Drawing } from './posterDrawing'
import { brackets } from './projectSessionData'

const illustrations = { summary, habits, sessions, costs, mixer, receipt, bill, value }
export type Series = 'summary'|'habits'|'sessions'
export type Artwork = { hero: HTMLImageElement; logo: HTMLImageElement }

async function loadImage(url: string) {
  const image = new Image()
  image.src = url
  await image.decode()
  return image
}

export async function loadArtwork(style: PosterStyle): Promise<Artwork> {
  const [hero, logo] = await Promise.all([loadImage(illustrations[style]), loadImage('/brand/favicon.png')])
  return { hero, logo }
}

const lime = '#d7ff26'
const pink = '#ff599d'
const sky = '#71d5ff'
const gold = '#ffca3a'
const heavy = '"Avenir Next", "Arial Black", "PingFang SC", "Microsoft YaHei", sans-serif'
const rounded = '"Arial Rounded MT Bold", ' + heavy
const themes = {
  summary: { bg:['#0f1039','#3836a3','#12123c'], main:paper, accent:lime, title:'review' },
  habits: { bg:['#200f39','#762977','#210b37'], main:paper, accent:'#ffb2db', title:'patterns' },
  sessions: { bg:['#ffe8c7','#ffac8c','#ff8269'], main:'#371627', accent:'#371627', title:'sessionReview' },
} as const

function backdrop(d: Drawing, style: Series) {
  const { rect, circle, gradient, ctx } = d
  rect(0,0,1080,1440,0,gradient(0,1440,...themes[style].bg))
  if (style === 'habits') {
    const sunset = gradient(226,874,'#ffa47b','#ff478f','#6c29a0')
    ctx.save()
    ctx.beginPath()
    ctx.arc(540,553,345,0,Math.PI*2)
    ctx.clip()
    for (let i=0; i<22; i++) rect(168,189+i*32,744,32-i*.85,0,sunset)
    ctx.restore()
    for (let i=0; i<48; i++) circle(i*157%1080,225+i*73%565,i%3+1,'#ffdef680')
  } else if (style === 'sessions') {
    for (let i=-12; i<=12; i++) {
      ctx.beginPath()
      ctx.moveTo(540,710)
      ctx.lineTo(540+i*146,-10)
      ctx.lineTo(610+i*146,-10)
      d.paint('#fff6ce36')
    }
  } else {
    for (let x=18; x<1080; x+=36)
      for (let y=18; y<1440; y+=36) rect(x,y,4,4,1,'#cadbff25')
    for (const [x,y,r,color] of [[78,306,11,pink],[1001,463,9,sky],[946,246,7,lime],[137,405,6,gold]] as const) {
      rect(x-r*2.5,y-r/2,5*r,r,0,color)
      rect(x-r/2,y-r*2.5,r,5*r,0,color)
    }
  }
}

function heading(d: Drawing, style: Series, data: PosterContent, logo: HTMLImageElement) {
  const { text, ctx, line, rect } = d
  const { copy } = data
  const { main, accent, title } = themes[style]
  const [metric,label] = style==='sessions' ? [data.exact(data.sessions!.sessions), copy('sessionCount')] :
    [data.compact(data.total), copy('total')]
  const longLabel = label.length>10
  const limit = 445 - (longLabel?64:0)
  const width = text(metric,45,92,124,accent,limit,'left',900,rounded)
  ctx.lineWidth = 3
  ctx.strokeStyle = accent
  ctx.strokeText(metric,45,92,limit)
  text(label,width+66,111,longLabel?31:42,main,638-width,'left',800,heavy)

  d.brand(logo,main)
  text(copy(title),50,181,33,main,495,'left',800)
  text(data.dates.replaceAll('-','.'),1030,181,28,main,415,'right',700,mono)
  line(52,1356,1028,1356,main,3)
  text(data.scope,50,1396,25,main,630,'left',650)
  text(data.name || 'TokenTier  /  ' + copy(style),1030,1396,26,main,320,'right',800)
  if (style==='sessions') {
    for (const x of [12,1044]) for (let i=0;i<19;i++) rect(x,237+i*57,24,32,5,'#91343450')
  }
}

function arcade(d: Drawing, data: PosterContent) {
  const { rect, text, gradient, shadow, line } = d
  shadow(26,14,'#0a002f70')
  rect(57,742,966,566,52,'#6c73cd')
  shadow(0)
  rect(57,733,966,561,52,gradient(733,1294,'#b5caff','#8085ea'),paper,5)
  rect(74,749,932,527,40,'#171735','#5b5797',6)
  text(data.copy('total'),112,835,32,lime,235,'left',800)
  leds(d,data.exact(data.total),656,834,615,8)
  line(108,892,972,892,'#474568',3)
  const keys = [['fresh',sky],['cache',lime],['write',pink],['output',gold]] as const
  keys.forEach(([key,color],i)=>{
    const x=107+i%2*442, y=921+Math.floor(i/2)*116
    rect(x,y+7,423,92,20,color+'88')
    rect(x,y,423,92,20,color)
    line(x+19,y+3,x+404,y+3,'#ffffff88',4)
    text(data.copy(key),x+19,y+47,data.copy(key).length>10?23:28,ink,201,'left',750)
    text(data.compact(data[key]),x+403,y+47,41,ink,178,'right',900,heavy)
  })
  readouts(d, data, [['days',data.days],['calls',data.calls],['cacheRatio',data.pct(data.share)]],1182,lime,paper)
}

type Readout = [Parameters<PosterContent['copy']>[0], number | string | null]
function readouts(d:Drawing, data:PosterContent, rows:Readout[], y:number, color:string, labelColor:string) {
  rows.forEach(([key,value],i)=>{
    const x=540+(i-1)*294
    if(i) d.line(x-147,y-17,x-147,y+54,labelColor+'55',2)
    d.text(data.copy(key),x,y,27,labelColor,262,'center',650)
    d.text(typeof value==='string'?value:data.exact(value),x,y+50,43,color,262,'center',900,heavy)
  })
}

function radio(d: Drawing, data: PosterContent) {
  const { rect, shadow, line } = d
  shadow(36,10,'#ff75ff60')
  rect(49,735,982,564,58,'#160f2d','#ff95e9',6)
  shadow(0)
  rect(63,749,954,535,45,'#17102e','#753c92',3)
  drawUsageHeatmap(d,data)
  line(109,1144,971,1144,'#604679',2)
  readouts(d,data,[['days',data.days],['peakDay',data.compact(data.peakDay)],['calls',data.calls]],1186,'#ffd2f1',paper)
}

function cinema(d: Drawing, data: PosterContent) {
  const { ctx, text, rect, line, shadow, circle } = d
  const { linkedCalls, median, p95, distribution, sessions } = data.sessions!
  const plum = '#351427'
  shadow(20,12,'#70233059')
  rect(61,747,958,563,30,'#fff9e7')
  shadow(0)
  rect(80,766,920,525,18,'#fff9e7','#712a37',3)
  text(data.copy('bySize'),114,845,34,plum,600,'left',850)
  text(data.copy('ticket')+' / '+data.period,968,845,24,'#a13744',229,'right',800,mono)
  const peak = Math.max(...distribution)
  distribution.forEach((n,i)=>{
    const x=180+i*144, h=peak?n/peak*128:0
    const hot = peak>0 && n===peak
    if (h) rect(x-44,1071-h,88,h,Math.min(11,h/2),hot?'#f4485c':plum)
    text(data.exact(n),x,1040-h,34,hot?'#c12741':plum,122,'center',900,heavy)
    text(brackets[i],x,1102,23,plum,137,'center',700,mono)
  })
  for (const x of [61,1019]) circle(x,1147,22,'#ff9277')
  ctx.setLineDash([12,13])
  line(83,1147,997,1147,'#712a37',3)
  ctx.setLineDash([])
  if (sessions) readouts(d,data,[['linked',linkedCalls],['median',median],['p95',p95]],1191,plum,'#873743')
  else text(data.copy('noSessions'),540,1217,32,plum,810,'center')
}

// Device illustrations are bundled locally. Charts, labels and signatures
// are drawn from the same frozen aggregates as the local share caption.
export function drawSeries(d:Drawing, data:PosterContent, style:Series, { hero,logo }:Artwork) {
  backdrop(d,style)
  heading(d,style,data,logo)
  const drawPanel = {summary:arcade, habits:radio, sessions:cinema}
  drawPanel[style](d,data)
  const width = Math.min(style==='habits'?936:925,585*hero.naturalWidth/hero.naturalHeight)
  const height = width*hero.naturalHeight/hero.naturalWidth
  d.shadow(22,13,'#18083450')
  d.ctx.drawImage(hero,(1080-width)/2,817-height,width,height)
  d.shadow(0)
  if(style!=='summary') {
    d.star(100,318,36,style==='sessions'?pink:gold)
    d.star(988,265,26,lime)
  }
}
