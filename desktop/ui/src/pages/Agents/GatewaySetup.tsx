import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { gatewayConfig, manualGatewayDocs, type ManualGateway } from '../../lib/gatewaySetup'
import { openExternalUrl } from '../../lib/tauri'
import type { AgentStrategyEntry } from '../../stores/agentStrategyStore'

function CopyField({ label, value, children, block }: {
  label: string
  value: string
  children?: ReactNode
  block?: boolean
}) {
  const { t } = useTranslation()
  const [status, setStatus] = useState<'copied' | 'copyFailed'>()
  useEffect(() => {
    if (status !== 'copied') return
    const timer = window.setTimeout(() => setStatus(undefined), 1600)
    return () => window.clearTimeout(timer)
  }, [status])
  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      setStatus('copied')
    } catch {
      setStatus('copyFailed')
    }
  }
  return <div className={block ? 'agent-copy-field block-code' : 'agent-copy-field'}>
    <dt>{label}</dt>
    <dd>
      {children ?? <code>{value}</code>}
      <button type="button" className="agent-button subtle" onClick={copy}
        aria-label={t('gatewaySetup.copy') + ' ' + label} title={t('gatewaySetup.copy')}>
        <span aria-hidden="true" className="material-symbols-outlined">{status === 'copied' ? 'check' : 'content_copy'}</span>
      </button>
      {status && <span role="status" className={status === 'copied' ? 'sr-only' : 'copy-warning'}>{t('gatewaySetup.' + status)}</span>}
    </dd>
  </div>
}

export default function GatewaySetup({ agent, entries }: { agent: ManualGateway; entries: AgentStrategyEntry[] }) {
  const { t } = useTranslation()
  const [selected, setSelected] = useState('')
  const models = [...new Set(entries.filter(entry => entry.enabled).map(entry => entry.toolModel?.trim() || entry.model))]
  const model = models.includes(selected) ? selected : models[0]
  const config = model && gatewayConfig(agent, model)
  const [docsFailed, setDocsFailed] = useState(false)
  return <section className="agent-setup">
    <header>
      <h3>{t('gatewaySetup.title')}</h3>
      <button type="button" className="agent-button subtle"
        onClick={() => openExternalUrl(manualGatewayDocs[agent]).catch(() => setDocsFailed(true))}>
        {t('gatewaySetup.docs')}<span className="material-symbols-outlined" aria-hidden="true">open_in_new</span>
      </button>
    </header>
    {docsFailed && <code>{manualGatewayDocs[agent]}</code>}
    {!config ? <p>{t('gatewaySetup.needChannel')}</p> : <>
      <p>{t('gatewaySetup.' + agent)}</p>
      <dl className="agent-info" key={model}>
        <CopyField label={t('gatewaySetup.model')} value={model}>
          <select aria-label={t('gatewaySetup.model')} value={model} onChange={event => setSelected(event.target.value)}>
            {models.map(id => <option key={id} value={id}>{id}</option>)}
          </select>
        </CopyField>
        {config.snippet
          ? <CopyField block label={t(config.command ? 'gatewaySetup.command' : 'gatewaySetup.snippet')} value={config.snippet} />
          : <>
            <CopyField label={config.fullPath ? t('gatewaySetup.endpoint') : 'Base URL'} value={config.url} />
            <CopyField label="API Key" value={config.apiKey} />
          </>}
      </dl>
      <p>{config.template && !config.snippet && t('gatewaySetup.unsafeModel')} {t('gatewaySetup.hint')}</p>
    </>}
  </section>
}
