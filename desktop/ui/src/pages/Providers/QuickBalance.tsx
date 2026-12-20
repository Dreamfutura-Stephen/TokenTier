import { useEffect, useRef, useState } from 'react'
import OfficialBalance, { type Balance, type OfficialApi } from '../../components/OfficialBalance'
import CloudBalance from '../../components/CloudBalance'
import { useSources } from '../../stores/sourceStore'
import { useAppStore } from '../../stores/appStore'
import { useTranslation } from 'react-i18next'
import { useBillingStore } from '../../stores/billingStore'
import { apiQuotaDraft, apiQuotaUnits, parseApiQuota } from '../../components/ApiQuotaValue'
import { withBalance } from '../../lib/apiFunding'

export type Target = { api?: OfficialApi; current?: number | null; name: string; channelId?: number; accountId?: string; url?: string }

type Props = {
  target: Target | 'aliyun'; zh: boolean; close: () => void
  saved: () => void; orders: () => void
}

export default function QuickBalance({ target, zh, close, saved, orders }: Props) {
  const { t } = useTranslation()
  const dialog = useRef<HTMLDialogElement>(null)
  const allowed = useSources(s => s.data?.quota.enabled)
  const accounts = useBillingStore(s => s.config.accounts)
  const cloud = target === 'aliyun'
  const api = cloud ? undefined : target.api
  const [manual, setManual] = useState(!cloud && !api)
  const [accountId, setAccountId] = useState(cloud ? '' : target.accountId ?? '')
  const account = accounts.find(a => a.id === accountId)
  const [name, setName] = useState(cloud ? '' : target.name)
  const [draft, setDraft] = useState(() => ({ ...apiQuotaDraft(account?.apiQuota), remaining: '' }))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const units: Record<string, string> = { tokens: 'Token', requests: t('channelCard.requestUnit'), credits: t('channelCard.creditUnit') }
  const eligible = accounts.filter(a => a.mode === 'api' && !a.relay)
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])

  async function save(row?: Balance) {
    if (cloud || saving || (row && !useSources.getState().data?.quota.enabled)) return
    const label = account?.name ?? name.trim()
    if (!label) return setError(zh ? '请填写供应商名称。' : 'Enter a provider name.')
    const prior = account?.apiQuota
    if (row && prior && (prior.unit !== row.currency || (prior.limit != null && prior.limit < Number(row.total)))) {
      setDraft({ unit: row.currency, remaining: row.total, limit: '' })
      setManual(true)
      return setError(zh ? '查询结果与原单位或总额度不符，请核对后保存。' : 'Check the changed unit or limit before saving.')
    }
    const value = parseApiQuota(row ? { unit: row.currency, remaining: row.total, limit: String(prior?.limit ?? '') } : draft)
    if (typeof value === 'string') {
      return setError(value === 'limit' ? (zh ? '总额度须大于零且不低于剩余额度。' : 'Total must be positive and cover the remaining quota.')
        : zh ? '请输入非负余额，金额最多 6 位小数，其他单位请填整数。' : 'Use a nonnegative balance, up to six decimals for money or whole counts.')
    }
    setSaving(true)
    try {
      const store = useBillingStore.getState()
      const next = withBalance(store.config, { ...target, accountId: accountId || undefined, name: label }, value,
        row?.checked ?? Math.floor(Date.now() / 1000))
      await store.save(next)
      saved()
    } catch (e) {
      setSaving(false)
      setError(e instanceof Error && e.message === 'duplicate'
        ? (zh ? '名称已存在，请选择已有账号或更换名称。' : 'Choose the existing account or use another name.')
        : (zh ? '无法保存，请重新打开并核对账号。' : 'Could not save. Reopen and verify the account.'))
    }
  }
  return <dialog className="billing-editor pv-quick" ref={dialog} aria-labelledby="balance-title"
    onCancel={e => { e.preventDefault(); if (!saving) close() }}>
    <header><h2 id="balance-title">{cloud ? (zh ? '阿里云 · 账户可用额度' : 'Alibaba Cloud · Available funds')
      : [target.name, zh ? '更新额度' : 'Update quota'].filter(Boolean).join(' · ')}</h2></header>
    <div className="be-body">
      {api && <div className="pv-method">
        <button type="button" disabled={saving} aria-pressed={!manual} onClick={() => { setManual(false); setError('') }}>{zh ? '密钥查询' : 'API key'}</button>
        <button type="button" disabled={saving} aria-pressed={manual} onClick={() => { setManual(true); setError('') }}>{zh ? '手动填写' : 'Manual entry'}</button>
      </div>}
      {!cloud && !target.name && eligible.length > 0 && <label>{zh ? '计费账号' : 'Billing account'}
        <select value={accountId} disabled={saving} onChange={e => {
          const next = eligible.find(a => a.id === e.target.value)
          setAccountId(e.target.value)
          setDraft({ ...apiQuotaDraft(next?.apiQuota), remaining: '' })
          setError('')
        }}>
          <option value="">{zh ? '新增供应商' : 'New provider'}</option>
          {eligible.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
        </select>
      </label>}
      {!cloud && !accountId && <label>{zh ? '供应商名称' : 'Provider name'}
        <input value={name} disabled={saving} maxLength={80} placeholder={zh ? '输入名称' : 'Provider name'}
          onChange={e => { setName(e.target.value); setError('') }}/>
      </label>}
      {manual ? <form id="manual-quota" className="pv-manual" onSubmit={e => { e.preventDefault(); void save() }} onChange={() => setError('')}>
        <div className="be-fields">
          <label>{zh ? '剩余额度' : 'Remaining'}
            <input required inputMode="decimal" placeholder={!cloud && target.current != null ? (zh ? '当前 ' : 'Current ') + target.current : '0'}
              value={draft.remaining} onChange={e => setDraft({ ...draft, remaining: e.target.value })}/>
          </label>
          <label>{zh ? '单位' : 'Unit'}<select value={draft.unit} onChange={e => setDraft({ ...draft, unit: e.target.value, limit: '' })}>
            {apiQuotaUnits.map(u => <option key={u} value={u}>{units[u] ?? u}</option>)}
          </select></label>
        </div>
        <label>{zh ? '总额度（选填）' : 'Total (optional)'}
          <input inputMode="decimal" placeholder={zh ? '不设上限可留空' : 'Leave blank for no limit'}
            value={draft.limit} onChange={e => setDraft({ ...draft, limit: e.target.value })}/>
        </label>
      </form> : !allowed ? <>
        <p>{zh ? '请先开启「订阅额度与 API 余额」。' : 'Enable quota and balance access first.'}</p>
        <button type="button" className="be-inline" onClick={() => { close(); useAppStore.getState().setPage('sources') }}>
          {zh ? '数据源管理 ↗' : 'Data sources ↗'}
        </button>
      </> : cloud ? <CloudBalance zh={zh} orders={orders}/> : api &&
        <OfficialBalance quick api={api} zh={zh} channelId={target.channelId} saving={saving} apply={save}/>}
      {error && <p role="alert">{error}</p>}
      {!cloud && <p>{zh ? '保存后按新余额起算，不新增充值账单，也不修改费率。' : 'Saving resets the balance without changing rates or adding a payment.'}</p>}
    </div>
    <footer>
      <button type="button" disabled={saving} onClick={close}>{t('common.cancel')}</button>
      {manual && <button type="submit" form="manual-quota" disabled={saving} className="be-primary">{zh ? '保存额度' : 'Save quota'}</button>}
    </footer>
  </dialog>
}
