import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { Account, RelayQuota } from '../../lib/billingTypes'
import { cleanApiAddress } from '../../lib/providerDetails'
import { officialRelay, relayAddresses, relayPlatforms, type RelayPlatform } from '../../lib/relayPlatforms'
import { relayHistoryId, saveQuotaReadings } from '../../lib/quotaHistory'
import { apiQuotaDraft, apiQuotaUnits, parseApiQuota } from '../../components/ApiQuotaValue'
import { invoke, isTauri } from '../../lib/tauri'
import { useAppStore } from '../../stores/appStore'
import { useBillingStore } from '../../stores/billingStore'
import { canQueryRelay, relayKeys, useSources } from '../../stores/sourceStore'

const errors: Record<string, [string,string]> = {
  permission_denied: ['请在数据源管理中开启额度查询。', 'Enable quota access in Data sources.'],
  relay_permission_denied: ['请在数据源管理中允许查询此网关的额度。', 'Enable balance checks for this gateway in Data sources.'],
  invalid_address: ['请输入 HTTPS 地址，本机可用 HTTP。地址不能包含密钥或查询参数。', 'Use HTTPS or local HTTP without credentials or query parameters.'],
  unauthorized: ['请检查 API 密钥及其查询权限。', 'Check your API key and its permissions.'],
  unsupported: ['无法识别额度接口，请检查地址或手动选择平台。', 'Check the address or select a platform manually.'],
  no_budget: ['当前密钥没有可查询的预算，账户余额请到平台查看。', 'No budget is available for this key. Check the platform for account funds.'],
  invalid_response: ['站点未返回有效额度，请到站点核对。', 'No valid quota returned. Check with the site.'],
  unavailable: ['查询失败，请检查站点地址和网络后重试。', 'Check the URL and network, then try again.'],
  save: ['无法保存，请重试。', 'Unable to save. Please try again.'],
}

export default function RelayDialog({ account, platform, back, close }: { platform: RelayPlatform | 'auto'; back?: () => void; account?: Account; close: () => void }) {
  const { t, i18n } = useTranslation()
  const zh = i18n.language.startsWith('zh')
  const sources = useSources(s => s.data)
  const allowed = sources?.quota.enabled
  const dialog = useRef<HTMLDialogElement>(null)
  const label = platform === 'auto' ? (zh ? '自定义中转站' : 'Custom relay') : relayPlatforms[platform].name
  const [customAddress, setCustomAddress] = useState(account?.apiUrl ?? '')
  const fixedAddress = platform === 'auto' ? undefined : relayAddresses[platform]
  const address = fixedAddress || customAddress
  const official = officialRelay(address)
  const selected = platform === 'auto' ? official : platform
  const permitted = selected ? canQueryRelay(sources, selected)
    : relayKeys.some(id => (!address || !relayAddresses[id]) && canQueryRelay(sources, id))
  const denied = errors.relay_permission_denied[zh ? 0 : 1]
  const hint = selected && relayPlatforms[selected]?.[zh ? 'zh' : 'en']
  const [name, setName] = useState(account?.name ?? (platform === 'auto' ? '' : label))
  const [query, setQuery] = useState(!!(isTauri && permitted && (!account?.apiQuota || account.relay)))
  const [draft, setDraft] = useState(() => apiQuotaDraft(account?.relay ? undefined : account?.apiQuota))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])

  async function save(next: Account) {
    const { config, save } = useBillingStore.getState()
    if (account && !config.accounts.includes(account)) throw 'save'
    const accounts = account ? config.accounts.map(a => a === account ? next : a) : [...config.accounts, next]
    await save({ ...config, accounts }).catch(() => { throw 'save' })
  }

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    if (busy || (query && !permitted)) return
    const url = cleanApiAddress(address)
    if (!url || (!url.startsWith('https://') && !['localhost','127.0.0.1','[::1]'].includes(new URL(url).hostname))) return setError(errors.invalid_address[zh ? 0 : 1])
    if (!name.trim() || useBillingStore.getState().config.accounts.some(a =>
      a.id !== account?.id && a.name.trim().toLowerCase() === name.trim().toLowerCase())) {
      return setError(zh ? '请输入不重复的供应商名称。' : 'Enter a unique provider name.')
    }
    if (!query) {
      const apiQuota = parseApiQuota(draft)
      if (typeof apiQuota === 'string') return setError(apiQuota === 'limit'
        ? (zh ? '总额度应大于零且不小于剩余额度。' : 'Total must be positive and cover the remaining quota.')
        : (zh ? '请输入有效的剩余额度。' : 'Enter a valid remaining quota.'))
      setBusy(true)
      try {
        await save({ ...account, id: account?.id ?? crypto.randomUUID(), name: name.trim(), mode: 'api',
          rules: account?.rules ?? [], apiUrl: url, relayPlatform: platform, relay: undefined,
          apiQuota, apiQuotaFrom: Math.floor(Date.now() / 1000) + 1 })
        close()
      } catch { setError(errors.save[zh ? 0 : 1]) }
      finally { setBusy(false) }
      return
    }
    const input = e.currentTarget.elements.namedItem('key') as HTMLInputElement
    const key = input.value.trim()
    if (!key || url.includes(key) || name.includes(key)) return setError(errors.invalid_address[zh ? 0 : 1])
    input.value = ''
    setBusy(true)
    setError('')
    try {
      const result = await invoke<RelayQuota>('query_relay_quota', { address: url, platform, key })
      const checked = Math.floor(Date.now() / 1000)
      const id = account?.id ?? crypto.randomUUID()
      const historyId = await relayHistoryId(id, url, key, result)
      if (!canQueryRelay(useSources.getState().data, result.platform)) throw 'relay_permission_denied'
      await save({ ...account, id, name: name.trim(), mode: 'api', rules: account?.rules ?? [],
        apiUrl: url, relayPlatform: result.platform, relay: { ...result, checked, historyId } })
      if (!result.unlimited && result.remaining != null && (!result.expiresAt || result.expiresAt > checked)) {
        saveQuotaReadings([{ id: historyId, point: [checked, result.remaining, null] }], checked)
      }
      close()
    } catch (reason) {
      setError((errors[String(reason)] ?? errors.unavailable)[zh ? 0 : 1])
    } finally { setBusy(false) }
  }

  return <dialog ref={dialog} className="billing-editor relay-dialog" aria-labelledby="relay-title"
    onCancel={e => { e.preventDefault(); if (!busy) close() }}>
    <header>
      {back && <button type="button" disabled={busy} onClick={back} aria-label={zh ? '重选平台' : 'Change platform'}>
        <span className="material-symbols-outlined">arrow_back</span>
      </button>}
      <h2 id="relay-title">{label}</h2>
    </header>
    <form onSubmit={submit} autoComplete="off">
      <div className="be-body">
        <label>{zh ? '供应商名称' : 'Provider name'}<input required maxLength={80} value={name} readOnly={!!account} disabled={busy} onChange={e => setName(e.target.value)} /></label>
        <label>{zh ? '中转站 API 地址' : 'Relay API URL'}<input type="url" required maxLength={500} placeholder="https://api.example.com/v1"
          readOnly={!!fixedAddress || !!account?.apiUrl} value={address} disabled={busy} onChange={e => { setCustomAddress(e.target.value); setError('') }} /></label>
        {isTauri && <div className="be-method">
          <button type="button" disabled={busy} aria-pressed={query} onClick={() => { setQuery(true); setError('') }}>{zh ? '密钥查询' : 'API key'}</button>
          <button type="button" disabled={busy} aria-pressed={!query} onClick={() => { setQuery(false); setError('') }}>{zh ? '手动填写' : 'Manual entry'}</button>
        </div>}
        {query ? <>
          <p>{hint || (zh ? '根据站点地址自动识别平台。' : 'Detect the platform from the site URL.')}</p>
          {permitted ? <label>{zh ? 'API 密钥' : 'API key'}<input key={address} name="key" required type="password" autoComplete="off" disabled={busy} placeholder="sk-…" />
            <span>{zh ? '密钥仅发送至上方站点，不在本机保存。查询成功后暂停本机估算扣减。' : 'The key is sent only to this site and never saved. A successful check replaces local estimates.'}</span>
          </label> : <p>{allowed ? denied : errors.permission_denied[zh ? 0 : 1]}</p>}
          {(!permitted || error === denied) && <button type="button" className="be-inline" disabled={busy} onClick={() => { close(); useAppStore.getState().setPage('sources') }}>{t('nav.sources')} ↗</button>}
        </> : <>
          <div className="be-fields">
            <label>{zh ? '剩余额度' : 'Remaining'}<input required inputMode="decimal" value={draft.remaining} onChange={e => setDraft({...draft, remaining:e.target.value})}/></label>
            <label>{zh ? '总额度（选填）' : 'Total (optional)'}<input inputMode="decimal" value={draft.limit} onChange={e => setDraft({...draft, limit:e.target.value})}/></label>
            <label>{zh ? '单位' : 'Unit'}<select value={draft.unit} onChange={e => setDraft({...draft, unit:e.target.value})}>
              {apiQuotaUnits.map(unit => <option key={unit}>{unit}</option>)}
            </select></label>
          </div>
          <p>{zh ? '保存后从当前余额开始估算扣减，无需 API 密钥。' : 'Local estimates start from this balance when saved. No key required.'}</p>
        </>}
        {error && <p role="alert">{error}</p>}
      </div>
      <footer>
        <button type="button" disabled={busy} onClick={close}>{t('common.cancel')}</button>
        <button type="submit" disabled={busy || (query && !permitted)} className="be-primary">{busy ? t('common.loading') : query ? (zh ? '授权并查询' : 'Authorize and check') : (zh ? '保存' : 'Save')}</button>
      </footer>
    </form>
  </dialog>
}
