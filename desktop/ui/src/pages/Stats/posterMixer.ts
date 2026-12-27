import type { PosterContent } from './posterContent'
import { colors, ink, leds, mono, paper, type Drawing } from './posterDrawing'
import type { Artwork } from './posterSeries'

function knob(d:Drawing, x:number, y:number, ratio:number, size=1) {
  const {ctx,rotate,line,circle,gradient,shadow}=d
  rotate(x,y,0,()=>{
    ctx.scale(size,size)
    for (let i=0;i<=12;i++) {
      rotate(0,0,(i-6)*Math.PI/8,()=>line(0,-65,0,i%3===0?-78:-72,ink,4))
    }
    shadow(11,8,'#30122288')
    circle(0,6,56,gradient(-50,63,'#fff9ed','#dfcfbf','#887263'))
    shadow(0)
    for (let i=0;i<32;i++)
      rotate(0,3,i*Math.PI/16,()=>line(0,-50,0,-55,'#79624b42',5))
    circle(0,-3,51,gradient(-54,50,paper,'#eee2d4','#d0beac'))
    circle(0,-5,47,gradient(-52,42,'#fffaf1','#eddfd5'),'#fffef8',3)
    rotate(0,0,(ratio-.5)*1.5*Math.PI,()=>line(0,-38,0,-20,ink,9))
  })
}

function fader(d:Drawing, x:number,y:number, height:number, position:number) {
  const {rect,line,shadow,gradient}=d
  rect(x-14,y-13,28,height+26,14,ink)
  line(x,y,x,y+height,'#3d384c',7)
  for(let i=0;i<=10;i++) {
    const ty=y+i*height/10
    line(x+54,ty,x+(i%5?66:79),ty,ink,3)
  }
  const ty=y+height*(1-position)
  shadow(8,5,'#2c10238a')
  rect(x-45,ty-18,90,37,10,'#a99179')
  shadow(0)
  rect(x-45,ty-20,90,32,10,gradient(ty-20,ty+12,paper,'#efe5dc','#cbbbaf'))
  line(x-34,ty-3,x+34,ty-3,ink,5)
}

function controlLabel(d:Drawing, left:number, top:number, width:number, label:string, value:string, color:string) {
  d.rect(left,top,width,48,10,ink)
  const used=d.text(value,left+width-14,top+26,29,color,width*.51,'right',800,mono)
  d.text(label,left+14,top+25,20,paper,width-used-41,'left',600)
}

// Each channel has a decorative LED wave. Dials show token share and sliders show active days.
function display(d:Drawing,data:PosterContent) {
  const {rect,gradient,text,shadow}=d
  const {copy,agents,exact,compact}=data
  rect(116,397,848,273,34,'#c0b6e2')
  rect(116,403,848,270,34,ink)
  rect(125,411,830,251,28,gradient(411,663,'#302e3a','#141319','#1c1a24'))
  text(copy('calls')+'  '+exact(data.calls),155,438,22,'#e2ddeb',355,'left',600)
  text(copy('output')+'  '+compact(data.output),925,438,22,'#e2ddeb',355,'right',600)
  leds(d,exact(data.total),540,498,760,10)
  const wave = [0,1,2,4,6,4,2,1,0]
  const span=768/agents.length
  agents.forEach((_,i)=>{
    const step=span/wave.length
    wave.forEach((level,j)=>{
      const x=156+span*i+step*j+3
      for(let k=0;k<6;k++) {
        if(k===0) shadow(10,0,colors[i]+'84')
        if(k===level) shadow(0)
        rect(x,632-k*16,step-6,11,4,k<level?colors[i]:'#302d39')
      }
      shadow(0)
    })
  })
}

function screw(d:Drawing,x:number,y:number) {
  d.rotate(x,y,-.67,()=>{
    d.circle(0,0,14,d.gradient(-14,14,paper,'#e1d1bd','#98806e'),'#9a8674',1.8)
    d.line(-10,0,10,0,'#69544d',3.6)
    d.line(-9,2,9,2,paper,1.4)
  })
}

export function drawMixer(d:Drawing,data:PosterContent,{hero,logo}:Artwork) {
  const {rect,gradient,circle,line,star,shadow,text,rotate,ctx}=d
  const {copy,agents,compact,exact,pct}=data
  rect(0,0,1080,1440,0,gradient(0,1440,'#160b29','#351b59','#190e31'))
  d.heading(data,true,logo)
  shadow(15,7)
  ctx.drawImage(hero,273,194,534,534*hero.naturalHeight/hero.naturalWidth)
  shadow(0)
  const n=agents.length
  const span=840/n
  const days=1+(Date.parse(data.end)-Date.parse(data.start))/86400000
  agents.forEach((_,i)=>{
    const cx=120+span*(i+.5)
    ctx.beginPath()
    ctx.moveTo(cx,1150)
    ctx.bezierCurveTo(cx,1204,cx+30,1190,cx+30,1232)
    ctx.lineWidth=14
    ctx.strokeStyle=colors[i]
    ctx.stroke()
    rect(cx+25,1244,10,26,4,'#bcb6d7')
    rect(cx+16,1217,28,35,7,paper)
    line(cx+16,1228,cx+44,1228,colors[i],5)
  })
  shadow(32,25,'#09031797')
  rect(74,372,932,806,60,gradient(1120,1178,'#c5af9e','#9a847a','#63534f'))
  shadow(0)
  rect(74,364,932,798,60,gradient(364,1162,'#fffaf5','#e6d9d0','#fff8f1','#d8c9bf'),'#fff9f6',4)
  for (const x of [102,978]) for (const y of [406,1121]) screw(d,x,y)
  display(d,data)
  const solo=n===1
  agents.forEach((agent,i)=>{
    const color=colors[i]
    const x=120+span*i
    const w=span-16
    const cx=x+span/2
    shadow(8,5,'#46223543')
    rect(x+8,697,w,440,28,['#8bab02','#b31760','#1868c6'][i])
    shadow(0)
    rect(x+8,690,w,436,28,gradient(690,1126,['#edff78','#ff93bf','#a0d7ff'][i],color,color))
    rect(x+20,694,w-24,7,4,'#ffffff69')
    if (solo) {
      text(agent.name,168,786,50,ink,377,'left',900)
      text(copy('total')+' '+compact(agent.total),168,856,37,ink,365,'left',700)
      knob(d,660,858,1,1.27)
      fader(d,832,766,192,agent.days/days)
      controlLabel(d,164,1038,360,copy('ratio'),pct(agent.percent),color)
      controlLabel(d,552,1038,360,copy('days'),exact(agent.days),color)
      for (let k=0;k<3;k++) {
        rect(166+k*86,934,68,45,10,ink)
        rect(169+k*86,930,62,40,8,[paper,colors[1],colors[2]][k])
        line(189+k*86,950,211+k*86,950,ink,5)
      }
    } else {
      text(agent.name,cx,735,29,ink,w-26,'center',800)
      knob(d,cx,827,agent.percent/100,.81)
      controlLabel(d,x+22,887,w-28,copy('ratio'),pct(agent.percent),color)
      fader(d,cx-12,965,78,agent.days/days)
      controlLabel(d,x+22,1068,w-28,copy('days'),exact(agent.days),color)
    }
  })
  rotate(155,1170,-.096,()=>{
    shadow(5,3)
    rect(-105,-32,210,64,12,colors[0],paper,6)
    shadow(0)
    text(copy('mix')+' / '+data.period,0,2,26,ink,178,'center',900,mono)
  })
  star(989,348,49)
  star(949,280,20,colors[0])
  star(245,1197,31)
  if (solo) {
    const labels=['fresh','cache','output'] as const
    labels.forEach((key,i)=>{
      const x=48+i*340
      circle(x+9,1319,8.5,colors[i])
      text(copy(key),x+30,1320,24,paper,143)
      text(compact(data[key]),x+295,1321,27,paper,120,'right',800,mono)
    })
  } else {
    agents.forEach((agent,i)=>{
      const x=48+i*1010/n
      const right=x+1010/n-37
      circle(x+9,1293,8.5,colors[i])
      const used=text(compact(agent.total),right,1295,29,paper,120,'right',800,mono)
      text(agent.name,x+29,1295,24,paper,right-x-used-45)
      line(x,1321,right,1321,'#ffffff38',1.5)
      text(copy('cacheRatio'),x,1348,19,'#e3dafd',right-x-106,'left',600)
      text(pct(agent.share),right,1348,23,paper,100,'right',700,mono)
    })
  }
  d.footer(data,true)
}
