import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { isTauri } from '../../lib/tauri'
import { priceCache } from '../../lib/pricing/sync'
import { runBackupAction, toggleBackups, useBackups } from '../../stores/backupStore'
import { usePricingStore } from '../../stores/pricingStore'
import './backup.css'

export default function BackupSettings() {
  const { t, i18n } = useTranslation()
  const { enabled, busy, error, notice, last } = useBackups()
  const pending = usePricingStore(s => s.pending)
  const dialog = useRef<HTMLDialogElement>(null)
  const [choice, choose] = useState<'clear' | 'restore'>('clear')
  const [size, setSize] = useState(0)
  function confirm(action: typeof choice) {
    if (action === 'clear') {
      try { setSize(priceCache()) } catch { setSize(0) }
    }
    choose(action)
    dialog.current?.showModal()
  }
  const lastDate = last && new Date(last * 1000).toLocaleString(i18n.language, { dateStyle: 'medium', timeStyle: 'short' })
  const cacheSize = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 1 }).format(Math.ceil(size / 1024))
  return <section className="storage" aria-labelledby="storage-heading" aria-busy={!!busy}>
    <h3 id="storage-heading">{t('backup.title')}</h3>
    {isTauri && <div className="storage-row">
      <div><h4>{t('backup.auto')}</h4><p>{t('backup.schedule')}</p>
        <p>{lastDate ? t('backup.last', { time: lastDate }) : t('backup.none')}
          <button type="button" className="storage-folder" disabled={!!busy} onClick={() => void runBackupAction('folder')}>{t('backup.folder')} ↗</button>
        </p>
      </div>
      <button type="button" className="storage-switch" role="switch" aria-label={t('backup.auto')}
        aria-checked={enabled} disabled={!!busy} onClick={toggleBackups} />
    </div>}
    <div className="storage-row">
      <div><h4>{t('backup.history')}</h4><p>{t('backup.scope')}</p></div>
      {isTauri ? <div className="storage-actions">
        <button type="button" disabled={!!busy} onClick={() => void runBackupAction('export')}>{t('backup.export')}</button>
        <button type="button" disabled={!!busy} onClick={() => confirm('restore')}>{t('backup.restore')}</button>
      </div> : <p>{t('usage.desktop')}</p>}
    </div>
    <div className="storage-row">
      <div><h4>{t('backup.cache')}</h4><p>{t('backup.cacheHint')}</p></div>
      <button type="button" className="storage-clear" disabled={!!busy || pending} onClick={() => confirm('clear')}>{t('backup.clear')}</button>
    </div>
    <div role="status" className={error ? 'storage-warning' : ''}>
      {busy ? t('backup.busy') : (error || notice) && t('backup.' + (error ?? notice))}
    </div>
    <dialog ref={dialog} aria-labelledby="storage-prompt" aria-describedby="storage-impact">
      <h4 id="storage-prompt">{t('backup.' + choice + 'Title')}</h4>
      <p id="storage-impact">{t('backup.' + choice + 'Impact', { size: cacheSize })}</p>
      <div className="storage-actions">
        <button type="button" onClick={() => dialog.current?.close()}>{t('common.cancel')}</button>
        <button type="button" className={choice === 'clear' ? 'storage-clear' : 'storage-restore'} disabled={!!busy}
          onClick={() => { dialog.current?.close(); void runBackupAction(choice) }}>
          {t(choice === 'clear' ? 'backup.confirmClear' : 'backup.pick')}
        </button>
      </div>
    </dialog>
  </section>
}
