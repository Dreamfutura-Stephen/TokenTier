import assert from 'node:assert/strict'
import test from 'node:test'

test('desktop migrates only after a confirmed write and drains concurrent, retried samples', async () => {
  const key = 'tokentier.quota-history.v1'
  const id = 'codex:300'
  const legacy = JSON.stringify({[id]: [[1,90,null]]})
  const calls = []
  const browser = new Map([[key, legacy]])
  Object.defineProperty(globalThis, 'localStorage', {configurable: true, value: {
    getItem: k => browser.get(k), removeItem: k => browser.delete(k),
  }})
  globalThis.window = {crypto, __TAURI_IPC__: request => calls.push(request)}
  const { initializeQuotaHistory, readQuotaHistory, saveQuotaReadings, flushQuotaHistory } =
    await import('../src/lib/quotaHistory.ts')

  const next = async cmd => {
    for (let i = 0; i < 100 && !calls.length; i++) await new Promise(resolve => setTimeout(resolve, 1))
    const request = calls.shift()
    assert.equal(request?.cmd, cmd)
    return request
  }

  const first = initializeQuotaHistory()
  const denied = await next('load_quota_history')
  window['_' + denied.error]('write failed')
  await assert.rejects(first)
  assert.equal(browser.get(key), legacy)

  const startup = initializeQuotaHistory()
  const load = await next('load_quota_history')
  assert.equal(load.legacy, legacy)
  saveQuotaReadings([{id, point: [3,70,null]}], 3)
  window['_' + load.callback](JSON.stringify({[id]: [[2,80,null]]}))
  await startup
  assert.equal(browser.has(key), false)
  assert.deepEqual(readQuotaHistory()[id], [[2,80,null],[3,70,null]])

  const firstWrite = await next('append_quota_history')
  const drain = flushQuotaHistory()
  saveQuotaReadings([{id, point: [4,60,null]}], 4)
  window['_' + firstWrite.callback]()
  const secondWrite = await next('append_quota_history')
  assert.deepEqual(JSON.parse(firstWrite.readings), {[id]: [[3,70,null]]})
  assert.deepEqual(JSON.parse(secondWrite.readings), {[id]: [[4,60,null]]})
  window['_' + secondWrite.error]('disk full')
  await assert.rejects(drain)
  const retry = flushQuotaHistory()
  const thirdWrite = await next('append_quota_history')
  assert.equal(thirdWrite.readings, secondWrite.readings)
  window['_' + thirdWrite.callback]()
  await retry
  await flushQuotaHistory()
  assert.equal(calls.length, 0)
})
