import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { invoke } from '../lib/tauri'
import { apiQuotaDraft, apiQuotaUnits, parseApiQuota, type ApiQuotaValue } from './ApiQuotaValue'
import './BillingEditor.css'

type QuotaInfo = {
  name: string
  provider?: string
  manual?: boolean
  shared?: boolean
  balance?: ApiQuotaValue & { name: string }
}

export default function ApiQuota({ target, onClose }: { target: string, onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const zh = i18n.language.startsWith('zh')
  const dialog = useRef<HTMLDialogElement>(null)
  const [info, setInfo] = useState<QuotaInfo>()
  const [draft, setDraft] = useState(() => apiQuotaDraft())
  const [request, setRequest] = useState(0)
  const [status, setStatus] = useState<'loading' | 'unavailable' | 'ready' | 'saving' | 'failed'>('loading')
  const [clearing, setClearing] = useState(false)
  const [submitted, setSubmitted] = useState(false)
  const saving = status === 'saving'
  const money = draft.unit === 'CNY' || draft.unit === 'USD'
  const units: Record<string, string> = zh
    ? { CNY: '人民币 (CNY)', USD: '美元 (USD)', tokens: 'Token', requests: '请求次数', credits: '积分' }
    : { CNY: 'CNY', USD: 'USD', tokens: 'Tokens', requests: 'Requests', credits: 'Credits' }

  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [])

  useEffect(() => {
    let active = true
    invoke<QuotaInfo>('get_api_quota', { target }).then(data => {
      if (!active) return
      if (!data) return setStatus('unavailable')
      setInfo(data)
      setDraft(apiQuotaDraft(data.balance))
      setStatus('ready')
    }).catch(() => { if (active) setStatus('unavailable') })
    return () => { active = false }
  }, [target, request])

  const value = clearing ? null : parseApiQuota(draft)
  const invalid = submitted && typeof value === 'string' ? value : undefined
  async function save() {
    if (saving || !info) return
    if (typeof value === 'string') return setSubmitted(true)
    setStatus('saving')
    try {
      await invoke('set_api_quota', { target, value })
      if (dialog.current?.open) onClose()
    } catch {
      setStatus('failed')
    }
  }

  return <dialog ref={dialog} className="billing-editor" style={{ width: 'min(470px, 92vw)' }}
    aria-labelledby="api-quota-title" onCancel={event => { event.preventDefault(); if (!saving) onClose() }}>
    <header>
      <h2 id="api-quota-title">{zh ? '设置 API 额度' : 'Set API quota'}</h2>
      <button type="button" disabled={saving} onClick={onClose} aria-label={t('common.close')}>
        <span className="material-symbols-outlined" aria-hidden="true">close</span>
      </button>
    </header>
    {status === 'loading' && <p role="status">{t('common.loading')}</p>}
    {status === 'unavailable' && <>
      <p role="alert">{zh ? '无法读取额度，请检查智能体或渠道配置后重试。' : 'Unable to read the quota. Check the agent or channel settings and retry.'}</p>
      <footer><button type="button" className="be-primary" onClick={() => {
        setStatus('loading')
        setRequest(n => n + 1)
      }}>{t('common.refresh')}</button></footer>
    </>}
    {info && <form onSubmit={event => { event.preventDefault(); void save() }} aria-busy={saving}>
      <div className="be-body">
        <div className="break-all">
          <h3>{[info.name, info.provider !== info.name && info.provider].filter(Boolean).join(' · ')}</h3>
          {info.shared && <p>{zh ? '使用此渠道的智能体共用这条记录。' : 'All agents using this channel share this record.'}</p>}
          {info.balance && !info.manual && <p>
            {zh ? '当前额度' : 'Current quota'} · {info.balance.remaining}
            {info.balance.limit != null && ' / ' + info.balance.limit} {units[info.balance.unit] ?? info.balance.unit}
          </p>}
        </div>
        {clearing ? <p>{zh ? '清除此 API 的本机手动记录？' : 'Clear this API’s manual record on this device?'}</p> : <>
          <label>{zh ? '计量单位' : 'Unit'}
            <select value={draft.unit} disabled={saving} onChange={event => {
              const unit = event.target.value
              setDraft({ ...apiQuotaDraft(unit === info.balance?.unit ? info.balance : undefined), unit })
              setSubmitted(false)
            }}>
              {apiQuotaUnits.map(unit => <option key={unit} value={unit}>{units[unit]}</option>)}
            </select>
          </label>
          <div className="be-fields">
            <label>{zh ? (money ? '剩余金额' : '剩余额度') : 'Remaining'}
              <input value={draft.remaining} inputMode={money ? 'decimal' : 'numeric'} disabled={saving}
                aria-required="true" aria-invalid={invalid === 'remaining'}
                onChange={e => setDraft({ ...draft, remaining: e.target.value })} />
            </label>
            <label>{zh ? '总额（选填）' : 'Total (optional)'}
              <input value={draft.limit} inputMode={money ? 'decimal' : 'numeric'} disabled={saving}
                aria-invalid={invalid === 'limit'} onChange={e => setDraft({ ...draft, limit: e.target.value })} />
            </label>
          </div>
          {invalid && <p role="alert">{invalid === 'limit'
            ? (zh ? '总额须大于 0，且不能低于剩余额度。' : 'Total must be positive and at least the remaining amount.')
            : (zh ? '请填写有效的剩余额度。' : 'Enter a valid remaining amount.')}
            {' '}{money
              ? (zh ? '金额最多保留 6 位小数。' : 'Use up to 6 decimal places.')
              : (zh ? '请填写非负整数。' : 'Use whole numbers.')}
            {' '}{zh ? '范围为 0 至 1 万亿。' : 'Range 0 to 1 trillion.'}</p>}
          <p>{zh ? '手动记录仅在本机浮岛或托盘显示。额度不会自动扣减，也不会修改智能体配置或产生供应商扣费。'
            : 'This manual snapshot appears only in the island or tray on this device. It won’t decrease automatically, change agent settings or charge your provider account.'}</p>
        </>}
        {status === 'failed' && <p role="alert">{zh ? '未能保存，请检查当前配置后重试。' : 'Could not save. Check your current configuration and retry.'}</p>}
      </div>
      <footer>
        {info.manual && <button type="button" disabled={saving} className="mr-auto"
          onClick={() => { setClearing(!clearing); setStatus('ready') }}>
          {clearing ? t('common.back') : (zh ? '清除记录' : 'Clear record')}
        </button>}
        <button type="button" disabled={saving} onClick={onClose}>{t('common.cancel')}</button>
        <button type="submit" className="be-primary" disabled={saving}>
          {saving ? t('common.loading') : clearing ? t('common.confirm') : t('common.save')}
        </button>
      </footer>
    </form>}
  </dialog>
}
