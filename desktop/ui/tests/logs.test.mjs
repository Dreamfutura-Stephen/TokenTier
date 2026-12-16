import test from 'node:test'
import assert from 'node:assert/strict'
import { projectGroups, sessionGroups } from '../src/pages/Logs/groups.ts'

test('groups actual sessions across models, preserving source and order', () => {
  const a = { sessionId: 'one', agentType: 'codex', model: 'm1' }
  const b = { ...a, agentType: 'claude' }
  const c = { ...a, model: 'm2' }
  const d = { ...a, sessionId: 'two' }
  const harness = { ...a, agentType: 'dsh', eventId: 'dsh:1' }
  assert.deepEqual(sessionGroups([a, b, c, {}, d, harness]), [[a,c], [b], [d], [harness]])
})

test('project folders span agents, keep separate paths apart and group before paging', () => {
  const make = (projectId, sessionId, agentType = 'codex') =>
    ({ projectId, projectName: projectId ? 'web' : null, sessionId, agentType, totalTokens: 5 })
  const rows = [make('a1111','1'),make('b2222','1'),make('a1111','2','claude'),make('a1111','1'),make(null,'3'),make(null,null)]
  const projects = projectGroups(sessionGroups(rows))
  assert.deepEqual(projects.map(p=>[p.id,p.sessions.length,p.calls,p.tokens]), [
    ['a1111',2,3,15], ['b2222',1,1,5], ['unknown',1,1,5],
  ])
  assert.notEqual(projects[0].name, projects[1].name)
  assert.deepEqual(projects[0].sessions[0], [rows[0],rows[3]])
})
