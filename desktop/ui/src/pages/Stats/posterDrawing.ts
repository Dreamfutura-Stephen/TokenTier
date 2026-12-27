import type { PosterContent } from './posterContent'

export const ink = '#181625'
export const colors = ['#d6fa19', '#ff5794', '#62baff']
export const paper = '#fffefd'
const sans = '"Avenir Next", "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif'
export const mono = 'Menlo, Consolas, monospace'
type Paint = string | CanvasGradient

// All coordinates are relative to a 1080px artboard, including thumbnail previews.
export function drawing(ctx: CanvasRenderingContext2D) {
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  function paint(color: Paint, outline?: string, width = 1) {
    ctx.fillStyle = color
    ctx.fill()
    if (outline) {
      ctx.strokeStyle = outline
      ctx.lineWidth = width
      ctx.stroke()
    }
  }
  function rect(x:number, y:number, w:number, h:number, r:number, color:Paint, outline?:string, width?:number) {
    ctx.beginPath()
    ctx.roundRect(x, y, w, h, r)
    paint(color, outline, width)
  }
  function circle(x:number, y:number, r:number, color:Paint, outline?:string, width?:number) {
    ctx.beginPath()
    ctx.arc(x,y,r,0,Math.PI * 2)
    paint(color, outline, width)
  }
  function line(x:number,y:number,x2:number,y2:number,color:string,width=2) {
    ctx.beginPath()
    ctx.moveTo(x,y)
    ctx.lineTo(x2,y2)
    ctx.strokeStyle = color
    ctx.lineWidth = width
    ctx.stroke()
  }
  function text(value:string, x:number, y:number, size:number, color:string, maxWidth:number,
    align: CanvasTextAlign = 'left', weight=700, font=sans) {
    ctx.font = weight + ' ' + size + 'px ' + font
    ctx.fillStyle = color
    ctx.textAlign = align
    ctx.textBaseline = 'middle'
    const width = Math.min(maxWidth,ctx.measureText(value).width)
    ctx.fillText(value,x,y,maxWidth)
    return width
  }
  function gradient(top:number, bottom:number, ...stops:string[]) {
    const g = ctx.createLinearGradient(0,top,0,bottom)
    stops.forEach((color,i) => g.addColorStop(i/(stops.length-1),color))
    return g
  }
  function shadow(blur:number, y=0, color='#17074740') {
    ctx.shadowColor = color
    ctx.shadowBlur = blur
    ctx.shadowOffsetY = y
  }
  function rotate(x:number,y:number,angle:number,draw:()=>void) {
    ctx.save()
    ctx.translate(x,y)
    ctx.rotate(angle)
    draw()
    ctx.restore()
  }
  function star(x:number,y:number,r:number, color=colors[1]) {
    rotate(x,y,.18,()=>{
      ctx.beginPath()
      ctx.moveTo(0,-r)
      for (let i=0; i<4; i++) {
        ctx.quadraticCurveTo(.18*r,-.22*r,r,0)
        ctx.rotate(Math.PI/2)
      }
      shadow(5,2)
      paint(color,paper,6)
    })
  }
  function brand(logo:HTMLImageElement, color:string) {
    ctx.save()
    ctx.beginPath()
    ctx.roundRect(728,39,88,88,21)
    ctx.clip()
    ctx.drawImage(logo,713,24,118,118)
    ctx.restore()
    rotate(831,85,0,()=>{
      ctx.transform(1,0,-.14,1,0,0)
      text('TokenTier',0,0,45,color,205,'left',900,'"Avenir Next", "Arial Black", sans-serif')
    })
  }
  function heading(data: PosterContent, dark:boolean, logo:HTMLImageElement) {
    const {copy} = data
    const main = dark ? paper : ink
    const dim = dark ? '#d9d2ff' : '#4c4869'
    const value = data.compact(data.total)
    const width = text(value,46,94,110,dark ? colors[0] : ink,448,'left',900,
      '"Arial Rounded MT Bold", "Avenir Next", "Arial Black", sans-serif')
    ctx.lineWidth=4
    ctx.strokeStyle = dark ? colors[0] : ink
    ctx.strokeText(value,46,94,448)
    text(copy(dark?'total':'receipt'),width+66,115,42,main,638-width,'left',800)
    brand(logo,main)
    text(copy('days')+' '+data.exact(data.days)+'    ·    '+copy('cacheRatio')+' '+data.pct(data.share),
      48,184,27,dim,594,'left',600)
    text(data.dates,1032,184,24,dim,374,'right',600,mono)
  }
  function footer(data:PosterContent,dark:boolean) {
    const color = dark ? '#c1b5ed' : '#544b79'
    const captured = new Date(data.capturedAt)
    const stamp = captured.toLocaleString(data.copy.locale, {
      year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit',
    })
    text(data.name||'TokenTier',48,1395,26,color,224,'left',800)
    text(data.scope,540,1395,22,color,508,'center',600)
    text(stamp,1032,1395,21,color,232,'right',600,mono)
  }
  return {ctx,rect,paint,circle,line,text,gradient,shadow,rotate,star,brand,heading,footer}
}

export type Drawing = ReturnType<typeof drawing>

// Localize the lettering inside the printer's screen, preserving its bezel.
export function printerDisplay(d:Drawing, copy:PosterContent['copy'], x:number, y:number, width:number) {
  if (copy.locale.split('-')[0]==='en') return
  const [source,left,top,w,h,r] = [1610,209,597,538,135,32]
  const scale=width/source
  d.rotate(x+left*scale,y+top*scale,0,()=>{
    d.ctx.scale(scale,scale)
    d.rect(0,0,w,h,r,d.gradient(0,h,'#18191c','#26272b','#1c1d20'))
    d.shadow(6,0,'#eaffff65')
    d.text(copy('thanks'),w/2,h/2+3,87,paper,w-64,'center',800,mono)
  })
}

// Five-column LED glyphs. Use a real dot grid so every exported digit is reproducible offline.
const pixels:Record<string,number[]> = {
  0:[14,17,17,17,17,17,14],1:[4,12,4,4,4,4,14],2:[14,17,1,2,4,8,31],
  3:[30,1,1,14,1,1,30],4:[2,6,10,18,31,2,2],5:[31,16,16,30,1,1,30],
  6:[14,16,16,30,17,17,14],7:[31,1,2,4,8,8,8],8:[14,17,17,14,17,17,14],
  9:[14,17,17,15,1,1,14],',':[0,0,0,0,0,2,4],'.':[0,0,0,0,0,0,4],
  '’':[2,4,0,0,0,0,0],
}
export function leds({rect}:Drawing,value:string,cx:number,cy:number,width:number,step:number,color=paper) {
  // French uses a narrow nonbreaking space and Spanish uses a full stop.
  const advance = (char:string) => /[,.’\s]/.test(char) ? 3 : 6
  const cols = [...value].reduce((n,char)=>n+advance(char),-1)
  const unit = Math.min(step,width/cols)
  let x = cx - unit*cols/2
  for (const char of value) {
    const offset = advance(char)===3 ? 2 : 0
    pixels[char]?.forEach((row,j)=>{
      for (let i=0;i<5;i++) {
        if (row & (16>>i)) rect(x+(i-offset)*unit,cy+(j-3.5)*unit,unit*.84,unit*.84,unit*.18,color)
      }
    })
    x += advance(char)*unit
  }
}
