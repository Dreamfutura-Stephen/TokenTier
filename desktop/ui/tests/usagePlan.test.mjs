import assert from 'node:assert/strict'
import test from 'node:test'
import { createUsagePlanResolver } from '../src/lib/usagePlan.ts'

const request = { model: 'gpt-5', agentType: 'codex', agentName: 'Codex', timestampSecs: 150, provider: 'openai' }
const config = { accounts: [], assignments: [] }
const resolve = createUsagePlanResolver(config)
const api = { ...request, planType: 'api' }
const account = { id: 'a', mode: 'api', name: 'Team', rules: [], apiUrl: 'https://api.openai.com/v1' }
const bound = { ...api, billingAccountId: account.id }

test('the same model distinguishes subscription tiers, official API, relay and unresolved usage', () => {
  const subscription = { ...request, planType: 'subscription', planLabel: 'ChatGPT Pro' }
  const rows = [subscription, { ...subscription, planLabel: 'ChatGPT Plus' }, api,
    { ...api, provider: 'openrouter' }, { ...api, provider: 'custom' }, request].map(resolve)
  assert.deepEqual(rows.map(r => r.kind), ['subscription', 'subscription', 'official', 'relay', 'api', 'unknown'])
  assert.equal(new Set(rows.map(r => r.id)).size, rows.length)
  assert.equal(rows[0].name, 'ChatGPT Pro')
  assert.equal(resolve({ ...api, model: 'another' }).id, rows[2].id)
  assert.equal(resolve({ ...api, provider: 'OPENAI' }).id, rows[2].id)
})

test('collector provenance does not imply a relay or turn protocol hints into official API usage', () => {
  const row = { ...api, sources: ['local', 'cc_switch'], routeAccount: 'cc_switch:cde123456789abcd' }
  assert.equal(resolve(row).kind, 'api')
  assert.equal(resolve({ ...row, planType: 'subscription' }).kind, 'subscription')
  assert.notEqual(resolve(row).id, resolve({ ...row, routeAccount: 'cc_switch:5555555555555555' }).id)
  assert.equal(resolve(row).name, 'OpenAI')
  assert.equal(resolve({ ...request, sources: ['magpie'] }).kind, 'unknown')
  assert.equal(resolve({ ...request, provider: 'New API' }).kind, 'relay')
  assert.equal(resolve({ ...request, provider: 'sk-secret' }).name, '')
  assert.equal(resolve({ ...request, provider: 'https://localhost:7000/private' }).name, '')
})

test('bound account and exact official address take precedence over provider labels', () => {
  const plan = createUsagePlanResolver({ ...config, accounts: [account,
    { ...account, id: 'b', apiUrl: 'https://api.openai.com.example.org/v1' },
    { ...account, id: 'c', apiUrl: 'https://openrouter.ai/api/v1' },
    { ...account, id: 'd', apiUrl: 'https://custom.example.org/v1', relay: { platform: 'new-api' } },
    { ...account, id: 'e' },
  ] })
  const rows = ['a', 'b', 'c', 'd', 'e'].map(billingAccountId => plan({ ...api, billingAccountId }))
  assert.deepEqual(rows.map(r => r.kind), ['official', 'api', 'relay', 'relay', 'official'])
  assert.equal(new Set(rows.map(r => r.id)).size, rows.length)
  assert.equal(plan({ ...bound, provider: 'openrouter', agentName: 'OpenCode' }).id, rows[0].id)
  assert.equal(plan({ ...bound, billingAccountId: 'unresolved' }).kind, 'unknown')
})

test('only explicit unambiguous order intervals split the resolved account and preserve totals at boundaries', () => {
  const first = { id: '1', orderId: 'A', date: '2026-12-19', usage: { accountId: 'a', from: 100, until: 200 } }
  const second = { id: '2', orderId: 'B', date: '2026-12-17', usage: { accountId: 'a', from: 200 } }
  const invoice = { id: '3', orderId: 'C', date: '1970-01-01' }
  const make = (...purchases) => createUsagePlanResolver({ ...config, accounts: [account], purchases })
  const plan = make(first, second, invoice)
  const rows = [99,100,199,200,300].map(timestampSecs => plan({ ...bound, timestampSecs }))
  assert.deepEqual(rows.map(r => r.name), ['Team', 'Team · #A', 'Team · #A', 'Team · #B', 'Team · #B'])
  assert.equal(new Set(rows.map(r => r.id)).size, 3)
  assert.equal(make(first, { ...second, usage: { accountId: 'a', from: 120 } })(bound).name, 'Team')
  assert.equal(make({ ...first, orderId: '' })(bound).name, 'Team · 2026-12-19')
  assert.equal(make(first)(api).name, 'OpenAI')
})

test('event-specific assignments resolve order, and ambiguous accounts do not inherit a plan', () => {
  const subscription = { id: 's', name: 'Studio', mode: 'subscription', plan: 'ChatGPT Plus', rules: [] }
  const order = { id: '1', orderId: 'ONE', usage: { accountId: 's', from: 150 } }
  const assignment = { eventId: 'e', accountId: 's', from: 10 }
  const setup = { accounts: [account, subscription], purchases: [order], assignments: [assignment] }
  const row = { ...bound, eventId: 'e' }
  assert.equal(createUsagePlanResolver(setup)(row).name, 'ChatGPT Plus · Studio · #ONE')
  const related = { ...setup, assignments: [assignment, { ...assignment, accountId: 'a' }] }
  assert.equal(createUsagePlanResolver(related)(row).kind, 'unknown')
})
