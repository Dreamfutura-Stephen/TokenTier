import assert from 'node:assert/strict'
import test from 'node:test'
import {
  AGENT_CATALOG, directory, installedAgents, searchAgents, loadHiddenAgents, hiddenAgentsKey,
} from '../src/lib/agentDirectory.ts'

const keys = agents => agents.map(agent => agent.key)
const oldGateways = [
  'claudecode', 'claudecode_desktop', 'codex', 'codex_desktop', 'vscode', 'opencode',
  'openclaw', 'cursor', 'windsurf', 'hermes_agent', 'hermes_desktop',
]

test('gateway access is limited to known adapters and supported manual clients', () => {
  assert.deepEqual(keys(AGENT_CATALOG).sort(), [...oldGateways, 'custom', 'workbuddy', 'codebuddy',
    'qwen_code', 'aider', 'cline_vscode', 'continue_vscode', 'cherry_studio', 'zed'].sort())
  assert.equal(directory.length, 47)
  assert.equal(directory.length, new Set(keys(directory)).size)
  assert.equal(directory.some(agent => agent.key === 'custom'), false)
  assert.deepEqual(keys(directory.filter(agent => 'descKey' in agent)), oldGateways)
  for (const id of ['minimax', 'workbuddy', 'codebuddy', 'mmx', 'dsh', 'qwen_code', 'copilot', 'copilot_cli', 'trae_cn', 'kiro']) {
    assert.ok(keys(directory).includes(id), id)
  }
})

test('require positive installation evidence and only select from visible entries', () => {
  assert.deepEqual(installedAgents({}, new Set()), [])
  const status = { codex: true, claudecode: false, codex_desktop: false, workbuddy: true, gemini_cli: true, custom: true, cursor: 'false' }
  const visible = installedAgents(status, new Set(['workbuddy']))
  assert.deepEqual(keys(visible), ['codex', 'gemini_cli'])
  assert.deepEqual(searchAgents(visible, 'desktop'), [])
  assert.deepEqual(keys(searchAgents(visible, ' Gemini-CLI ')), ['gemini_cli'])
  assert.deepEqual(keys(searchAgents(visible, 'workbuddy')), [])
})

test('an extension does not imply installation of either standalone edition', () => {
  const visible = installedAgents({ codex_vscode: true, codex: false, codex_desktop: false }, new Set())
  assert.deepEqual(keys(searchAgents(visible, 'codex')), ['codex_vscode'])
  assert.deepEqual(keys(searchAgents(visible, 'desktop')), [])
})

test('management searches all entries by localized name, identifier or command', () => {
  assert.deepEqual(keys(searchAgents(directory, '通义灵码')), ['lingma'])
  assert.deepEqual(keys(searchAgents(directory, 'trae-cn')), ['trae_cn'])
  assert.deepEqual(keys(searchAgents(directory, 'mmx')), ['mmx'])
  assert.deepEqual(keys(searchAgents(directory, 'github copilot')), ['copilot_cli', 'copilot'])
  assert.deepEqual(keys(searchAgents(directory, 'claude code')), ['claudecode', 'claudecode_desktop', 'claudecode_vscode'])
})

test('honor legacy switches without hiding newly supported installations', () => {
  const legacy = oldGateways.filter(id => id !== 'cursor')
  const storage = new Map([['tokentier_agent_card_selection', JSON.stringify(legacy)]])
  const load = () => loadHiddenAgents({ getItem: key => storage.get(key) ?? null })
  assert.deepEqual([...load()], ['cursor'])
  storage.set(hiddenAgentsKey, '["workbuddy"]')
  assert.deepEqual([...load()], ['workbuddy'])
  storage.set(hiddenAgentsKey, '[]')
  assert.deepEqual([...load()], [])
  storage.set(hiddenAgentsKey, 'invalid-json')
  assert.deepEqual([...load()], [])
})
