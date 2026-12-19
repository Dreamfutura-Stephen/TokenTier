import test from 'node:test'
import assert from 'node:assert/strict'
import { agentActivity } from '../src/pages/Agents/agentActivity.ts'

const now = new Date(2026, 11, 17, 12)
const day = new Date(2026, 11, 17).getTime() / 1000
const log = { agentType: 'claude', agentName: 'Claude Code', timestampSecs: day, totalTokens: 10 }

test('each reconciled event counts once regardless of source count and respects local midnight', () => {
  const newest = { ...log, timestampSecs: day + 120, sources: ['local', 'magpie', 'cc_switch'] }
  const activity = agentActivity('claudecode', [
    newest, log, { ...log, timestampSecs: day - 10, totalTokens: 125 },
    { ...log, agentType: 'codex' }, { ...log, timestampSecs: day + 86400 },
  ], now)
  assert.equal(activity.calls, 2)
  assert.equal(activity.tokens, 20)
  assert.equal(activity.latest, newest)
  assert.deepEqual(activity.sources, ['local','magpie','cc_switch'])
})

test('missing token counts are distinct from zero and unrelated agents never inherit usage', () => {
  const noTokens = { ...log, usageAvailable: false, totalTokens: 0, sources: ['cc_switch'] }
  assert.equal(agentActivity('claudecode', [noTokens], now).tokens, null)
  assert.equal(agentActivity('claudecode', [{ ...log, totalTokens: 0 }], now).tokens, 0)
  assert.equal(agentActivity('claudecode_vscode', [log], now).latest, undefined)
  assert.deepEqual(agentActivity('claudecode_desktop', [noTokens], now).sources, ['cc_switch'])
  assert.equal(agentActivity('claudecode', [{ ...log, timestampSecs: day - 1 }], now).calls, 0)
})

test('Gemini CLI reconciles the CC Switch app id while keeping the VS Code extension separate', () => {
  const imported = { ...log, agentType: 'gemini', agentName: 'Gemini CLI', sources: ['cc_switch'] }
  assert.equal(agentActivity('gemini_cli', [imported], now).latest, imported)
  assert.equal(agentActivity('gemini_assist', [imported], now).calls, 0)
})
