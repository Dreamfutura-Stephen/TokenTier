import assert from 'node:assert/strict'
import test from 'node:test'
import { pastedCredits } from '../src/lib/buddyCredits.ts'

test('credit balance text accepts only an explicit available amount, including zero', () => {
  assert.equal(pastedCredits('积分余额\n1,810.22 积分'), 1810.22)
  assert.equal(pastedCredits('套餐与用量\n可用积分： 0\n已用积分 300'), 0)
  assert.equal(pastedCredits('积分剩余 8.25'), 8.25)
  assert.equal(pastedCredits('Credits remaining: 1234.5678'), 1234.5678)
  assert.equal(pastedCredits('剩餘積分：1,234'), 1234)
})

test('never infer a balance from token counts, component pools, percentages or ambiguous input', () => {
  for (const text of ['12345', '已用积分 250', '基础积分余额 500', '可用积分 1000 Token', '可用积分 -100',
    '积分余额 20%', '积分余额 199/1000', '积分余额 2.5万', '剩余积分 12,34', '积分余额 1.23456',
    '积分余额 1\n积分余额 2', '总积分 1000\n已用 600', '可用积分：1\n' + 'a'.repeat(4096)]) {
    assert.equal(pastedCredits(text), undefined, text)
  }
})
