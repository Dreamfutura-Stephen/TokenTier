import { useAppStore, type NavPage } from '../../stores/appStore'
import { useTranslation } from 'react-i18next'

const NAV_ITEMS: { id: NavPage; icon: string; labelKey: string }[] = [
  { id: 'workbench', icon: 'home', labelKey: 'workbench.title' },
  { id: 'sources', icon: 'database', labelKey: 'nav.sources' },
  { id: 'agents', icon: 'smart_toy', labelKey: 'nav.agents' },
  { id: 'providers', icon: 'storefront', labelKey: 'nav.providers' },
  { id: 'stats', icon: 'bar_chart', labelKey: 'nav.stats' },
  { id: 'logs', icon: 'receipt_long', labelKey: 'logs.title' },
]

export default function Sidebar() {
  const currentPage = useAppStore(state => state.currentPage)
  const setPage = useAppStore(state => state.setPage)
  const { t } = useTranslation()

  return (
    <aside className="sidebar-shell flex flex-col shrink-0 h-full">
      <div className="sidebar-brand">
        <img className="sidebar-brand-logo-dark" src="/brand/tokentier-logo-horizontal.png" alt="TokenTier" />
        <img className="sidebar-brand-logo-light" src="/brand/tokentier-logo-horizontal-light.png" alt="TokenTier" />
      </div>
      <nav className="sidebar-nav-list flex-1">
        {NAV_ITEMS.map(({id, icon, labelKey}) => (
          <button key={id} onClick={() => setPage(id)} aria-current={currentPage === id ? 'page' : undefined}
            className={`sidebar-nav-button${currentPage === id ? ' is-active' : ''}`} title={t(labelKey)}>
            <span className="material-symbols-outlined" aria-hidden="true">{icon}</span>
            <span>{t(labelKey)}</span>
          </button>
        ))}
      </nav>
    </aside>
  )
}
