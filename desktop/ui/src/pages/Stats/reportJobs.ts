import { create } from 'zustand'
import { invoke } from '../../lib/tauri'
import type { LogScope } from '../../stores/appStore'
import { useSources } from '../../stores/sourceStore'
import type { ReportPeriod } from './reportData'
import { type Selection, evidenceLabels, templates, validAnalysis, type prepareReport, type Analysis, type Evidence, type Template } from './aiReport'

const storageKey = 'tokentier.insight.reports.v1'
export type ReportMeta = {
  poster?:ReturnType<typeof prepareReport>['poster']
  posterTrend?:ReturnType<typeof prepareReport>['posterTrend']
  trace?:string
  completedAt?:string
  evidence:ReturnType<typeof prepareReport>['evidence']; id:string; claudeUserSettings:boolean; access:string; cli:string; scope:LogScope; template:Template; calls:number
  tokens:number|null; ids:Evidence[]; asOf:string
}
export type SavedReport = ReportMeta & {result:Analysis}

export function sourceAccess() {
  const {data,error} = useSources.getState()
  return !data || error ? '' : JSON.stringify([data.local.enabled,data.magpie.enabled,
    data.ccSwitch.enabled,data.quota.enabled,data.legacyEnabled,
    Object.entries(data.relays).filter(([,v])=>v?.enabled).map(([id])=>id).sort()])
}

function load():SavedReport[] {
  try {
    const list = JSON.parse(localStorage.getItem(storageKey) || '[]')
    return list.filter((r:SavedReport)=>r?.scope && Object.hasOwn(templates,r.template) &&
      r.evidence?.E1?.current && r.evidence?.E2 && Array.isArray(r.ids) &&
      r.ids.every(id=>Object.hasOwn(evidenceLabels,id)&&r.evidence[id]!=null) && validAnalysis(r.result,r.ids,!r.evidence.E1.coverage))
  } catch {return []}
}
function persist(history:SavedReport[]) {
  try {localStorage.setItem(storageKey,JSON.stringify(history)); return true}
  catch {return false}
}
// Kept in memory only while a job is running or recoverable, never in history.
export type ReportDraft = {
  data:ReturnType<typeof prepareReport>
  scope:LogScope
  access:string
  trace:Promise<string|undefined>
  fields:Selection
  template:Template
  period:ReportPeriod
}
type Jobs = {
  retry?:ReportDraft
  history:SavedReport[]
  selected?:string
  running?:ReportMeta
  error?:string
  unsaved?:boolean
  start:(meta:ReportMeta,draft:ReportDraft)=>Promise<void>
  cancel:()=>Promise<void>
  remove:(id:string)=>void
}
export const useReportJobs = create<Jobs>((set,get)=>({
  history:load(),
  start:async(meta,draft)=>{
    if (get().running || !meta.access || meta.access!==sourceAccess()) return
    set({running:meta,retry:draft,error:undefined,selected:undefined})
    try {
      const result = await invoke<Analysis>('run_report_cli',{id:meta.cli,taskId:meta.id,claudeUserSettings:meta.claudeUserSettings,prompt:draft.data.prompt})
      if (get().running?.id!==meta.id) return
      if (!validAnalysis(result,meta.ids)) throw new Error('invalid')
      if (meta.access!==sourceAccess()) throw new Error('access')
      const history = [{...meta,result,completedAt:new Date().toISOString()},...get().history].slice(0,30)
      set({history,retry:undefined,selected:meta.id,running:undefined,unsaved:!persist(history)})
    } catch (err) {
      if (get().running?.id===meta.id) set({running:undefined,error:err instanceof Error?err.message:String(err)})
    }
  },
  cancel:async()=>{
    const taskId=get().running?.id
    if (!taskId) return
    try {
      const cancelled=await invoke<boolean>('cancel_report_cli',{taskId})
      if (!cancelled && get().running?.id===taskId) set({error:'cancel'})
    } catch {if (get().running?.id===taskId) set({error:'cancel'})}
  },
  remove:id=>{
    const history=get().history.filter(row=>row.id!==id)
    set({history,selected:get().selected===id?undefined:get().selected,unsaved:!persist(history)})
  },
}))
