import assert from 'node:assert/strict'
import test from 'node:test'
import {
  directory, installedAgents, searchAgents,
} from '../src/lib/agentDirectory.ts'

const keys = agents => agents.map(agent => agent.key)
const oldGateways = [
  'claudecode', 'claudecode_desktop', 'codex', 'codex_desktop', 'vscode', 'opencode',
  'openclaw', 'cursor', 'windsurf', 'hermes_agent', 'hermes_desktop',
]

test('directory uses distinct identifiers for detected desktop apps, CLIs and extensions', () => {
  assert.equal(directory.length, 48)
  assert.equal(directory.length, new Set(keys(directory)).size)
  assert.equal(directory.some(agent => agent.key === 'custom'), false)
  assert.deepEqual(keys(directory.filter(agent => 'descKey' in agent)), oldGateways)
  for (const id of ['minimax', 'workbuddy', 'codebuddy', 'mmx', 'dsh', 'qwen_code', 'copilot', 'copilot_cli', 'trae_cn', 'kiro']) {
    assert.ok(keys(directory).includes(id), id)
  }
})

test('list every positively detected agent, including read-only applications', () => {
  assert.deepEqual(installedAgents({}), [])
  const status = { codex: true, claudecode: false, codex_desktop: false, workbuddy: true, gemini_cli: true, custom: true, cursor: 'false' }
  const visible = installedAgents(status)
  assert.deepEqual(keys(visible), ['codex', 'workbuddy', 'gemini_cli'])
  assert.deepEqual(searchAgents(visible, 'codex desktop'), [])
  assert.deepEqual(keys(searchAgents(visible, ' Gemini-CLI ')), ['gemini_cli'])
  assert.deepEqual(keys(searchAgents(visible, 'workbuddy')), ['workbuddy'])
})

test('an extension does not imply installation of either standalone edition', () => {
  const visible = installedAgents({ codex_vscode: true, codex: false, codex_desktop: false })
  assert.deepEqual(keys(searchAgents(visible, 'codex')), ['codex_vscode'])
  assert.deepEqual(keys(searchAgents(visible, 'desktop')), [])
})

test('management searches all entries by localized name, identifier or command', () => {
  assert.deepEqual(keys(searchAgents(directory, '通义灵码')), ['lingma'])
  assert.deepEqual(keys(searchAgents(directory, 'trae-cn')), ['trae_cn'])
  assert.deepEqual(keys(searchAgents(directory, 'Grok Build')), ['grokbuild'])
  assert.deepEqual(keys(searchAgents(directory, 'xAI')), ['grokbuild'])
  assert.deepEqual(keys(searchAgents(directory, 'mmx')), ['mmx'])
  assert.deepEqual(keys(searchAgents(directory, 'github copilot')), ['copilot_cli', 'copilot'])
  assert.deepEqual(keys(searchAgents(directory, 'claude code')), ['claudecode', 'claudecode_desktop', 'claudecode_vscode'])
})
