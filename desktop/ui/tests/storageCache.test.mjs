import assert from 'node:assert/strict'
import test from 'node:test'
import { priceCache } from '../src/lib/pricing/sync.ts'
import { loadChanges } from '../src/lib/pricing/history.ts'

test('preview never deletes, clearing only removes known price sheets', () => {
  const price = 'tokentier-api-prices-20261215-openai'
  const data = new Map([[price, '临时'], ['tokentier-rate-changes-v1', 'history'], ['tokentier.quota-history.v1', 'samples'],
    ['tokentier-billing-v1', 'ledger'], ['tokentier-api-prices-20261215-unrelated', 'not ours'], ['tokentier-auto-backup-v1', 'off']])
  const initial = [...data]
  globalThis.localStorage = {getItem: key => data.get(key), removeItem: key => data.delete(key)}
  assert.equal(priceCache(), 6)
  assert.deepEqual([...data], initial)
  assert.equal(priceCache(true), 6)
  assert.deepEqual([...data], initial.slice(1))
  assert.equal(priceCache(), 0)
})
test('price history is retained past the old 1000 row cutoff', () => {
  const rows = Array.from({length:1010}, (_,i)=>({at:i+1, provider:'openai', model:'gpt',item:'input',band:'base',before:'1',after:'2'}))
  assert.deepEqual(loadChanges(JSON.stringify(rows)), rows)
})
