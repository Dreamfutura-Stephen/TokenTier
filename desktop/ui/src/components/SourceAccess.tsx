import { useTranslation } from 'react-i18next'
import { useAppStore } from '../stores/appStore'
import { sourceLabels } from '../pages/Sources/labels'

export default function SourceAccess({ quota = false }: { quota?: boolean }) {
  const { t, i18n } = useTranslation()
  const setPage = useAppStore(s => s.setPage)
  const labels = sourceLabels(i18n.language)
  return <section style={{ display: 'grid', justifyItems: 'center', gap: 12, margin: 'clamp(48px,12vh,140px) auto', maxWidth: 460, textAlign: 'center' }}>
    <span className="material-symbols-outlined" style={{ fontSize: 30, color: 'var(--color-text-dim)' }} aria-hidden="true">lock</span>
    <h2 style={{ fontSize: 17 }}>{quota ? labels.quota : t('dashboard.usageTab')}</h2>
    <p style={{ color: 'var(--color-text-dim)', fontSize: 13, lineHeight: 1.7 }}>{quota ? labels.quotaHint : labels.intro}</p>
    <button type="button" style={{ padding: '9px 16px', borderRadius: 8, fontSize: 13, fontWeight: 600, background: 'var(--color-primary)', color: 'var(--color-on-primary)', cursor: 'pointer' }}
      onClick={() => setPage('sources')}>{t('usage.permission')} →</button>
  </section>
}
