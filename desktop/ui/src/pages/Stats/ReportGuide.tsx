import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAgentInstallations } from '../../lib/detectedAgents'
import { invoke, isTauri } from '../../lib/tauri'
import { logsForRange, type RequestLog } from '../../lib/usageMetrics'
import { quotaSummary } from '../../lib/quotaHistory'
import type { LocalChannels } from '../../lib/localChannels'
import type { BillingConfig } from '../../lib/billingTypes'
import { comparisonLogs, localDay, type Range } from './insights'
import { reportData, reportRange, type ReportPeriod } from './reportData'
import './reportGuide.css'

const agents: Record<string,string> = {
  codex_desktop:'Codex', claudecode_desktop:'Claude', minimax:'MiniMax Code', workbuddy:'WorkBuddy',
  codebuddy:'CodeBuddy', grokbuild:'Grok Build', windsurf:'Windsurf', vscode:'VS Code', hermes_desktop:'Hermes',
  codex:'Codex CLI', claudecode:'Claude Code CLI', opencode:'OpenCode', openclaw:'OpenClaw', hermes_agent:'Hermes CLI',
}
type Props = {
  sourceLogs:RequestLog[]; range:Range; config:BillingConfig; snapshot?:LocalChannels
  filtered:boolean; close:()=>void
}

export default function ReportGuide({ sourceLogs,range,config,snapshot,filtered,close }:Props) {
  const { i18n } = useTranslation()
  const zh = i18n.language.startsWith('zh')
  const dialog = useRef<HTMLDialogElement>(null)
  const preview = useRef<HTMLTextAreaElement>(null)
  const installed = useAgentInstallations()
  const [apps,setApps] = useState<string[]>([])
  const [now] = useState(()=>new Date())
  const [step,setStep] = useState(0)
  const [period,setPeriod] = useState<ReportPeriod>('current')
  const [agent,setAgent] = useState('')
  const [fields,setFields] = useState({prices:true,groups:true,projects:false,quota:false})
  const [prompt,setPrompt] = useState(zh
    ? '请根据所附的 TokenTier 汇总数据，用中文生成一份简洁的 Markdown 使用报告。先总结本期变化，再分析模型与智能体的消耗、成本和使用高峰，最后给出两条可验证的优化建议。仅依据提供的数字，无需读取其他文件或联网。区分 API 实付与等效估价，按成本数据中的汇率统一展示。数据缺失或覆盖不足时注明，切勿推测账单或节省金额。'
    : 'Write a concise Markdown usage report from the attached TokenTier aggregates only. Compare periods, explain leading models, agents, costs and peak activity, then give two measurable suggestions. No file or web access. Separate API spend from equivalent estimates and use the supplied exchange rate for comparisons. Flag gaps and never infer bills or savings.')
  const [status,setStatus] = useState('')
  const [busy,setBusy] = useState(false)
  useEffect(()=>{
    const el = dialog.current!
    el.showModal()
    if (isTauri) void invoke<string[]>('report_apps').then(setApps).catch(()=>{})
    return ()=>el.close()
  },[])
  const periods = zh ? {current:'所选日期',week:'近 7 天 · 周报',month:'本月 · 月报',year:'今年 · 年报'}
    : {current:'Selected dates',week:'Last 7 days',month:'This month',year:'Year to date'}
  const selected = useMemo(()=>reportRange(period,range,now),[period,range,now])
  const logs = useMemo(()=>logsForRange(sourceLogs,new Date(selected.start+'T00:00:00'),new Date(selected.end+'T00:00:00')),[sourceLogs,selected])
  const quota = useMemo(()=>quotaSummary(snapshot,now.getTime()/1000),[snapshot,now])
  const reviewing=step>0
  const payload = useMemo(()=>reviewing ? ({
    ...reportData(logs,comparisonLogs(sourceLogs,selected,now),config,selected,fields,snapshot,now),
    filtered, asOfDay:localDay(now),
    currentDeviceQuota: fields.quota && quota ? quota : undefined,
  }) : null,[reviewing,logs,sourceLogs,selected,config,fields,now,filtered,quota,snapshot])
  const content = prompt.trim()+'\n\n'+(zh
    ? '以下为统计数据。previous 为等长上期，当天按相同时刻截取。分组只列前十，计价覆盖量见 pricedCalls 和 actualCalls。'
    : 'Statistics only. previous covers an equal prior period with the same time cutoff today. Top ten per group. See pricedCalls and actualCalls for coverage.')+
    (fields.prices ? (zh
      ? ' 人民币按 cnyPerUsd 换算为美元，其他币种单列。inferredCalls 仅用于估算对比。estimatedCost 为区间套餐折算加 API 调用费用。请区分账单与估算，注明未覆盖调用，不要把等效价、缓存节约或仅参考套餐计入支出。'
      : ' Convert CNY to USD using cnyPerUsd. Keep other currencies separate. Use inferredCalls for estimated comparisons only. estimatedCost includes prorated plans and API calls. Separate bills from estimates and note missing coverage. Never add equivalents, cache savings or reference-only plans to spend.') : '')+
    '\n\n'+JSON.stringify(payload,null,2)
  useEffect(()=>{
    if (step===1) preview.current?.focus()
    if (step===2) dialog.current?.querySelector<HTMLButtonElement>('footer .guide-primary')?.focus()
  },[step])
  const keys = Object.keys(agents).sort((a,b)=>Number(apps.includes(b)||installed[b])-Number(apps.includes(a)||installed[a]))
  const canOpen = apps.includes(agent)
  const labels = zh ? {prices:'费用与计价覆盖',groups:'模型和智能体',projects:'匿名项目排行',quota:'当前设备额度'}
    : {prices:'Costs & coverage',groups:'Models & agents',projects:'Anonymous projects',quota:'Current device quota'}
  const name = agents[agent] || (zh?'自己的智能体':'your agent')
  const destination = agent==='codex' || agent==='claudecode' || agent==='hermes_agent'
    ? (zh?'先在终端启动智能体的交互会话，请勿将内容直接粘贴到命令行。':'Start an interactive agent chat in your terminal. Do not paste into a shell.')
    : ['grokbuild','vscode','windsurf'].includes(agent)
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
    <ol>{(zh?['选择数据','预览与交接','生成报告']:['Select data','Review','Generate']).map((s,i)=>
      <li key={s} aria-current={i===step?'step':undefined}>{i+1} {s}</li>)}</ol>
    <div className="guide-scroll">
      <p className="guide-privacy"><span className="material-symbols-outlined">lock</span>{zh
        ? '报告数据仅在本机整理，TokenTier 不会将报告数据或提示词上传至服务器。由你粘贴并发送给所选智能体。若使用云端模型，该智能体可能会将内容发送至其服务商。'
        : 'TokenTier prepares the report locally and never uploads its data or prompt to a server. You paste and submit it yourself. A cloud-backed agent may send it to its provider.'}</p>
      {step===0 && <>
        <div className="guide-selects">
          <label>{zh?'报告范围':'Range'}<select value={period} onChange={e=>setPeriod(e.target.value as ReportPeriod)}>
            {Object.entries(periods).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
          <label>{zh?'生成报告的智能体':'Your agent'}<select value={agent} onChange={e=>setAgent(e.target.value)}>
            <option disabled value="">{zh?'选择智能体':'Choose an agent'}</option>
            {keys.map(k=><option key={k} value={k}>{agents[k]}{apps.includes(k) ? (zh?' · 可打开':' · Open app') : installed[k] ? (zh?' · 已检测':' · Detected') : ''}</option>)}
            <option value="other">{zh?'其他智能体 · 手动粘贴':'Other agent · Paste manually'}</option></select></label>
        </div>
        <p>{selected.start} – {selected.end} · {logs.length.toLocaleString()} {zh?'次调用':'calls'}{filtered && (zh?' · 已应用当前筛选':' · Filtered')}</p>
        <fieldset><legend>{zh?'在用量汇总中加入':'Include with usage totals'}</legend>
          {(Object.keys(fields) as (keyof typeof fields)[]).map(k=>k==='quota' && !quota ? null :
            <label key={k}><input type="checkbox" checked={fields[k]} onChange={()=>setFields({...fields,[k]:!fields[k]})}/>{labels[k]}</label>)}
        </fieldset>
        <p>{zh?'汇总中不含对话原文、账号、密钥和路径。项目与自定义模型使用代号。':'No messages, accounts, keys or paths. Projects and custom models use aliases.'}</p>
        <label>{zh?'报告提示词 · 可编辑':'Report prompt · Editable'}<textarea value={prompt} rows={5} onChange={e=>setPrompt(e.target.value)} /></label>
        {!logs.length && <p role="status">{zh?'该范围没有调用记录，请调整日期或筛选。':'No calls in this range. Adjust dates or filters.'}</p>}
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
      {step===0 && <button className="guide-primary" disabled={!agent||!prompt.trim()||!logs.length} onClick={()=>setStep(1)}>{zh?'预览报告材料':'Review materials'}</button>}
      {step===1 && <>
        {canOpen && <button onClick={()=>void handoff(false)} disabled={busy}>{zh?'仅复制':'Copy only'}</button>}
        <button className="guide-primary" disabled={busy} onClick={()=>void handoff(canOpen)}>{canOpen ? (zh?'复制并打开 ':'Copy & open ')+name : (zh?'复制提示词和数据':'Copy prompt & data')}</button>
      </>}
      {step===2 && <button className="guide-primary" onClick={close}>{zh?'完成':'Done'}</button>}
    </footer>
  </dialog>
}
