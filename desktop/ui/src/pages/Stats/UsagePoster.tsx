import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { invoke, isTauri } from '../../lib/tauri'
import { isMacPlatform } from '../../stores/appStore'
import type { BillingConfig } from '../../lib/billingTypes'
import type { LocalChannels } from '../../lib/localChannels'
import type { RequestLog } from '../../lib/usageMetrics'
import { createPosterData, type PosterData } from './posterData'
import { posterCopy, type PosterCopy } from './posterCopy'
import { posterContent, posterTypes, reportStyles, selectPosterReport, type PosterContent, type PosterReport, type PosterSource, type PosterStyle } from './posterContent'
import { livePosterValue, type PosterValue } from './posterValue'
import { sessionStats } from './projectSessionData'
import { costInsights } from './costMetrics'
import { savedRate, type Data as CostData } from './costView'
import { drawing } from './posterDrawing'
import { drawMixer } from './posterMixer'
import { drawReceipt } from './posterReceipt'
import { drawSeries, loadArtwork, type Artwork } from './posterSeries'
import { drawBilling, isAmountPoster } from './posterBilling'
import './usagePoster.css'

type Status = Parameters<PosterCopy>[0] | ''
type Props = { report: PosterReport } & ({ snapshot: PosterData; quick?: boolean; comparison?: PosterValue } | {
  logs: RequestLog[]
  range: {start:string; end:string}
  filtered?: boolean
  byTool?: boolean
  sessions: boolean
  pricing?: { config: BillingConfig; channels?: LocalChannels; rate?: number; costs?: CostData | null }
  scanning: boolean
})

const icons = {
  open: 'M12 15V3m-4 4 4-4 4 4M6 10H4v11h16V10h-2',
  close: 'M6 6l12 12M6 18 18 6',
  save: 'M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5',
  copy: 'M8 8h13v13H8zM16 5V3H3v13h2M9 17l4-4 7 7m-4-4 2-2 3 3',
  caption: 'M9 7h11v14H9zM15 4V2H4v14h2M12 12h5m-5 4h5',
  lock: 'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3m-4 4v3',
  check: 'm5 12 4 4 10-10',
  summary: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  usage: 'M4 20h16M6 16V9m6 7V4m6 12v-5',
  sessions: 'M5 4h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H9l-5 4v-4a2 2 0 0 1-1-2V6a2 2 0 0 1 2-2ZM8 9h8m-8 4h5',
  habits: 'M2 12h5l3-9 4 18 3-9h5',
  costs: 'M20 7H5a2 2 0 0 1 0-4h13v4M3 5v13a2 2 0 0 0 2 2h15V7m0 5h-4a2 2 0 0 0 0 4h4',
}
const typeLabels = {summary:'typeSummary',usage:'typeUsage',sessions:'typeSessions',habits:'typeHabits',costs:'typeCosts'} as const
function Icon({name}:{name:keyof typeof icons}) {
  return <svg width="17" height="17" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={icons[name]}/></svg>
}

// Load only the selected report's art on the results page. The editor loads
// eligible thumbnails independently so one missing asset can't block the rest.
function useArtwork(styles:PosterStyle[]) {
  const [art,setArt]=useState<Partial<Record<PosterStyle,Artwork|null>>>({})
  useEffect(()=>{
    let live=true
    for(const style of styles) {
      void loadArtwork(style).catch(()=>null).then(image=>{
        if(live) setArt(previous=>({...previous,[style]:image}))
      })
    }
    return ()=>{live=false}
  },[styles])
  return art
}

function paint(canvas:HTMLCanvasElement, style:PosterStyle, content:PosterContent, art:Artwork) {
  const ctx=canvas.getContext('2d')!
  ctx.save()
  ctx.scale(canvas.width/1080,canvas.width/1080)
  const d=drawing(ctx)
  if(style==='costs' || isAmountPoster(style)) drawBilling(d,content,style,art)
  else if(style==='mixer') drawMixer(d,content,art)
  else if(style==='receipt') drawReceipt(d,content,art)
  else drawSeries(d,content,style,art)
  ctx.restore()
}

function Preview({style, content, art, small=false, canvasRef}:{
  style: PosterStyle; content: PosterContent; art?: Artwork|null; small?:boolean; canvasRef?: React.RefObject<HTMLCanvasElement|null>
}) {
  const local = useRef<HTMLCanvasElement>(null)
  const ref = canvasRef ?? local
  const scale = small ? 1/6 : 1
  useLayoutEffect(()=>{
    if (art && ref.current) paint(ref.current,style,content,art)
  },[art,content,ref,style])
  if(!art)
    return <span className="poster-loading">{small?'…':content.copy(art===null?'loadFailed':'loading')}</span>
  return <canvas ref={ref} width={1080*scale} height={1440*scale} role="img"
    aria-hidden={small} aria-label={small?undefined:content.caption}/>
}

function png(canvas:HTMLCanvasElement) {
  return new Promise<Blob>((resolve,reject)=>canvas.toBlob(blob=>blob?resolve(blob):reject(), 'image/png'))
}

const macShare=isTauri && isMacPlatform()
function filename(data:PosterContent, style:PosterStyle) {
  const lang=data.copy.locale==='zh-CN'?'':data.copy.locale+'-'
  return 'TokenTier-'+data.start+'-'+data.end+'-'+lang+style+'.png'
}
function canForward() {
  return macShare || (!!navigator.share && !!navigator.canShare?.({files:[new File([],'poster.png',{type:'image/png'})]}))
}
async function forward(image:HTMLCanvasElement, content:PosterContent, style:PosterStyle) {
  if (macShare) {
    await invoke('share_usage_poster',{dataUrl:image.toDataURL('image/png')})
    return
  }
  // Keep the native share call inside the original user gesture, including on Safari.
  const bytes=Uint8Array.from(atob(image.toDataURL('image/png').split(',')[1]),c=>c.charCodeAt(0))
  const file=new File([bytes],filename(content,style),{type:'image/png'})
  await navigator.share({files:[file],title:content.copy('title'),text:content.caption})
}
function copyImage(image:HTMLCanvasElement) {
  return navigator.clipboard.write([new ClipboardItem({'image/png':png(image)})])
}
// AppKit anchors its picker on mouse-down. Touch/web and keyboard use click.
function ShareButton({send,...props}:React.ButtonHTMLAttributes<HTMLButtonElement> & {send:()=>void}) {
  return <button {...props}
    onMouseDown={e=>{if(macShare && e.button===0) send()}}
    onClick={e=>{if(!macShare || e.detail===0) send()}}/>
}

function ReportActions({data,style,copy,open}:{data:PosterData; style:PosterStyle; copy:PosterCopy; open:()=>void}) {
  const styles=useMemo(()=>[style],[style])
  const art=useArtwork(styles)[style]
  const [busy,setBusy]=useState(false)
  const [status,setStatus]=useState<Status>('')
  const canvas=useRef<HTMLCanvasElement>(null)
  const content=useMemo(()=>posterContent(data,copy,'',true,style),[data,copy,style])
  const share=canForward()
  const label=copy(share?'quickShare':'quickCopy')
  async function send() {
    setBusy(true)
    setStatus('')
    try {
      if (share) await forward(canvas.current!,content,style)
      else {
        await copyImage(canvas.current!)
        setStatus('copied')
      }
    } catch(error) {
      if (!(error instanceof DOMException && error.name==='AbortError'))
        setStatus(share?'shareFailed':'copyFailed')
    } finally {setBusy(false)}
  }
  return <>
    <button className="poster-open" aria-haspopup="dialog" title={copy(style)} onClick={open}>
      {art && <span aria-hidden="true"><Preview style={style} art={art} content={content} canvasRef={canvas}/></span>}
      {copy('preview')}
    </button>
    <ShareButton className="poster-quick" title={label+' · '+copy(style)} disabled={busy||!art} send={send}>
      <Icon name={share?'open':'copy'}/>{label}
    </ShareButton>
    {(status || art===null) && <small role="status">{copy(status||'loadFailed')}</small>}
  </>
}

// Capture the active filters, pricing and time once, even if usage refreshes
// while the window is open. Saved reports never consult live records.
function capture(props: Props): PosterSource | null {
  if ('snapshot' in props) return {data:props.snapshot, comparison:props.comparison}
  const {logs, range, filtered=false, pricing} = props
  const now = new Date()
  const data = createPosterData(logs,range,now,filtered,props.byTool)
  if (!data) return null
  const rate = pricing?.rate ?? savedRate()
  return {
    data,
    loadSessions:props.sessions ? ()=>sessionStats(logs) : undefined,
    loadCosts:pricing && (()=>{
      const {config, channels} = pricing
      const costs = pricing.costs ?? costInsights(logs,range,config,now,channels,filtered)
      const {bill} = costs
      return {
        costs:{apiCalls:bill.apiCount,billed:bill.actualCount,estimated:bill.apiCostCount-bill.actualCount,
          unpriced:bill.apiCount-bill.apiCostCount,listCovered:bill.officialCount},
        comparison:livePosterValue(costs,rate,{logs,range,config}),
      }
    }),
  }
}

type Snapshot = NonNullable<ReturnType<typeof selectPosterReport>>
function Editor({initial,close}:{initial:Snapshot; close:()=>void}) {
  const {i18n}=useTranslation()
  const copy=useMemo(()=>posterCopy(i18n.language),[i18n.language])
  const [current,setCurrent]=useState(initial)
  const {data,comparison,report,styles,style}=current
  const types=posterTypes(current)
  const art=useArtwork(styles)
  const showsTools=style==='mixer'||style==='receipt'
  const ready=!!art[style]
  const [name,setName]=useState('')
  const [hide,setHide]=useState(false)
  const [status,setStatus]=useState<Status>('')
  const [busy,setBusy]=useState(false)
  const dialog=useRef<HTMLDialogElement>(null)
  const canvas=useRef<HTMLCanvasElement>(null)
  // Never supply prices to a locked thumbnail, even when a different bill is open.
  const previews=useMemo(()=>styles.map(id=>({
    id, content:posterContent(data,copy,name,hide,id,style===id && isAmountPoster(id)?comparison:undefined),
  })),[copy,data,name,hide,styles,style,comparison])
  const content=previews.find(item=>item.id===style)!.content
  const fileName=filename(content,style)
  const canShare=canForward()
  function changeReport(next:PosterReport) {
    if (next===report || busy) return
    const selected=selectPosterReport(current,next)
    if (!selected) return
    setStatus('')
    setCurrent(selected)
  }
  useEffect(()=>{
    const el=dialog.current!
    el.showModal()
    return ()=>el.close()
  },[])
  async function act(action:'copy'|'caption'|'save'|'share') {
    const image=canvas.current!
    setBusy(true)
    setStatus('')
    try {
      if (action==='copy') {
        await copyImage(image)
        setStatus('copied')
      } else if (action==='caption') {
        await navigator.clipboard.writeText(content.caption)
        setStatus('captionCopied')
      } else if (action==='share') {
        await forward(image,content,style)
      } else if (isTauri) {
        const saved=await invoke<boolean>('save_usage_poster',{filename:fileName,dataUrl:image.toDataURL('image/png')})
        if (saved) setStatus('saved')
      } else {
        const a=document.createElement('a')
        a.download=fileName
        a.href=URL.createObjectURL(await png(image))
        a.click()
        setTimeout(()=>URL.revokeObjectURL(a.href),30000)
        setStatus('downloading')
      }
    } catch (error) {
      if (!(action==='share' && error instanceof DOMException && error.name==='AbortError'))
        setStatus(action==='caption'?'manual':action==='copy'?'copyFailed':action==='share'?'shareFailed':'failed')
    } finally { setBusy(false) }
  }

  return createPortal(<dialog ref={dialog} className="usage-poster" aria-labelledby="poster-title" onCancel={close}>
    <div className="poster-board" data-current={style}>
      <div className="poster-types" role="group" aria-label={copy('posterType')}>
        {types.map((id,index)=><button key={id} data-report={id} disabled={busy} aria-pressed={id===report}
          tabIndex={id===report?0:-1} onClick={()=>changeReport(id)}
          onKeyDown={e=>{
            const offset=e.key==='ArrowLeft'?-1:e.key==='ArrowRight'?1:0
            if (!offset) return
            e.preventDefault()
            const next=types[(index+offset+types.length)%types.length]
            e.currentTarget.parentElement?.querySelector<HTMLButtonElement>(`[data-report="${next}"]`)?.focus()
            changeReport(next)
          }}>
          <Icon name={id}/>{copy(typeLabels[id])}
        </button>)}
      </div>
      {styles.length>1 && <div className="poster-styles" role="group" aria-label={copy('style')}>
        {previews.map(({id,content:preview})=><button key={id} data-style={id} aria-pressed={style===id}
          disabled={busy} title={copy(isAmountPoster(id)?'moneyPreview':id)}
          onClick={()=>{setCurrent({...current,style:id});setStatus('')}}>
          {isAmountPoster(id) && style!==id ?
            <span className="poster-locked"><img src={art[id]?.hero.src} alt=""/><Icon name="lock"/></span> :
            <Preview style={id} content={preview} art={art[id]} small/>}
          <span>{copy(id)}</span>{style===id && <Icon name="check"/>}
        </button>)}
      </div>}
      <div className="poster-preview">
        <Preview style={style} content={content} art={art[style]} canvasRef={canvas}/>
      </div>
    </div>
    <div className="poster-panel">
      <header>
        <h2 id="poster-title">{copy('open')}</h2>
        <button aria-label={copy('close')} onClick={close}><Icon name="close"/></button>
      </header>
      <div className="poster-selection" aria-live="polite">
        <h3>{copy(style)}</h3>
        <p>{content.dates}{data.filtered && ' · '+copy('filtered')}</p>
      </div>
      <div className="poster-summary">
        {content.details ? <>
          <strong className="poster-highlight">{content.details[0]}</strong>
          <p>{content.details[1]}</p>
        </> : <>
          <strong>{copy('total')} {content.exact(data.total)}</strong>
          <p>{copy('days')} {content.exact(data.days)} · {copy('calls')} {content.exact(data.calls)}
            {data.excluded>0 && ' · '+copy('excluded')+' '+content.exact(data.excluded)}</p>
        </>}
      </div>
      <fieldset disabled={busy} onChange={()=>setStatus('')}>
        <label className="poster-name">{copy('name')}
          <input type="text" value={name} autoComplete="off" placeholder={copy('placeholder')}
            maxLength={18} onChange={e=>setName(e.target.value)}/>
        </label>
        {showsTools && data.agents.length>0 && <label className="poster-hide"><input type="checkbox" checked={hide} onChange={e=>setHide(e.target.checked)}/>{copy('hide')}</label>}
      </fieldset>
      <p className="poster-privacy"><Icon name="lock"/>{copy(isAmountPoster(style)?'privacyValue':'privacy')}</p>
      <div role="status">{status && copy(status)}</div>
      {status==='manual' && <textarea rows={5} readOnly aria-label={copy('caption')} value={content.caption} onFocus={e=>e.target.select()}/>}
      <footer aria-busy={busy}>
        <div className="poster-output">PNG <span>1080 × 1440 px</span></div>
        <button disabled={busy||!ready} className="poster-save" onClick={()=>act('save')}><Icon name="save"/>{copy('save')}</button>
        {canShare && <ShareButton className="poster-share" disabled={busy||!ready} send={()=>act('share')}>
          <Icon name="open"/>{copy('share')}</ShareButton>}
        <button disabled={busy||!ready} onClick={()=>act('copy')}><Icon name="copy"/>{copy('copy')}</button>
        <button disabled={busy} onClick={()=>act('caption')}><Icon name="caption"/>{copy('caption')}</button>
      </footer>
    </div>
  </dialog>, document.body)
}

export default function UsagePoster(props:Props) {
  const {i18n}=useTranslation()
  const copy=useMemo(()=>posterCopy(i18n.language),[i18n.language])
  const [snapshot,setSnapshot]=useState<Snapshot|null>(null)
  const first='snapshot' in props ? reportStyles(props.report,props.snapshot)[0] : undefined
  if ('snapshot' in props && !first) return null
  const reason='snapshot' in props ? null : props.scanning ? 'scanning'
    : props.logs.some(r=>r.usageAvailable!==false && r.totalTokens>0) ? null : 'empty'
  function open() {
    const source=capture(props)
    if (source) setSnapshot(selectPosterReport(source,props.report))
  }
  return <>
    {'snapshot' in props && props.quick && first ?
      <ReportActions data={props.snapshot} style={first} copy={copy}
        open={open}/> :
      <button className="poster-open" aria-haspopup="dialog" disabled={!!reason}
        title={copy(reason??'open')} onClick={open}>
        <Icon name="open"/><span>{copy('open')}</span>
      </button>}
    {snapshot && <Editor initial={snapshot} close={()=>setSnapshot(null)}/>}
  </>
}
