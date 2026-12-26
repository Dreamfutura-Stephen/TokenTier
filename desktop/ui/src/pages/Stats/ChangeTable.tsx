type Row={name:string;tokens:number|null;prior:number|null;delta:number|null}
const num=(n?:number|null)=>n?.toLocaleString()??'—'
const pct=(n:number)=>(n*100).toFixed(2)+'%'

export default function ChangeTable({list,zh,open,anonymous=false}:{anonymous?:boolean;list?:Row[];zh:boolean;open?:(name:string)=>void}) {
  if (!list?.length) return null
  const total=list.reduce((n,r)=>n+(r.delta??0),0)
  return <div className="ai-comparison"><table>
    <thead><tr>{(zh?['分组','上期 Token','本期 Token','计量增量','净变化贡献']:['Group','Prior','Current','Metered Δ','Share of net Δ']).map(h=><th key={h}>{h}</th>)}</tr></thead>
    <tbody>{list.map((row,index)=>{
      const label=zh && anonymous?row.name.replace(/^Project (\d+)$/,'项目 $1').replace(/^Other$/,'其他').replace(/^Unassigned$/,'未归类'):row.name
      return <tr key={index}><td>{open && row.name!=='Other'?<button className="report-link" onClick={()=>open(row.name)}>{label} ↘</button>:label}</td>
        <td>{num(row.prior)}</td><td>{num(row.tokens)}</td><td>{num(row.delta)}</td><td>{total && row.delta!=null?pct(row.delta/total):'—'}</td></tr>
    })}</tbody>
  </table>
  <small>{zh?'按已计量 Token 计算。正负增量可相互抵消，贡献可超过 100%。':'Metered tokens only. Opposing changes can produce shares above 100%.'}</small></div>
}
