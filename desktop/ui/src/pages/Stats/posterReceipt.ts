import type { PosterContent } from './posterContent'
import { ink, mono, paper, printerDisplay, type Drawing } from './posterDrawing'
import type { Artwork } from './posterSeries'

const colors = ['#d2f613','#ff5088','#4baeff']

export function badge(d:Drawing,x:number,y:number,index:number,name:string,percent:string) {
  const {ctx,rotate,shadow,circle,paint,text}=d
  rotate(x,y,index%2?.18:-.21,()=>{
    ctx.beginPath()
    for(let k=0;k<40;k++) {
      const theta = k*Math.PI/20
      const radius = k%2 ? 79 : 90
      ctx.lineTo(radius*Math.cos(theta),radius*Math.sin(theta))
    }
    ctx.closePath()
    shadow(6,3)
    paint(colors[index],paper,7)
    shadow(0)
    ctx.setLineDash([1,8])
    circle(0,0,68,'transparent',ink,2.8)
    ctx.setLineDash([])
    text(percent,0,-10,39,ink,115,'center',900)
    text(name,0,24,19,ink,111,'center',800)
  })
}

export function paperRoll(d:Drawing, left=232, top=638, width=616, bottom=1330) {
  const {ctx,paint,gradient,shadow}=d
  shadow(28,22,'#42277530')
  ctx.beginPath()
  ctx.moveTo(left,top)
  ctx.lineTo(left+width,top)
  for(let i=0;i<=40;i++)ctx.lineTo(left+width-i*width/40,i%2?bottom:bottom-13)
  ctx.closePath()
  paint(gradient(top,bottom-5,'#fff','#fff','#fff','#f8f7f6'))
  shadow(0)
  d.rect(left,top,width,31,0,gradient(top,top+31,'#29123f33','#29123f07','transparent'))
}

// Decorative only, derived from the numeric total. Never encode account data.
export function barcode(d:Drawing, total:number, left:number, top:number, width:number, height:number) {
  const digits=String(total)
  let offset=0
  for(let i=0;offset<width-3;i++){
    const w=3+(Number(digits[i%digits.length])+i*7)%12
    d.rect(left+offset,top,Math.min(w,width-offset),height,0,ink)
    offset+=w+5+(i*3)%8
  }
}

export function drawReceipt(d: Drawing, data: PosterContent, {hero,logo}:Artwork) {
  const {ctx,rect,gradient,line,text,circle,star,rotate}=d
  const {copy,agents,exact,compact,pct}=data
  rect(0,0,1080,1440,0,gradient(0,1440,'#ecebff','#e5e4fb','#dbd9f5'))
  for(let y=12;y<1440;y+=30) {
    for(let x=12;x<1080;x+=30) circle(x,y,1.9,'#c7c4e4')
  }
  d.heading(data,false,logo)
  // Align the top edge of the paper with the printer's dark slot.
  const printer = [137,197,806] as const
  d.shadow(20,13,'#35225b50')
  ctx.drawImage(hero,...printer,printer[2]*hero.naturalHeight/hero.naturalWidth)
  d.shadow(0)
  printerDisplay(d,copy,...printer)
  paperRoll(d)
  star(141,401,39,colors[0])
  star(935,341,30,colors[0])
  const left=270,right=810,width=right-left,dim='#595767'
  const dash=(y:number)=>{
    ctx.setLineDash([6,7])
    line(left,y,right,y,ink,2)
    ctx.setLineDash([])
  }
  text(copy('statement'),left,687,35,ink,298,'left',900)
  text(data.period,right,687,28,dim,216,'right',800,mono)
  dash(719)
  const n=agents.length
  const metrics = ['fresh','cache','output','days'] as const
  agents.forEach((agent,i)=>{
    const y=754+i*369/n
    const used=text(exact(agent.total),right,y,26,ink,276,'right',800,mono)
    text(agent.name,left,y,28,ink,width-used-16,'left',800)
    rect(left,y+26,width,11,6,'#ebeaf0')
    if (agent.total>0) rect(left,y+26,Math.max(3,width*agent.percent/100),11,6,colors[i])
    const rows = n===3 ? metrics : [...metrics,'write','calls'] as const
    rows.forEach((key,k)=>{
      const x=left+(n===1?0:k%2)*278
      const dy=y+(n===1?78+k*45:n===2?69+Math.floor(k/2)*36:62+Math.floor(k/2)*29)
      const size=n===1?25:20
      text(copy(key),x,dy,size,dim,n===1?290:144,'left',600)
      const value=agent[key]
      text(n===1 ? exact(value) : compact(value),
        n===1?right:x+262,dy,size+1,ink,n===1?235:112,'right',700,mono)
    })
    badge(d,i===0?141:939,n===1?848:i===0?885:i===1?793:1030,i,agent.name,pct(agent.percent))
  })
  dash(1112)
  text(copy('sum'),left,1157,27,ink,133,'left',800)
  text(exact(data.total),right,1157,36,ink,390,'right',800,mono)
  text(copy('cache')+' '+compact(data.cache),left,1201,19,dim,244,'left',600)
  text(copy('calls')+' '+exact(data.calls),right,1201,19,dim,274,'right',600)
  barcode(d,data.total,left,1230,width,58)
  rotate(917,1214,-.13,()=>{
    rect(-101,-29,202,58,12,colors[0],paper,6)
    text('TokenTier',0,2,28,ink,162,'center',900)
  })
  d.footer(data,false)
}
