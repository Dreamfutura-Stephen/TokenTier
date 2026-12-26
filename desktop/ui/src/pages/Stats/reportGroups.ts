import type { RequestLog } from '../../lib/usageMetrics.ts'

// A single ranking for both periods. Keys never leave the local lookup.
export function reportGroups(rows:RequestLog[], previous:RequestLog[], key:(r:RequestLog)=>string,
  alias:(id:string,index:number)=>string) {
  const comparable=[rows,previous].every(list=>list.some(r=>r.usageAvailable!==false))
  const values=new Map<string,{calls:number;priorCalls:number;tokens:number;prior:number;measured:number;priorMeasured:number}>()
  const empty=()=>({calls:0,priorCalls:0,tokens:0,prior:0,measured:0,priorMeasured:0})
  function collect(logs:RequestLog[], before:boolean) {
    for(const r of logs) {
      const id=key(r)
      const group=values.get(id)??empty()
      group[before?'priorCalls':'calls']++
      if(r.usageAvailable!==false) {
        group[before?'prior':'tokens']+=r.totalTokens
        group[before?'priorMeasured':'measured']++
      }
      values.set(id,group)
    }
  }
  collect(rows,false)
  collect(previous,true)
  const rank=(g:ReturnType<typeof empty>)=>comparable?Math.abs(g.tokens-g.prior):g.tokens
  const sorted=[...values].filter(([id])=>id).sort(([a,x],[b,y])=>rank(y)-rank(x)||a.localeCompare(b))
  const format=(name:string,g:ReturnType<typeof empty>)=>({
    name,...g,tokens:g.calls&&!g.measured?null:g.tokens,prior:!comparable||g.priorCalls&&!g.priorMeasured?null:g.prior,
    delta:comparable?g.tokens-g.prior:null,
  })
  const top=sorted.slice(0,10)
  const list=top.map(([id,g],i)=>format(alias(id,i+1),g))
  if(values.has('')) list.push(format('Unassigned',values.get('')!))
  if(sorted.length>10) {
    const rest=empty()
    for(const [,g] of sorted.slice(10)) for(const k of Object.keys(rest) as (keyof typeof rest)[]) rest[k]+=g[k]
    list.push(format('Other',rest))
  }
  return list
}
export function projectComparison(rows:RequestLog[],previous:RequestLog[]) {
  const keys=new Map<string,string>()
  const list=reportGroups(rows,previous,r=>r.projectId??'',(id,i)=>{
    const name='Project '+i
    keys.set(name,id)
    return name
  })
  keys.set('Unassigned','')
  return {list,keys}
}
