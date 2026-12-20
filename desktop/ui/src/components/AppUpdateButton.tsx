import { useTranslation } from 'react-i18next'
import { updateBusy, useAppUpdate } from '../stores/appUpdateStore'

export default function AppUpdateButton() {
  const { t } = useTranslation()
  const { phase, release, error, progress, install } = useAppUpdate()
  if (!release) return null

  const label = phase === 'downloading' ? (progress === 100 ? t('updates.verifying') : t('updates.downloading', { progress }))
    : phase === 'restarting' ? t('updates.restarting')
    : phase === 'installer' ? t('updates.opened')
    : phase === 'installFailed' ? t('updates.retry')
    : !release.installable ? t('updates.viewRelease')
    : t('updates.now')
  const title = error ? t('updates.' + error) : t('updates.available', { version: release.version })
  const icon = phase === 'installFailed' ? 'refresh' : !release.installable ? 'open_in_new' : 'download'
  return <button type="button" className="app-update-button" disabled={updateBusy(phase)}
    title={title} onClick={install}>
    <span className="material-symbols-outlined" aria-hidden="true">{icon}</span>
    {label} <span>v{release.version}</span>
  </button>
}
