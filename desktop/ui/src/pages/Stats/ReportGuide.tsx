import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAgentInstallations } from '../../lib/detectedAgents'
import { invoke, isTauri } from '../../lib/tauri'
import './reportGuide.css'

const agents: Record<string,string> = {
  codex_desktop:'Codex', claudecode_desktop:'Claude', minimax:'MiniMax Code', workbuddy:'WorkBuddy',
  codebuddy:'CodeBuddy', cursor:'Cursor', windsurf:'Windsurf', vscode:'VS Code', hermes_desktop:'Hermes',
  codex:'Codex CLI', claudecode:'Claude Code CLI', opencode:'OpenCode', openclaw:'OpenClaw', hermes_agent:'Hermes CLI',
}
export default function ReportGuide({content,close}:{content:string;close:()=>void}) {
  const { i18n } = useTranslation()
  const zh = i18n.language.startsWith('zh')
  const dialog = useRef<HTMLDialogElement>(null)
  const preview = useRef<HTMLTextAreaElement>(null)
  const installed = useAgentInstallations()
  const [apps,setApps] = useState<string[]>([])
  const [step,setStep] = useState(0)
  const [agent,setAgent] = useState('')
  const [status,setStatus] = useState('')
  const [busy,setBusy] = useState(false)
  useEffect(()=>{
    const el = dialog.current!
    el.showModal()
    if (isTauri) void invoke<string[]>('report_apps').then(setApps).catch(()=>{})
    return ()=>el.close()
  },[])
  useEffect(()=>{
    if (step===1) preview.current?.focus()
    if (step===2) dialog.current?.querySelector<HTMLButtonElement>('footer .guide-primary')?.focus()
  },[step])
  const keys = Object.keys(agents).sort((a,b)=>Number(apps.includes(b)||installed[b])-Number(apps.includes(a)||installed[a]))
  const canOpen = apps.includes(agent)
  const name = agents[agent] || (zh?'自己的智能体':'your agent')
  const destination = agent==='codex' || agent==='claudecode' || agent==='hermes_agent'
    ? (zh?'先在终端启动智能体的交互会话，请勿将内容直接粘贴到命令行。':'Start an interactive agent chat in your terminal. Do not paste into a shell.')
    : ['cursor','vscode','windsurf'].includes(agent)
      ? (zh?'打开编辑器的聊天面板，新建对话。':'Open a new conversation in the editor chat panel.')
      : (zh?'在智能体中新建对话。':'Start a new chat in your agent.')
  async function handoff(open:boolean) {
    setBusy(true)
    try {
      await navigator.clipboard.writeText(content)
    } catch {
      preview.current?.select()
      setStatus(zh?'无法写入剪贴板，已选中全文。请手动复制。':'Clipboard unavailable. Copy the selected text manually.')
      setBusy(false)
      return
    }
    let failed = false
    if (open) {
      try { await invoke('open_report_agent',{id:agent}) } catch { failed = true }
    }
    setBusy(false)
    setStep(2)
    setStatus(failed ? (zh?'内容已复制，应用未能自动打开。':'Copied. Open the app manually.') : '')
  }
  return <dialog ref={dialog} className="report-guide" onCancel={close} aria-labelledby="guide-title">
    <header><h2 id="guide-title">{zh?'用自己的智能体生成报告':'Create a report with your agent'}</h2>
      <button type="button" aria-label={zh?'关闭':'Close'} onClick={close}><span className="material-symbols-outlined">close</span></button></header>
    <ol>{(zh?['选择应用','预览与交接','生成报告']:['Choose app','Review','Generate']).map((s,i)=>
      <li key={s} aria-current={i===step?'step':undefined}>{i+1} {s}</li>)}</ol>
    <div className="guide-scroll">
      <p className="guide-privacy"><span className="material-symbols-outlined">lock</span>{zh
        ? '报告数据仅在本机整理，TokenTier 不会将报告数据或提示词上传至服务器。由你粘贴并发送给所选智能体。若使用云端模型，该智能体可能会将内容发送至其服务商。'
        : 'TokenTier prepares the report locally and never uploads its data or prompt to a server. You paste and submit it yourself. A cloud-backed agent may send it to its provider.'}</p>
      {step===0 && <>
        <div className="guide-selects">
          <label>{zh?'生成报告的智能体':'Your agent'}<select value={agent} onChange={e=>setAgent(e.target.value)}>
            <option disabled value="">{zh?'选择智能体':'Choose an agent'}</option>
            {keys.map(k=><option key={k} value={k}>{agents[k]}{apps.includes(k) ? (zh?' · 可打开':' · Open app') : installed[k] ? (zh?' · 已检测':' · Detected') : ''}</option>)}
            <option value="other">{zh?'其他智能体 · 手动粘贴':'Other agent · Paste manually'}</option></select></label>
        </div>
        <p>{zh?'沿用已预览的统计快照和字段，仅改为 Markdown 输出。':'Same snapshot and fields, with Markdown output.'}</p>
      </>}
      {step===1 && <>
        <label>{zh?'将复制以下完整内容':'Exact text to copy'} · {name}
          <textarea ref={preview} readOnly className="guide-preview" value={content} /></label>
        <p>{destination} {zh?'粘贴并确认发送。系统剪贴板可能在设备间同步。':'Paste and submit yourself. Your clipboard may sync across devices.'}</p>
      </>}
      {step===2 && <section>
        <h3>{zh?'已复制提示词和汇总数据':'Prompt and aggregates copied'}</h3>
        <p>{name} · {destination} {zh?'粘贴并核对内容，发送后在该智能体内查看 Markdown 报告。':'Paste, review and send. The Markdown report appears in that agent.'}</p>
        <p>{zh?'TokenTier 不会自动发送内容或读取生成结果。':'TokenTier does not submit the prompt or read the response.'}</p>
      </section>}
      {status && <p role="status">{status}</p>}
    </div>
    <footer>
      <button onClick={()=>{if(step===0) close(); else {setStep(step-1);setStatus('')}}} disabled={busy}>{step ? (zh?'上一步':'Back') : (zh?'取消':'Cancel')}</button>
      {step===0 && <button className="guide-primary" disabled={!agent} onClick={()=>setStep(1)}>{zh?'预览报告材料':'Review materials'}</button>}
      {step===1 && <>
        {canOpen && <button onClick={()=>void handoff(false)} disabled={busy}>{zh?'仅复制':'Copy only'}</button>}
        <button className="guide-primary" disabled={busy} onClick={()=>void handoff(canOpen)}>{canOpen ? (zh?'复制并打开 ':'Copy & open ')+name : (zh?'复制提示词和数据':'Copy prompt & data')}</button>
      </>}
      {step===2 && <button className="guide-primary" onClick={close}>{zh?'完成':'Done'}</button>}
    </footer>
  </dialog>
}
