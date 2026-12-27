import assert from 'node:assert/strict'
import { test } from 'node:test'
import { posterContent } from '../src/pages/Stats/posterContent.ts'
import { posterCopy } from '../src/pages/Stats/posterCopy.ts'
import { drawUsageHeatmap } from '../src/pages/Stats/posterHeatmap.ts'

function paint(start, dailyTokens) {
  const end = new Date(Date.parse(start) + ((dailyTokens?.length ?? 1)-1)*86400000).toISOString().slice(0,10)
  const data = { start, end, dailyTokens, agents: [], total: dailyTokens?.reduce((sum,n)=>sum+n,0) ?? 123 }
  const content = posterContent(data,posterCopy('en-US'),'',true,'habits')
  const words = [], boxes = []
  drawUsageHeatmap({
    text(value) { words.push(value); return value.length*12 },
    rect(x,y,w,h,r,color) { boxes.push({x,y,color}) },
  },content)
  return { words, legend: boxes.slice(0,5).map(b=>b.color), cells: boxes.slice(5) }
}

test('daily poster levels come from token usage, leaving out-of-range days unfilled', () => {
  const single = paint('2026-01-01',[90])
  assert.equal(single.cells.length,7)
  assert.deepEqual(single.cells.map(c=>c.color===single.legend[4]),[false,false,false,true,false,false,false])
  assert.equal(single.cells.filter(c=>single.legend.includes(c.color)).length,1)
  const { cells, legend, words } = paint('2026-03-07',[0,1,4,9,16,null,0])
  assert.deepEqual(cells.map(c=>legend.indexOf(c.color)),[0,1,2,3,4,0,0])
  assert.ok(words.includes('—'))
  assert.ok(words.includes('0'))
  assert.ok(words.includes('3/8'))
})

test('short calendars wrap on Monday and full years keep every day including leap day', () => {
  const month = paint('2024-02-25',Array(30).fill(1))
  assert.equal(month.cells.length,30)
  assert.ok(month.cells[0].x>month.cells[1].x && month.cells[0].y<month.cells[1].y)
  assert.ok(month.words.includes('29') && month.words.includes('3/1'))
  const year = paint('2024-01-01',Array(366).fill(1))
  assert.equal(year.cells.length,366)
  assert.equal(year.cells[0].x,year.cells[6].x)
  assert.ok(year.cells[7].x>year.cells[0].x)
  assert.ok(year.words.includes('Jan') && year.words.includes('Dec'))
})

test('long ranges preserve partial months at both ends, older reports do not invent a heatmap', () => {
  const months = paint('2024-01-31',Array(550).fill(1))
  assert.equal(months.cells.length,20)
  assert.deepEqual(months.words.slice(-20,-18),['1','29'])
  assert.equal(months.words.at(-1),'2')
  const missing = paint('2024-01-31')
  assert.equal(missing.cells.length,0)
  assert.ok(missing.words.includes(posterCopy('en')('noDaily')))
})
