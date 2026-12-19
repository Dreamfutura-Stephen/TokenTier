import { useTranslation } from 'react-i18next'
import { isTauri } from './tauri'

export default function UsageStatus({ scanning, warnings }: {
  scanning: boolean
  warnings: string[]
}) {
  const { t } = useTranslation()
  const issues = [...new Set(warnings)].map((code) => t(`usage.${code}`, { defaultValue: t('usage.read_error') }))
  const source = t('usage.combined')
  return (
    <small role="status" style={{ display: 'block', color: 'var(--color-text-dim)', marginBlock: 10, lineHeight: 1.5 }}>
      {[source, !isTauri && t('usage.desktop'), scanning && t('usage.scanning'), ...issues].filter(Boolean).join(' · ')}
    </small>
  )
}
