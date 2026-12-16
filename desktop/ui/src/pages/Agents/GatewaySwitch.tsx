import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { invoke } from '../../lib/tauri'

type GatewayStatus = {
  enabled: boolean
  running: boolean
  error: 'bind' | 'preference' | 'unavailable' | null
}

export default function GatewaySwitch() {
  const { t } = useTranslation()
  const [status, setStatus] = useState<GatewayStatus | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let active = true
    invoke<GatewayStatus>('get_gateway_status')
      .then((result) => { if (active) setStatus(result) })
      .catch(() => { if (active) setStatus({ enabled: false, running: false, error: 'unavailable' }) })
    return () => { active = false }
  }, [])

  const toggle = async (enabled: boolean) => {
    setBusy(true)
    try {
      setStatus(await invoke<GatewayStatus>('set_gateway_enabled', { enabled }))
    } catch {
      setStatus((previous) => previous && { ...previous, error: 'unavailable' })
    } finally {
      setBusy(false)
    }
  }

  return <div className="agent-listener">
    <div className="agent-controls" title={t('gatewaySetup.listenerHint')}>
      <span>{t('gatewaySetup.listener')}</span>
      {status ? <button type="button" role="switch" disabled={busy || status.error === 'unavailable'}
        aria-label={t('gatewaySetup.listener')} aria-checked={status.running}
        onClick={() => toggle(!status.running)}><span /></button> : <span role="status">…</span>}
    </div>
    {status?.enabled && !status.running && <button type="button" className="agent-button" disabled={busy}
      onClick={() => toggle(false)}>{t('gateway.listenerDisable')}</button>}
    {status?.error && <p role="alert">{t('gateway.listenerError.' + status.error)}</p>}
  </div>
}
