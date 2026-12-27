import ChangeTable from './ChangeTable'
import FollowUp from './FollowUp'
import ReportEvidence from './ReportEvidence'
import ReportGuide from './ReportGuide'
import UsagePoster from './UsagePoster'
import { validPoster } from './posterData'
import { valueFromEvidence } from './posterValue'
import { CoverageSummary } from './CoverageSummary'
import { coverageExport } from './coverage'
import { frozenRows, traceKey } from './reportTrace'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { invoke, isTauri } from '../../lib/tauri'
import { logsForRange, type RequestLog } from '../../lib/usageMetrics'
import type { LocalChannels } from '../../lib/localChannels'
import type { BillingConfig } from '../../lib/billingTypes'
import type { LogScope } from '../../stores/appStore'
import { useSources } from '../../stores/sourceStore'
import { reportRange, type ReportPeriod } from './reportData'
import { evidenceLabels, hasReportFilters, prepareReport, templates, type Selection, type Template } from './aiReport'
import { sourceAccess, useReportJobs, type ReportDraft, type SavedReport } from './reportJobs'
import './reportStudio.css'

type Cli = {id:string;version:string;supported:boolean}
type Props = {
  logs:RequestLog[]; scope:LogScope; config:BillingConfig; snapshot?:LocalChannels
  allLogs:RequestLog[]; active:boolean
}
const errors:Record<string,string[]> = {
  missing:['找不到 CLI，请检查安装。','CLI not found. Check installation.'],
  unsupported:['当前版本不支持隔离运行。','This version does not support isolated runs.'],
  busy:['已有任务运行中。','A task is already running.'],
  cancelled:['已取消，未保存报告。','Cancelled. No report saved.'],
  cancel:['未能确认取消，请重试。','Cancellation not confirmed. Retry.'],
  timeout:['等待超过 3 分钟。请检查所选 CLI 的服务地址、网络和证书。','Timed out after 3 minutes. Check the CLI endpoint, network and certificates.'],
  network:['无法连接智能体服务，请检查 CLI 的服务地址及网络。','Check the CLI endpoint and network connection.'],
  tls:['无法验证服务证书，请检查服务端证书链。','Unable to verify the provider certificate chain.'],
  provider_limit:['服务商拒绝了请求大小（413）。请检查网关限制或缩小范围。','Provider rejected the request size (413). Check gateway limits or reduce the range.'],
  invalid:['返回格式、数字或证据引用不符合要求，未保存。可切换智能体或复制材料。','Invalid format, numbers or evidence. Switch agents or copy the materials.'],
  claude_login:['隔离模式下没有可用的 Claude 登录。如果终端使用自定义服务，请核对服务地址，勾选「使用 Claude 用户配置」后再生成。','No Claude login in isolated mode. If your terminal uses a custom provider, verify its address and select “Use Claude user settings” before retrying.'],
  claude_auth:['Claude 用户配置的认证失败。请在终端检查登录或服务密钥。','Claude user settings failed authentication. Check the CLI login or provider credentials.'],
  claude_config:['无法安全读取 Claude 配置，请检查配置目录、settings.json 和服务地址。','Check the Claude settings directory, settings.json and service URL.'],
  claude_endpoint:['服务地址返回网页或重定向，已停止生成，未发送报告。请检查 ANTHROPIC_BASE_URL 和服务商域名。','The endpoint returned a web page or redirect. No report was sent. Check ANTHROPIC_BASE_URL and the provider domain.'],
  claude_network:['无法连接 Claude 用户配置中的服务。请检查网络和 ANTHROPIC_BASE_URL，确认该地址支持 Messages API。','Cannot reach the configured Claude service. Check your connection and confirm ANTHROPIC_BASE_URL supports the Messages API.'],
  auth:['请先在终端登录所选 CLI。','Sign in to the CLI in your terminal.'],
  quota:['所选智能体额度不足。','Agent quota unavailable.'],
  too_large:['报告过大，请缩小范围。','Report too large. Narrow the range.'],
  access:['数据源授权已变更，请重新预览。','Source access changed. Review again.'],
  failed:['生成失败，可重试或复制材料。','Generation failed. Retry or copy the materials.'],
}
function Result({entry,lang,logs,config}:{entry:SavedReport;lang:number;logs:RequestLog[];config:BillingConfig}) {
  const {result,ids,scope}=entry
  const [evidence,setEvidence]=useState(ids[0])
  const [copied,setCopied]=useState(false)
  const zh=lang===0
  const {E1,E2,E3}=entry.evidence
  const metrics=[
    ['Token',entry.tokens],
    [zh?'调用':'Calls',entry.calls],
    [zh?'较上期增减':'Token change',E1.change?.delta],
    [zh?'活跃分钟':'Active minutes',E2.activeMinutes],
    ...(E3?[[zh?'会话':'Sessions',E3.sessions]]:[]),
  ] as const
  return <article className="ai-result">
    <div className="ai-row"><h2>{templates[entry.template][lang]}</h2>
      {validPoster(entry.poster) && entry.poster.total===entry.tokens && entry.poster.capturedAt===entry.asOf &&
        entry.poster.start===scope.start && entry.poster.end===scope.end && entry.poster.calls+entry.poster.excluded===entry.calls &&
        <UsagePoster snapshot={entry.poster} report={entry.template} quick
          comparison={valueFromEvidence(entry.evidence.E5,entry.poster.filtered,entry.calls,entry)}/>}
      <button className="report-control" onClick={async()=>{
        const text=[scope.start+' – '+scope.end,...metrics.map(([k,v])=>k+' · '+(v?.toLocaleString()??'—')),...(E1.coverage?coverageExport(E1.coverage,zh).map(row=>row.join(' · ')):[]),result.summary,...result.findings.map(f=>f.title+' · '+f.analysis+' ['+f.evidenceIds.join(', ')+']'),
          ...result.recommendations,...result.limitations].join('\n\n')
        try {await navigator.clipboard.writeText(text);setCopied(true)} catch {window.getSelection()?.selectAllChildren(document.querySelector('.ai-result')!)}
      }}>{copied?(zh?'已复制':'Copied'):(zh?'复制报告':'Copy report')}</button></div>
    <small>{scope.start} — {scope.end} · {entry.cli} · {new Date(entry.asOf).toLocaleString()}</small>
    <dl className="ai-numbers">{metrics.map(([label,value])=><div key={label}>
      <dt>{label}</dt><dd>{value?.toLocaleString()??'—'}</dd>
    </div>)}</dl>
    {E1.coverage?<CoverageSummary data={E1.coverage} zh={zh}/>:<small>{zh?'旧版报告，文字中的数字未经核验。':'Legacy report. Numbers in prose are unverified.'}</small>}
    <p className="ai-summary">{result.summary}</p>
    {result.findings.map((f,i)=><section key={i}>
      <b>{f.title}</b><p>{f.analysis}</p>
      {f.evidenceIds.map((id,index)=><button key={index} className="report-link" onClick={()=>{
        setEvidence(id);document.getElementById('ai-evidence')?.scrollIntoView({block:'nearest'})
      }}>{id} · {evidenceLabels[id][lang]} ↘</button>)}
    </section>)}
    {[[zh?'建议':'Suggestions',result.recommendations],[zh?'数据限制':'Limitations',result.limitations]].map(([title,items])=>
      Array.isArray(items) && items.length>0 && <section key={String(title)}><b>{title}</b>{items.map((v,i)=><p key={i}>{v}</p>)}</section>)}
    <section id="ai-evidence">
      <b>{zh?'生成时的统计依据':'Evidence at generation'}</b>
      <div className="ai-row">{ids.map(id=><button className="report-control" key={id} aria-pressed={id===evidence} onClick={()=>setEvidence(id)}>{id} · {evidenceLabels[id][lang]}</button>)}</div>
      <ReportEvidence key={evidence} entry={entry} id={evidence} logs={logs} config={config} zh={zh}/>
      <details key={'raw'+evidence}><summary>{evidenceLabels[evidence][lang]} · {zh?'原始统计':'Snapshot'}</summary>
        <pre>{JSON.stringify(entry.evidence[evidence],null,2)}</pre>
      </details>
    </section>
  </article>
}

export default function ReportStudio({logs,scope,config,snapshot,allLogs,active}:Props) {
  const {i18n}=useTranslation()
  const zh=i18n.language.startsWith('zh'), lang=zh?0:1
  const access=useSources(sourceAccess)
  const [manual,setManual]=useState(false)
  const [clis,setClis]=useState<Cli[]>([])
  const [checked,setChecked]=useState(false)
  const [cli,setCli]=useState(()=>{
    try {return localStorage.getItem('tokentier.report.cli')||''} catch {return ''}
  })
  const [useClaudeSettings,setUseClaudeSettings]=useState(false)
  const [template,setTemplate]=useState<Template>('summary')
  const [period,setPeriod]=useState<ReportPeriod>('current')
  const [fields,setFields]=useState<Selection>({prices:false,groups:true,projects:false,sessions:false,quota:false})
  const [draft,setDraft]=useState<ReportDraft>()
  const [copied,setCopied]=useState(false)
  const preview=useRef<HTMLTextAreaElement>(null)
  const {selected,history,running,error,retry,unsaved,start,cancel,remove}=useReportJobs()
  const result=history.find(r=>r.id===selected && r.access===access)
  const pick=(id?:string)=>{useReportJobs.setState({selected:id,error:undefined,retry:undefined});setDraft(undefined);setCopied(false)}
  useEffect(()=>{
    let live=true
    const request = isTauri?invoke<Cli[]>('report_clis'):Promise.resolve([])
    request.then(list=>{if(live)setClis(list)}).catch(()=>{}).finally(()=>{if(live)setChecked(true)})
    return ()=>{live=false}
  },[])
  const usable=clis.filter(c=>c.supported)
  const selectedCli=usable.find(c=>c.id===cli)??usable[0]
  const claudeUserSettings=selectedCli?.id==='claude' && useClaudeSettings
  const periods=zh?{current:'当前筛选',week:'周报 · 近 7 天',month:'月报 · 本月至今',year:'年报 · 今年至今'}:
    {current:'Current range',week:'Last 7 days',month:'Month to date',year:'Year to date'}
  const labels=zh?{groups:'模型与工具',projects:'匿名项目',sessions:'会话分布',prices:'费用与定价覆盖',quota:'设备当前额度'}:
    {groups:'Models & tools',projects:'Anonymous projects',sessions:'Session sizes',prices:'Costs & coverage',quota:'Current quota'}
  const now=new Date()
  const range=reportRange(period,scope,now)
  const within=useMemo(()=>{
    const cutoff=new Date().getTime()/1000
    return logsForRange(logs,new Date(range.start+'T00:00:00'),new Date(range.end+'T00:00:00'))
      .filter(row=>row.timestampSecs<=cutoff)
  },[logs,range.start,range.end])
  const enabled=(fields.sessions||template!=='sessions') && (fields.prices||template!=='costs')
  const pending=access && draft?.access===access?draft:undefined
  const edit=()=>pick()
  const last=history.find(r=>r.access===access && r.cli===selectedCli?.id && !!r.claudeUserSettings===claudeUserSettings)
  const saveSummary=()=>{
    if (!pending || sourceAccess()!==pending.access) return
    const {evidence,asOf,tokens,calls}=pending.data
    const text=[asOf,calls.toLocaleString()+(zh?' 次调用':' calls'),(tokens?.toLocaleString()??'—')+' Token',
      ...coverageExport(evidence.E1.coverage,zh).map(r=>r.join(' · ')),JSON.stringify(evidence,null,2)].join('\n')
    const link=document.createElement('a')
    link.href=URL.createObjectURL(new Blob([text],{type:'text/plain;charset=utf-8'}))
    link.download='TokenTier-'+pending.scope.start+'-'+pending.scope.end+'.txt'
    link.click()
    setTimeout(()=>URL.revokeObjectURL(link.href),30000)
  }
  return <div className="ai-studio">
    <div>
    {manual && pending && <ReportGuide content={pending.data.manual} close={()=>setManual(false)}/>}
    {running && <div role="status" className="ai-row ai-status"><span className="material-symbols-outlined">hourglass_top</span>
      {running.cli} · {running.calls.toLocaleString()} {zh?'次调用，等待智能体返回…':'calls · waiting for agent…'}
      <button className="report-control" onClick={cancel}>{zh?'取消生成':'Cancel'}</button></div>}
    {error && <p role="alert">{(Object.hasOwn(errors,error)?errors[error]:errors.failed)[lang]}</p>}
    {error && !pending && retry && access && retry.access===access && <button className="report-control" onClick={()=>{
      setDraft(retry);setTemplate(retry.template);setPeriod(retry.period);setFields(retry.fields)
    }}>{zh?'恢复上次生成快照':'Restore previous snapshot'} · {retry.scope.start} — {retry.scope.end}</button>}
    {unsaved && <p role="alert">{zh?'本机存储失败，刷新后更改可能丢失。':'Storage unavailable. Changes may be lost on reload.'}</p>}
    {result ? <Result entry={result} key={result.id} lang={lang} logs={allLogs} config={config}/> : <>
      <h2>{zh?'生成 AI 报告':'Create an AI report'}</h2>
      <fieldset disabled={!!running||!!pending}>
        <div className="ai-templates">{(Object.keys(templates) as Template[]).map(key=>
          <button key={key} aria-pressed={key===template} onClick={()=>{
            setTemplate(key);setFields({...fields,sessions:key==='sessions',prices:key==='costs'})
          }}>{templates[key][lang]}</button>)}</div>
        <p>{templates[template][lang+2]}</p>
        <div className="ai-row">
          <label>{zh?'时间范围':'Period'}<select value={period} onChange={e=>setPeriod(e.target.value as ReportPeriod)}>
            {Object.entries(periods).map(([k,v])=><option key={k} value={k}>{v}</option>)}</select></label>
          {!pending && enabled && <UsagePoster logs={within} range={range} scanning={!active||!access}
            filtered={hasReportFilters(scope)} byTool={fields.groups} report={template}
            sessions={fields.sessions} pricing={fields.prices?{config,channels:snapshot}:undefined}/>}
        </div>
      </fieldset>
      <fieldset disabled={!!running}>
        <div className="ai-row">
          <label>{zh?'智能体':'Agent'}<select value={selectedCli?.id??''} disabled={!usable.length} onChange={e=>{setCli(e.target.value);setUseClaudeSettings(false)}}>
            {!usable.length&&<option value="">{!checked?'…':zh?'手动复制':'Copy manually'}</option>}
            {clis.map(c=><option key={c.id} disabled={!c.supported} value={c.id}>{c.id==='codex'?'Codex':'Claude Code'} · {c.version}</option>)}</select></label>
        </div>
        {selectedCli?.id==='claude' && <div className="ai-row">
          <label><input type="checkbox" checked={useClaudeSettings} onChange={e=>setUseClaudeSettings(e.target.checked)}/>
            {zh?'使用 Claude 用户配置（含自定义服务）':'Use Claude user settings, including custom providers'}</label>
        </div>}
        {checked && clis.map(c=><small key={c.id}>{c.id==='codex'?'Codex':'Claude Code'} · {c.version|| (zh?'未检测到':'Not detected')}
          {c.version && (c.supported?(zh?' · 版本支持':' · Supported version'):(zh?' · 版本不支持':' · Unsupported version'))}</small>)}
        {selectedCli && <small>{zh?'实验性 · 当前登录和网络未验证 · 最近成功':'Experimental · Sign-in and network unverified · Last success'} {last?new Date(last.completedAt??last.asOf).toLocaleString():'—'}</small>}
        {error && <details open><summary>{zh?'排障与恢复':'Troubleshooting'}</summary>
          <p>{zh?'检查终端登录、额度及服务地址。使用自定义服务时，请核对 Claude 用户配置。可保留快照切换智能体或复制材料，不会自动重试。':'Check terminal login, quota, and provider settings. Switch agents or copy this snapshot. No automatic retries.'}</p></details>}
      </fieldset>
      <fieldset disabled={!!running||!!pending}>
        <div className="ai-row">{(Object.keys(labels) as (keyof Selection)[]).map(key=>
          <label key={key}><input type="checkbox" checked={fields[key]} disabled={key==='quota'&&!snapshot}
            onChange={e=>setFields({...fields,[key]:e.target.checked})}/>{labels[key]}</label>)}</div>
      </fieldset>
      {!pending && <p>{range.start} — {range.end} · {within.length.toLocaleString()} {zh?'次调用':'calls'}</p>}
      {!selectedCli && checked && <p>{zh?'未检测到可隔离运行的 CLI。可预览并复制给自己的智能体。':'No supported isolated CLI. Preview and copy for your agent.'}</p>}
      <p>{zh?'只提供汇总，不含会话正文。生成时智能体可能向云端发送材料并消耗额度。':'Aggregates only, no transcripts. Generation may send materials to a cloud provider and consume quota.'}</p>
      {claudeUserSettings ? <small>{zh?'将先检查自定义服务的模型接口，不附带密钥或报告。Claude Code 将加载用户配置，可能向其中的第三方服务发送报告材料。请确认信任该配置。':'The custom model endpoint is checked without a key or report. Claude Code may send report data to a third party. Only proceed if you trust your user settings.'}</small> : selectedCli&&<small>{zh?'使用 CLI 自带登录，不继承环境中的 API 密钥或自定义服务地址。':'Uses CLI sign-in without environment API keys or custom endpoints.'}</small>}
      <div className="ai-review">
      {!enabled?<p>{zh?'请勾选此模板所需的会话或费用字段。':'Enable the session or cost field required for this template.'}</p>:
        !pending ? <button className="guide-primary" disabled={!within.length||!!running||!active||!access} onClick={()=>{
          const current={...scope,...range}
          const data=prepareReport(logs,current,config,fields,template,zh,new Date(),snapshot)
          const trace=fields.sessions||fields.projects?traceKey(frozenRows(logs,current,new Date(data.asOf))).catch(()=>undefined):Promise.resolve(undefined)
          setDraft({data,scope:current,access,trace,fields,period,template}); setCopied(false)
        }}>{zh?'预览报告材料':'Review materials'} →</button>:
        <>
          <div className="ai-row"><b>{pending.scope.start} — {pending.scope.end} · {pending.data.calls.toLocaleString()} {zh?'次调用':'calls'}</b>
            <button className="report-link" disabled={!!running} onClick={edit}>{zh?'重新选择':'Edit'}</button></div>
          <small>{new Date(pending.data.asOf).toLocaleString()} · {(selectedCli?pending.data.prompt:pending.data.manual).length.toLocaleString()} {zh?'字符':'characters'}</small>
          <p>{pending.data.tokens?.toLocaleString()??'—'} Token · {zh?'本机数字摘要':'Local summary'}</p>
          <CoverageSummary data={pending.data.evidence.E1.coverage} zh={zh}/>
          {pending.data.evidence.E4 && <details>
            <summary>{zh?'匿名项目两期对照':'Anonymous project comparison'}</summary>
            <ChangeTable anonymous zh={zh} list={pending.data.evidence.E4}/>
          </details>}
          <div className="ai-row">
            {pending.data.poster && <UsagePoster snapshot={pending.data.poster} report={pending.template}
              comparison={valueFromEvidence(pending.data.evidence.E5,pending.data.poster.filtered,pending.data.calls,
                {scope:pending.scope,posterTrend:pending.data.posterTrend})}/>}
            <button className="report-link" onClick={saveSummary}>{zh?'保存本机摘要':'Save local summary'}</button>
            <button className="report-link" disabled={!!running} onClick={()=>setManual(true)}>{zh?'复制并打开其他应用':'Copy & open another app'} ↗</button>
          </div>
          <textarea ref={preview} readOnly aria-label={zh?'分析材料':'Analysis materials'} value={selectedCli?pending.data.prompt:pending.data.manual}/>
          <div className="ai-row">
            <button className="report-control" onClick={async()=>{
              try{await navigator.clipboard.writeText(preview.current!.value);setCopied(true)}catch{preview.current?.select()}
            }}>{copied?(zh?'已复制':'Copied'):(zh?'复制材料':'Copy materials')}</button>
            {selectedCli&&<button className="guide-primary" disabled={!!running||!access} onClick={async()=>{
              const {calls,tokens,asOf,ids,evidence,poster,posterTrend}=pending.data
              try {localStorage.setItem('tokentier.report.cli',selectedCli.id)} catch { /* optional preference */ }
              const trace=await pending.trace
              void start({trace,calls,tokens,asOf,ids,evidence,poster,posterTrend,access,claudeUserSettings,scope:pending.scope,cli:selectedCli.id,template,id:crypto.randomUUID()},pending)
            }}>{zh?'生成 AI 报告':'Generate report'}</button>}
          </div>
        </>}
      </div>
    </>}
    <FollowUp key={'review-'+result?.id} entry={result} logs={allLogs} config={config} zh={zh}/>
    </div>
    <aside><div className="ai-row"><h2>{zh?'本机历史':'Local history'}</h2>
      <button className="report-link" disabled={!!running} onClick={edit}>＋ {zh?'新报告':'New'}</button></div>
      <small>{zh?'仅保留最近 30 份结果和统计快照':'Last 30 results & snapshots only'}</small>
      {!history.length&&<p>{zh?'生成后会保存在这里。':'Completed reports appear here.'}</p>}
      {history.map(row=><div key={row.id} className="ai-history">
        <button disabled={row.access!==access||!!running} aria-pressed={row.id===selected} onClick={()=>pick(row.id)}>
          {row.access===access?<>{templates[row.template][lang]} · {row.cli}<small>{row.scope.start} — {row.scope.end}</small></>:
          (zh?'数据源授权已变更':'Source access changed')}</button>
        <button title={zh?'删除报告':'Delete report'} onClick={()=>remove(row.id)}><span className="material-symbols-outlined">delete</span></button>
      </div>)}
    </aside>
  </div>
}
