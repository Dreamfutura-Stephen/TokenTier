import assert from 'node:assert/strict'
import test from 'node:test'
import { agentSubscription } from '../src/pages/Agents/agentSubscription.ts'

const now = 1_800_000_000
const hourly = { minutes: 300, remaining: 0, reset: now + 60 }
const weekly = { minutes: 10080, remaining: 75, reset: now + 86400 }
const codex = { agentType: 'codex', provider: 'OpenAI', planType: 'subscription' }
const claude = { agentType: 'claude', provider: 'anthropic', planType: 'subscription' }
const local = { channels: [codex, claude], codexMode: 'subscription', quota: { checked: now, windows: [hourly, weekly] } }

test('Codex shows both live windows including zero and marks the desktop source as shared', () => {
  const result = { provider: 'OpenAI', source: 'Codex', shared: false, evidence: 'quota', planKnown: true, windows: [hourly, weekly] }
  assert.deepEqual(agentSubscription('codex', local, now), result)
  assert.deepEqual(agentSubscription('codex_desktop', local, now), { ...result, shared: true })
  assert.deepEqual(agentSubscription('codex', local, hourly.reset).windows, [weekly])
  assert.equal(agentSubscription('codex_vscode', local, now), undefined)
  assert.equal(agentSubscription('chatgpt', local, now), undefined)
})

test('local plan evidence never borrows another agent’s windows or implies a verified desktop login', () => {
  const result = { provider: 'Anthropic', source: 'Claude Code', shared: false, evidence: 'config', planKnown: true, windows: [] }
  assert.deepEqual(agentSubscription('claudecode', local, now), result)
  assert.deepEqual(agentSubscription('claudecode_desktop', local, now), { ...result, shared: true })
  assert.equal(agentSubscription('claudecode_vscode', local, now), undefined)
  const empty = { ...local, quota: { checked: now, windows: [] } }
  assert.equal(agentSubscription('codex', empty, now).evidence, 'account')
  assert.equal(agentSubscription('codex', { ...empty, codexMode: null }, now).evidence, 'config')
  assert.equal(agentSubscription('codex', undefined, now), undefined)
})

test('explicit API, local or trial evidence overrides quota hints and config defaults', () => {
  for (const mode of ['api', 'trial', 'local']) {
    assert.equal(agentSubscription('codex', { ...local, codexMode: mode }, now), undefined)
    const channels = [codex, claude].map(c => ({ ...c, planType: mode }))
    assert.equal(agentSubscription('codex_desktop', { ...local, channels }, now), undefined)
    assert.equal(agentSubscription('claudecode', { ...local, channels }, now), undefined)
  }
  assert.equal(agentSubscription('claudecode', { ...local, channels: [{ ...claude, provider: 'custom' }] }, now), undefined)
})

test('a separate live Codex quota survives a custom route; unknown plan is not labeled as paid', () => {
  const channels = [{ agentType: 'codex', provider: 'custom', planType: null }]
  assert.equal(agentSubscription('codex', { ...local, channels }, now).provider, 'OpenAI')
  const readings = { ...local, channels: [], codexMode: null }
  assert.equal(agentSubscription('codex', readings, now).planKnown, false)
  assert.deepEqual(agentSubscription('codex', readings, now).windows, [hourly, weekly])
  assert.equal(agentSubscription('codex', { ...readings, channels, quota: { checked: now, windows: [] } }, now), undefined)
})

test('ignore future, expired and stale account data, preserving only explicit configuration', () => {
  for (const time of [now - 1, now + 241]) {
    assert.equal(agentSubscription('codex', { ...local, channels: [] }, time), undefined)
    assert.equal(agentSubscription('codex', local, time).evidence, 'config')
    assert.deepEqual(agentSubscription('codex', local, time).windows, [])
  }
  const invalid = { ...local, channels: [], codexMode: null, quota: { checked: now, windows: [
    { ...weekly, reset: now }, { ...weekly, remaining: 101 }, { ...weekly, remaining: null },
    { ...weekly, minutes: Infinity }, { ...weekly, reset: '9999999999' }, { ...weekly, reset: Number.MAX_SAFE_INTEGER },
  ] } }
  assert.equal(agentSubscription('codex', invalid, now), undefined)
})

test('use only exact device windows; installed apps and MiniMax CLI do not prove a desktop plan', () => {
  const devices = ['minimax', 'workbuddy', 'codebuddy', 'mmx']
  for (const id of devices) {
    const installed = devices.map(key => ({ id: key, name: key, windows: key === id ? [hourly] : undefined }))
    const snapshot = { ...local, quota: { ...local.quota, installed } }
    for (const key of devices) {
      const result = agentSubscription(key, snapshot, now)
      if (id === key) assert.deepEqual(result.windows, [hourly])
      else assert.equal(result, undefined)
    }
    assert.equal(agentSubscription(id, snapshot, hourly.reset), undefined)
  }
})

test('subscription tier comes only from a matching and current account', () => {
  const pro = { ...local, quota: { ...local.quota, plan: 'ChatGPT Pro' } }
  assert.equal(agentSubscription('codex', pro, now).plan, 'ChatGPT Pro')
  assert.equal(agentSubscription('codex_desktop', pro, now + 241)?.plan, undefined)
  assert.equal(agentSubscription('claudecode', pro, now).plan, undefined)
  assert.equal(agentSubscription('codex', { ...pro, codexMode: 'api' }, now), undefined)
  const onlyPlan = { ...local, quota: { checked: now, windows: [], installed: [{ id: 'minimax', name: 'MiniMax Code', plan: 'MiniMax Build' }] } }
  assert.equal(agentSubscription('minimax', onlyPlan, now).plan, 'MiniMax Build')
  assert.equal(agentSubscription('minimax', onlyPlan, now + 241), undefined)
})

test('Codex refresh time takes precedence over the last scan of other agents', () => {
  const reading = { ...local, channels: [], quota: { ...local.quota, codexChecked: now - 255 } }
  assert.equal(agentSubscription('codex', reading, now), undefined)
})

test('agent details display only the matching account credits even without quota windows', () => {
  const week = { daily: [0, 0, 0, 0, 1, 0, 0], estimated: false }
  const snapshot = { ...local, quota: { checked: now, windows: [], creditUsage: { week, used: 0, limit: 10 },
    installed: [{ id: 'minimax', name: 'MiniMax Code', creditUsage: { week, balance: 5.25 } }] } }
  assert.deepEqual(agentSubscription('codex', snapshot, now).creditUsage, { kind: 'account', week, used: 0, limit: 10 })
  assert.deepEqual(agentSubscription('minimax', snapshot, now).creditUsage, { kind: 'account', week, balance: 5.25 })
  assert.equal(agentSubscription('claudecode', snapshot, now).creditUsage, undefined)
})
