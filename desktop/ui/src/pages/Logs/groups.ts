import type { RequestLog } from '../../lib/usageMetrics'

// Preserve newest-first order. Unlinked events must never be combined into a fake session.
export function sessionGroups(logs: RequestLog[]) {
  const groups = new Map<string, RequestLog[]>()
  for (const log of logs) {
    if (!log.sessionId || (log.sources && !log.sources.includes('local'))) continue
    const key = (log.projectId ?? 'unknown') + ':' + log.agentType + ':' + log.sessionId
    const group = groups.get(key)
    if (group) group.push(log)
    else groups.set(key, [log])
  }
  return Array.from(groups.values())
}

export type Project = {
  id: string
  name: string
  sessions: RequestLog[][]
  calls: number
  tokens: number
}

// Group before pagination so all sessions from a directory stay together.
export function projectGroups(groups: RequestLog[][]) {
  const projects = new Map<string, Project>()
  const names = new Set<string>()
  const duplicates = new Set<string>()
  for (const calls of groups) {
    const first = calls[0]
    const id = first.projectId ?? 'unknown'
    let project = projects.get(id)
    if (!project) {
      const name = first.projectName ?? ''
      if (names.has(name)) duplicates.add(name)
      names.add(name)
      project = { id, name, sessions: [], calls: 0, tokens: 0 }
      projects.set(id, project)
    }
    project.sessions.push(calls)
    project.calls += calls.length
    for (const call of calls) project.tokens += call.totalTokens
  }
  return Array.from(projects.values(), project => project.name && duplicates.has(project.name)
    ? { ...project, name: project.name + ' · ' + project.id.slice(-6) }
    : project)
}
