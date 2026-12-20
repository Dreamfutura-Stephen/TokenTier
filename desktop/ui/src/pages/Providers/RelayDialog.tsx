import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { Account, RelayQuota } from '../../lib/billingTypes'
import { cleanApiAddress } from '../../lib/providerDetails'
import { officialRelay, relayAddresses, relayPlatforms, type RelayPlatform } from '../../lib/relayPlatforms'
import { relayHistoryId, saveQuotaReadings } from '../../lib/quotaHistory'
import { invoke } from '../../lib/tauri'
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

export default function RelayDialog({ account, close }: { account?: Account; close: () => void }) {
  const { t, i18n } = useTranslation()
  const zh = i18n.language.startsWith('zh')
  const sources = useSources(s => s.data)
  const allowed = sources?.quota.enabled
  const dialog = useRef<HTMLDialogElement>(null)
  const [customAddress, setCustomAddress] = useState('')
  const [platform, setPlatform] = useState<RelayPlatform | 'auto'>(account?.relay?.platform ?? 'auto')
  const fixedAddress = account?.apiUrl || (platform !== 'auto' && relayAddresses[platform])
  const address = fixedAddress || customAddress
  const official = officialRelay(address)
  const selected = platform === 'auto' ? official : platform
  const permitted = selected ? canQueryRelay(sources, selected)
    : relayKeys.some(id => (!address || !relayAddresses[id]) && canQueryRelay(sources, id))
  const denied = errors.relay_permission_denied[zh ? 0 : 1]
  const hint = selected && relayPlatforms[selected]?.[zh ? 'zh' : 'en']
  const [name, setName] = useState(account?.name ?? '')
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
    if (busy || !permitted) return
    const url = cleanApiAddress(address)
    if (!url || (!url.startsWith('https://') && !['localhost','127.0.0.1','[::1]'].includes(new URL(url).hostname))) return setError(errors.invalid_address[zh ? 0 : 1])
    if (!name.trim() || useBillingStore.getState().config.accounts.some(a =>
      a.id !== account?.id && a.name.trim().toLowerCase() === name.trim().toLowerCase())) {
      return setError(zh ? '请输入不重复的供应商名称。' : 'Enter a unique provider name.')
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
        apiUrl: url, relay: { ...result, checked, historyId } })
      if (!result.unlimited && result.remaining != null && (!result.expiresAt || result.expiresAt > checked)) {
        saveQuotaReadings([{ id: historyId, point: [checked, result.remaining, null] }], checked)
      }
      close()
    } catch (reason) {
      setError((errors[String(reason)] ?? errors.unavailable)[zh ? 0 : 1])
    } finally { setBusy(false) }
  }

  async function manual() {
    if (!account || busy) return
    setBusy(true)
    try {
      await save({ ...account, relay: undefined })
      close()
    } catch { setError(errors.save[zh ? 0 : 1]) }
    finally { setBusy(false) }
  }

  return <dialog ref={dialog} className="billing-editor relay-dialog" aria-labelledby="relay-title"
    onCancel={e => { e.preventDefault(); if (!busy) close() }}>
    <header><h2 id="relay-title">{zh ? '查询中转站额度' : 'Check relay quota'}</h2></header>
    <form onSubmit={submit} autoComplete="off">
      <div className="be-body">
        {allowed ? <>
          <div className="be-fields">
            <label>{zh ? '供应商名称' : 'Provider name'}<input required maxLength={80} value={name} readOnly={!!account} disabled={busy} onChange={e => setName(e.target.value)} /></label>
            <label>{zh ? '平台' : 'Platform'}<select value={platform} disabled={busy} onChange={e => {
              setPlatform(e.target.value as RelayPlatform | 'auto')
              setError('')
            }}>
              <option value="auto">{zh ? '自动识别' : 'Auto-detect'}</option>
              {Object.entries(relayPlatforms).map(([id, { name }]) =>
                <option key={id} value={id} disabled={!!account?.apiUrl && (official ? id !== official : id in relayAddresses)}>{name}</option>)}
            </select></label>
          </div>
          <label>{zh ? '中转站 API 地址' : 'Relay API URL'}<input type="url" required maxLength={500} placeholder="https://api.example.com/v1"
            readOnly={!!fixedAddress} value={address} disabled={busy} onChange={e => { setCustomAddress(e.target.value); setError('') }} /></label>
          <label>{zh ? 'API 密钥' : 'API key'}<input key={platform + ':' + address} name="key" required type="password" autoComplete="off" disabled={busy || !permitted} placeholder="sk-…" />
            <span>{zh ? '密钥仅发送至上方站点，不在本机保存。' : 'Your key is sent only to the site above and is never saved.'}</span>
          </label>
          <p>{hint || (zh ? '无法自动识别时，请手动选择平台。' : 'Choose a platform if auto-detection fails.')}
            {zh ? ' 查询成功后使用站点读数，不导入调用记录，暂停本机估算扣减。' : ' A successful check replaces local estimates with the site reading. No calls are imported.'}</p>
        </> : <p>{errors.permission_denied[zh ? 0 : 1]}</p>}
        {error ? <p role="alert">{error}</p> : allowed && !permitted && <p role="alert">{denied}</p>}
        {(!permitted || error === denied) &&
          <button type="button" className="be-inline" onClick={() => { close(); useAppStore.getState().setPage('sources') }}>{t('nav.sources')} ↗</button>
        }
      </div>
      <footer>
        {account?.relay && <button type="button" className="be-inline" disabled={busy} onClick={manual}>{zh ? '切回手动估算' : 'Use manual estimate'}</button>}
        <button type="button" disabled={busy} onClick={close}>{t('common.cancel')}</button>
        {allowed && <button type="submit" disabled={busy || !permitted} className="be-primary">{busy ? t('common.loading') : zh ? '授权并查询' : 'Authorize and check'}</button>}
      </footer>
    </form>
  </dialog>
}
