type Point = {total: number | null; rows: { index: number; value: number | null }[]}

// Align each SVG vertex with its existing interactive time bucket, even for sparse series.
export function areaLayers(series: Point[], top: number, share: boolean) {
  const values = series.map(p=>new Map(p.rows.map(r=>[r.index,r.value])))
  const order = [...new Set(series.flatMap(p=>p.rows.map(r=>r.index)))].sort((a,b)=>a-b)
  let edge = series.map(()=>100)
  const coords = (line: number[]) => [`0,${line[0]}`,...line.map((v,i)=>`${(i+.5)*100/line.length},${v}`),`100,${line.at(-1)}`]
  return order.map(index=>{
    const base = coords(edge).reverse()
    edge = edge.map((v,i)=>{
      const max = share ? series[i].total : top
      return max ? v-100*(values[i].get(index) ?? 0)/max : v
    })
    return {index, points:[...coords(edge), ...base].join(' ')}
  })
}
