import { listCoverage, priceCoverage, type PosterContent, type PosterStyle } from './posterContent'
import { colors, ink, leds, mono, paper, type Drawing } from './posterDrawing'
import { badge, barcode, paperRoll } from './posterReceipt'
import { drawCostTrend, gold, aqua } from './posterTrendChart'
import type { Artwork } from './posterSeries'

type BillingStyle = 'costs' | 'bill' | 'value'
type Fact = [string, string]
const display = '"Arial Rounded MT Bold", "Avenir Next", "Arial Black", "PingFang SC", sans-serif'
const cream = '#fffaed'

export function isAmountPoster(style:PosterStyle): style is 'bill'|'value' {
  return style==='bill' || style==='value'
}

function background(d:Drawing, style:BillingStyle) {
  const {rect,circle,gradient,star}=d
  const height=1440
  if (style==='value') {
    rect(0,0,1080,height,0,gradient(0,height,'#042e35','#14796c','#032a31'))
    for(let i=0;i<5;i++) circle(540,551,326+i*34,'transparent','#ffe49726',2)
    for(let i=0;i<48;i++) circle(33+i*179%1010,240+i*73%440,i%3+1,'#ffedb464')
    star(100,318,36,'#ffca3a')
    star(988,265,26,'#d7ff26')
    return
  }
  rect(0,0,1080,height,0,style==='bill'
    ? gradient(0,height,'#f4f0ff','#e1dbff','#c9c1f3')
    : gradient(0,height,'#e0fff6','#b3f6e4','#8ed7dc'))
  for(let y=12;y<height;y+=32) for(let x=12;x<1080;x+=32) circle(x,y,2.1,'#5042a12b')
  star(98,319,38,style==='bill'?colors[0]:'#ffda51')
  star(977,286,27,colors[1])
  star(929,246,12,ink)
}

function heading(d:Drawing, data:PosterContent, style:BillingStyle, logo:HTMLImageElement) {
  const {copy,compact,costs,bill}=data
  const bright=style==='value'
  const main=bright?cream:ink
  const accent=bright?gold:ink
  const [label,metric]=bill?.headline ?? (style==='costs' ? costs!.apiCalls
    ? [copy('coverage'),data.pct(priceCoverage(costs!))]
    : [copy('listCoverage'),data.pct(listCoverage(data))]
    : [copy('total'),compact(data.total)])
  d.brand(logo,main)
  const limit=bill?637:label.length>10?370:441
  if(bill && metric==='—') d.text(copy(style),46,93,85,accent,limit,'left',900,display)
  else if(bill && metric.includes(' · ')) stacked(d,metric,362,89,limit,106,accent)
  else {
    const width=d.text(metric,45,92,metric.length>10?78:115,accent,limit,'left',900,display)
    d.ctx.lineWidth=2
    d.ctx.strokeStyle=accent
    d.ctx.strokeText(metric,45,92,limit)
    if (!bill) d.text(label,65+width,111,41,main,632-width,'left',800)
  }
  const trend=data.value?.trend
  const title=trend ? copy(({hour:'hourlyCost',day:'dailyCost',month:'monthlyCost'} as const)[trend.unit]) : copy('costCompare')
  const sub=bill ? (metric==='—'?label+'  —':copy('bill')+'  ·  '+label) : bright ? title : copy(style)
  d.text(sub,50,181,34,main,510,'left',800)
  d.text(data.dates.replaceAll('-','.'),1030,181,28,main,444,'right',700,mono)
  const y=1392
  d.line(52,y-40,1028,y-40,main+'66',2)
  d.text(data.scope,50,y,23,main,650,'left',650)
  d.text(data.name||'TokenTier',1030,y,26,main,304,'right',800)
}

function device(d:Drawing,hero:HTMLImageElement,top:number,width:number) {
  d.shadow(26,16,'#1c093a54')
  d.ctx.drawImage(hero,(1080-width)/2,top,width,width*hero.naturalHeight/hero.naturalWidth)
  d.shadow(0)
}

// Keep multiple currencies separate and contained inside the readout.
function stacked(d:Drawing,price:string,x:number,y:number,width:number,height:number,color:string) {
  const amounts=price.split(' · ')
  const step=height/amounts.length
  amounts.forEach((item,i)=>d.text(item,x,y+(i-(amounts.length-1)/2)*step,Math.min(57,step*.9),color,width,'center',900,display))
}

function register(d:Drawing, data:PosterContent, hero:HTMLImageElement) {
  const {copy,exact,bill,value}=data
  if (!bill || !value) return
  const {text,rect,ctx,line}=d
  const {headline,facts,note}=bill
  // Coordinates of the dark screen and the paper slot in the source illustration.
  const width=998, top=216
  device(d,hero,top,width)
  const scale=width/hero.naturalWidth
  const [cx,cy,slot]=[583,585,789]
  const left=210, w=1080-2*left
  const edge=top+slot*scale
  const end=1322
  const screen=(1080-width)/2+cx*scale
  leds(d,exact(data.calls+data.excluded),screen,top+cy*scale,280,7.5,colors[0])
  paperRoll(d,left,edge,w,end)
  const x=left+36, right=1080-x, inner=right-x
  const dash=(y:number)=>{
    ctx.setLineDash([8,8])
    line(x,y,right,y,'#3c344d',2)
    ctx.setLineDash([])
  }
  text(copy('recorded'),x,edge+60,29,ink,330,'left',800)
  text(exact(data.calls+data.excluded),right,edge+60,37,ink,242,'right',900,mono)
  const start=edge+105
  const split=end-242
  dash(start-7)
  const rowHeight=(split-start)/facts.length
  const totals=Object.entries((value.filtered?value.apiCost:value.total)??{})
  const components=value.filtered?[value.billed,value.estimated]:[value.plans,value.billed,value.estimated]
  facts.forEach(([label,price],i)=>{
    const y=start+(i+.5)*rowHeight-10
    rect(x,y-14,11,28,5,colors[i])
    text(label,x+25,y,31,ink,inner*.42,'left',750)
    if(price.includes(' · ')) stacked(d,price,right-inner*.255,y,inner*.51,rowHeight*.62,ink)
    else text(price,right,y,35,ink,inner*.51,'right',850,mono)
    // No ratio between different currencies or when the total is unknown.
    if(totals.length===1 && totals[0][1]>0) {
      const [currency,total]=totals[0]
      const part=components[i]?.[currency]
      if(part==null) {
        ctx.setLineDash([2,8])
        line(x,y+34,right,y+34,'#d3d0db',3)
        ctx.setLineDash([])
      } else {
        rect(x,y+28,inner,12,6,'#eeeaf5')
        if(part>0) rect(x,y+28,inner*Math.min(1,part/total),12,6,colors[i])
      }
    }
  })
  dash(split)
  text(headline[0],x,split+52,30,ink,inner*.38,'left',850)
  if(headline[1].includes(' · ')) stacked(d,headline[1],right-inner*.295,split+48,inner*.59,72,ink)
  else {
    rect(right-inner*.57,split+58,inner*.57,16,3,'#ebff77')
    text(headline[1],right,split+52,46,ink,inner*.59,'right',900,display)
  }
  text(note,540,split+106,25,'#524e66',inner,'center',650)
  barcode(d,data.total,x,end-101,inner,60)
  badge(d,130,edge+148,0,copy('total'),data.compact(data.total))
  badge(d,951,edge+327,1,copy('days'),exact(data.days))
  d.rotate(884,1230,-.12,()=>{
    rect(-102,-32,204,64,14,'#ffce2f',paper,6)
    text(data.period,0,2,30,ink,170,'center',900,mono)
  })
}

function keys(d:Drawing,rows:Fact[],top:number,height:number) {
  const span=900/rows.length
  rows.forEach(([label,price],i)=>{
    const x=98+i*span, w=span-16
    d.rect(x,top+8,w,height,21,['#8d9f25','#b11f64','#3266b7'][i])
    d.rect(x,top,w,height,21,d.gradient(top,top+height,['#edff82','#ff96bf','#9cd9ff'][i],colors[i]))
    d.line(x+24,top+4,x+w-24,top+4,'#ffffff80',3)
    d.text(label,x+w/2,top+height*.29,27,ink,w-24,'center',750)
    if(price.includes(' · ')) stacked(d,price,x+w/2,top+height*.7,w-24,height*.54,ink)
    else d.text(price,x+w/2,top+height*.7,39,ink,w-24,'center',900,display)
  })
}

function panel(d:Drawing,top:number,bottom:number,edge:string) {
  d.shadow(32,11,edge+'74')
  d.rect(57,top,966,bottom-top,53,'#211738',edge,6)
  d.shadow(0)
  d.rect(71,top+14,938,bottom-top-28,42,'#170f2b',edge+'80',2)
}

function exchange(d:Drawing,data:PosterContent,hero:HTMLImageElement) {
  const {copy,exact,value,money}=data
  if(!value) return
  const {rect,text,line,gradient,shadow}=d
  const {trend,filtered}=value
  const bottom=1322
  const top=trend?665:751
  shadow(32,18,'#00202688')
  rect(57,top,966,bottom-top,50,gradient(top,bottom,'#fff1ac','#c79136','#ffd272'))
  shadow(0)
  rect(65,top+8,950,bottom-top-16,43,'#073b39')
  const width=Math.min(925,(top-166)*hero.naturalWidth/hero.naturalHeight)
  device(d,hero,top+66-width*hero.naturalHeight/hero.naturalWidth,width)

  const prices=[
    [copy(filtered?'apiCost':'periodCost'),money(filtered?value.apiCost:value.total),gold],
    [copy('equivalentAmount'),money(value.equivalent),aqua],
  ]
  prices.forEach(([label,price,color],i)=>{
    const x=315+i*450, y=top+108
    const w=text(label,x+(trend?21:0),y,31,cream,trend?345:400,'center',750)
    if(trend) {
      const cx=x-w/2-14
      line(cx-19,y,cx+19,y,color,5)
      if(i) d.circle(cx,y,7,'#073b39',color,4)
      else d.circle(cx,y,7,color)
    }
    if(price.includes(' · ')) stacked(d,price,x,y+77,410,95,color)
    else text(price,x,y+73,65,color,410,'center',900,display)
  })
  line(540,top+88,540,top+211,'#fffbd350',2)
  if(trend) {
    drawCostTrend(d,trend,copy.locale)
  } else {
    // Older reports and costs with incompatible currencies have totals only.
    const parts:Fact[]=[]
    if(!filtered) parts.push([copy('planCost'),money(value.plans)])
    parts.push([copy('apiActual'),money(value.billed)],[copy('apiEstimate'),money(value.estimated)])
    keys(d,parts,1020,132)
  }
  const coverage=exact(value.listCovered)+' / '+exact(data.calls+data.excluded)
  text(copy('partialPrice')+'  '+coverage+'  ·  '+data.pct(listCoverage(data)),104,1232,25,cream,472,'left',700)
  text(copy('notIncluded')+'  '+exact(value.excluded),976,1232,25,cream,370,'right',700)
  text(copy('equivalentNote'),540,1280,24,gold,866,'center',650)
}

function calculator(d:Drawing,data:PosterContent,hero:HTMLImageElement) {
  const {copy,exact,costs}=data
  const {apiCalls,billed,estimated,unpriced,listCovered}=costs!
  const all=data.calls+data.excluded
  const rows:Fact[]=apiCalls
    ? [[copy('billed'),exact(billed)],[copy('estimated'),exact(estimated)],[copy('unpriced'),exact(unpriced)]]
    : [[copy('listCovered'),exact(listCovered)],[copy('listMissing'),exact(all-listCovered)]]
  panel(d,758,1311,'#d5ff55')
  device(d,hero,223,885)
  d.text(copy(apiCalls?'apiCalls':'recorded'),113,890,34,paper,432,'left',750)
  leds(d,exact(apiCalls||all),755,890,390,8,colors[0])
  const top=959
  keys(d,rows,top,126)
  const y=1140
  const counts=apiCalls?[billed,estimated,unpriced]:[listCovered,all-listCovered]
  let offset=0
  counts.forEach((count,i)=>{
    const width=count/(apiCalls||all)*861
    if(width>0) d.rect(110+offset,y,width,23,4,colors[i])
    offset+=width
  })
  const note=apiCalls?copy('listCovered')+'   '+exact(listCovered)+' / '+exact(all):copy('noApi')
  if(note) d.text(note,540,y+66,28,paper,858,'center',700)
}

export function drawBilling(d:Drawing,data:PosterContent,style:BillingStyle,{hero,logo}:Artwork) {
  background(d,style)
  heading(d,data,style,logo)
  if(style==='bill') register(d,data,hero)
  else if(style==='value') exchange(d,data,hero)
  else calculator(d,data,hero)
}
