import { useTranslation } from 'react-i18next'
import { isTauri } from './tauri'

export default function UsageStatus({ scanning, warnings, gateway = false }: {
  scanning: boolean
  warnings: string[]
  gateway?: boolean
}) {
  const { t } = useTranslation()
  const issues = [...new Set(warnings)].map((code) => t(`usage.${code}`, { defaultValue: t('usage.read_error') }))
  const source = t(gateway ? 'usage.gatewayLimit' : 'usage.local')
  return (
    <small role="status" style={{ display: 'block', color: 'var(--color-text-dim)', marginBlock: 10, lineHeight: 1.5 }}>
      {[source, !isTauri && t('usage.desktop'), scanning && t('usage.scanning'), ...issues].filter(Boolean).join(' · ')}
    </small>
  )
}
