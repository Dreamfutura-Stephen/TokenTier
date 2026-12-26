import test from 'node:test'
import assert from 'node:assert/strict'
import { quotaPaths } from '../src/pages/Stats/quotaPaths.ts'

const identity = n => n
test('connect each quota reading once, bridging gaps, increases and cycle boundaries', () => {
  const points = [[0,90,9000],[1800,85,9000],[3601,81,9000],[3800,99,9000],[4000,97,11000],[4200,95,11000]]
  const { path, bridge } = quotaPaths(points, true, identity, identity)
  assert.equal(path, 'M0 90L1800 85M4000 97L4200 95')
  assert.equal(bridge, 'M1800 85L3601 81L3800 99L4000 97')
})

test('API balances above 100 can be continuous and preserve zero values', () => {
  const points = [[0,150,null],[90,100,null],[3000,0,null],[3600,10,null]]
  assert.deepEqual(quotaPaths(points, false, identity, identity), {
    path: 'M0 150L90 100', bridge: 'M90 100L3000 0L3600 10',
  })
})

test('isolated readings use round markers, never zero-length SVG strokes', () => {
  for (const points of [[],[[10,0,1000]]]) {
    assert.deepEqual(quotaPaths(points, true, identity, identity), { path: '', bridge: '' })
  }
})

test('relay usage counters connect increases and mark resets as gaps', () => {
  const points = [[0,150,null],[90,200,null],[100,0,null],[3600,10,null]]
  assert.deepEqual(quotaPaths(points, false, identity, identity, true), {
    path: 'M0 150L90 200', bridge: 'M90 200L100 0L3600 10',
  })
})
