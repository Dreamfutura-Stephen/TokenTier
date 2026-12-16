import test from 'node:test'
import assert from 'node:assert/strict'
import { usageCalendar } from '../src/lib/usageCalendar.ts'

const row = (date, totalTokens) => ({timestampSecs: new Date(date).getTime()/1000, totalTokens})
test('calendar aligns Monday, clips range and respects local midnight', () => {
  const { days, weeks } = usageCalendar([
    row('2024-02-28T23:59:59', 999), row('2024-02-29T00:00:00', 1),
    row('2024-02-29T23:59:59', 2), row('2024-03-04T00:00:00', 100)
  ], '2024-03-04', '2024-02-29')
  assert.equal(weeks,2)
  assert.equal(days[0].iso,'2024-02-26')
  assert.equal(days[2].outside,true)
  assert.deepEqual(days[3],{iso:'2024-02-29', tokens:3, calls:2, level:1, outside:false})
  assert.equal(days[7].level,4)
  assert.equal(days.length,8)
})
test('six calendar months cross year boundaries and distinguish missing from empty', () => {
  const {first, days} = usageCalendar([{...row('2026-03-09T08:00:00',5),usageAvailable:false}], '2026-03-10')
  assert.equal(first,'2025-10-01')
  assert.equal(days.at(-2).tokens,null)
  assert.equal(days.at(-1).tokens,0)
  assert.ok(days.every(day => day.level === 0))
})
