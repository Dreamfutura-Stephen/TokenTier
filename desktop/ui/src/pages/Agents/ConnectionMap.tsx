import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AgentMark } from '../../components/AgentMark'
import type { DirectoryAgent } from '../../lib/agentDirectory'
import { matches, type Selection, type Route } from './routes'

const columns = ['plan', 'via', 'agent'] as const

export function ConnectionMap({ routes, agents, selected, select }: {
  routes: Route[]
  agents: DirectoryAgent[]
  selected?: Selection
  select: (selection?: Selection) => void
}) {
  const { t } = useTranslation()
  const [hover, setHover] = useState<Selection>()
  const [expanded, setExpanded] = useState(false)
  const label = (field: keyof Route, value: string) => {
    if (!value) return t('connections.unknown')
    if (field === 'agent') return agents.find(a => a.key === value)?.name ?? value
    return field === 'via' && value === 'direct' ? t('connections.direct') : value
  }
  const nodes = columns.map(field => [...new Set(routes.map(route => route[field]))])
  const count = Math.max(...nodes.map(items => items.length))
  const height = Math.max(2, count) * 54
  const focus = hover ?? selected
  const active = focus ? routes.filter(route => matches(route, focus)) : routes
  const y = (col: number, value: string) =>
    height * (nodes[col].indexOf(value) + 0.5) / nodes[col].length

  return <section className="connections">
    <header>
      <h2>{t('connections.title')}</h2>
      <span>{t('connections.scope')}</span>
      {selected && <button onClick={() => select()}>{label(selected.field, selected.value)} ×</button>}
      {count > 5 && <button onClick={() => setExpanded(!expanded)} aria-expanded={expanded}>
        {t(expanded ? 'connections.less' : 'connections.more')}</button>}
    </header>
    {!routes.length ? <p>{t('connections.empty')}</p> : <>
      <div className="route-grid route-head">{columns.map((field, i) =>
        <span key={field}>{t('connections.' + field)} · {nodes[i].length}</span>)}</div>
      <div className="route-scroll" style={{ maxHeight: expanded ? undefined : 270 }}>
        <div className="route-grid" style={{ height }}>
          {columns.map((field, i) => <div className="route-column" key={field}>
            {nodes[i].map(value => {
              const name = label(field, value)
              const node = { field, value }
              const pressed = selected?.field === field && selected.value === value
              return <button key={value} title={name} aria-pressed={pressed}
                className={active.some(r => matches(r, node)) ? '' : 'muted'}
                onMouseEnter={() => setHover(node)} onMouseLeave={() => setHover(undefined)}
                onFocus={() => setHover(node)} onBlur={() => setHover(undefined)}
                onClick={() => select(pressed ? undefined : node)}>
                {field === 'agent' ? <AgentMark id={value}/> :
                  <span className="material-symbols-outlined" aria-hidden="true">
                    {!value ? 'help' : field === 'plan' ? 'payments' : value === 'direct' ? 'link' : 'account_tree'}
                  </span>}
                <span>{name}</span>
              </button>
            })}
          </div>)}
          {[0, 1].map(i => {
            const left = columns[i], right = columns[i + 1]
            const edges = new Map<string, Route>()
            for (const route of routes) edges.set(JSON.stringify([route[left], route[right]]), route)
            return <svg key={i} aria-hidden="true" viewBox={`0 0 100 ${height}`} preserveAspectRatio="none">
              {Array.from(edges, ([key, route]) => {
                const a = y(i, route[left]), b = y(i + 1, route[right])
                const lit = focus && active.some(r => r[left] === route[left] && r[right] === route[right])
                return <path key={key} d={`M0 ${a} C50 ${a} 50 ${b} 100 ${b}`} fill="none"
                  stroke={lit ? 'var(--color-primary)' : 'currentColor'} strokeWidth={lit ? 2 : 1.4}
                  strokeDasharray={route[left] && route[right] ? undefined : '4 4'} vectorEffect="non-scaling-stroke"/>
              })}
            </svg>
          })}
        </div>
      </div>
    </>}
  </section>
}
