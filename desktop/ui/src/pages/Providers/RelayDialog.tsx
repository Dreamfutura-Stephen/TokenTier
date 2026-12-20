import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import type { Account, RelayQuota } from '../../lib/billingTypes'
import { cleanApiAddress } from '../../lib/providerDetails'
import { balanceHistoryPrefix, saveQuotaReadings } from '../../lib/quotaHistory'
import { invoke } from '../../lib/tauri'
import { useAppStore } from '../../stores/appStore'
import { useBillingStore } from '../../stores/billingStore'
import { useSources } from '../../stores/sourceStore'

const errors: Record<string, [string,string]> = {
  permission_denied: ['请在数据源管理中开启额度查询。', 'Enable quota access in Data sources.'],
  invalid_address: ['请输入 HTTPS 地址，本机可用 HTTP。地址不能包含密钥或查询参数。', 'Use HTTPS or local HTTP without credentials or query parameters.'],
  unauthorized: ['请检查 API 密钥及其查询权限。', 'Check your API key and its permissions.'],
  unsupported: ['无法识别额度接口，请检查地址或手动选择平台。', 'Check the address or select a platform manually.'],
  invalid_response: ['站点未返回有效额度，请到站点核对。', 'No valid quota returned. Check with the site.'],
  unavailable: ['查询失败，请检查站点地址和网络后重试。', 'Check the URL and network, then try again.'],
  save: ['无法保存，请重试。', 'Unable to save. Please try again.'],
}

export default function RelayDialog({ account, close }: { account?: Account; close: () => void }) {
  const { t, i18n } = useTranslation()
  const zh = i18n.language.startsWith('zh')
  const allowed = useSources(s => !!s.data?.quota.enabled)
  const dialog = useRef<HTMLDialogElement>(null)
  const [address, setAddress] = useState(account?.apiUrl ?? '')
  const [platform, setPlatform] = useState(account?.relay?.platform ?? 'auto')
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
    if (busy || !allowed) return
    const url = cleanApiAddress(address)
    if (!url || (!url.startsWith('https://') && !['localhost','127.0.0.1','[::1]'].includes(new URL(url).hostname))) return setError(errors.invalid_address[zh ? 0 : 1])
    if (!name.trim() || useBillingStore.getState().config.accounts.some(a =>
      a.id !== account?.id && a.name.trim().toLowerCase() === name.trim().toLowerCase())) {
      return setError(zh ? '请输入不重复的供应商名称。' : 'Enter a unique provider name.')
    }
    const input = e.currentTarget.elements.namedItem('key') as HTMLInputElement
    const key = input.value.trim()
    if (!key || url.includes(key)) return setError(errors.invalid_address[zh ? 0 : 1])
    input.value = ''
    setBusy(true)
    setError('')
    try {
      const result = await invoke<RelayQuota>('query_relay_quota', { address: url, platform, key })
      const checked = Math.floor(Date.now() / 1000)
      const id = account?.id ?? crypto.randomUUID()
      const historyId = await balanceHistoryPrefix(JSON.stringify([id, url, result.platform, key])) + result.unit
      if (!useSources.getState().data?.quota.enabled) throw 'permission_denied'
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
            <label>{zh ? '平台' : 'Platform'}<select value={platform} disabled={busy} onChange={e => setPlatform(e.target.value)}>
              <option value="auto">{zh ? '自动识别' : 'Auto-detect'}</option>
              <option value="new-api">New API</option><option value="one-api">One API</option>
            </select></label>
          </div>
          <label>{zh ? '中转站 API 地址' : 'Relay API URL'}<input type="url" required maxLength={500} placeholder="https://api.example.com/v1"
            readOnly={!!account?.apiUrl} value={address} disabled={busy} onChange={e => setAddress(e.target.value)} /></label>
          <label>{zh ? 'API 密钥' : 'API key'}<input name="key" required type="password" autoComplete="off" disabled={busy} placeholder="sk-…" /></label>
          <p>{zh ? '支持 New API 和 One API。请核对地址，密钥仅发送至上方站点，不在本机保存。' : 'Supports New API and One API. Verify the URL. The key is sent only to this site and is not stored.'}</p>
          <p>{zh ? '仅保存额度快照，不导入调用记录。查询成功后以站点读数为准，暂停本机估算扣减。' : 'Saves a quota snapshot only. No calls are imported. A successful check replaces local balance estimates.'}</p>
        </> : <>
          <p>{errors.permission_denied[zh ? 0 : 1]}</p>
          <button type="button" className="be-inline" onClick={() => { close(); useAppStore.getState().setPage('sources') }}>{t('nav.sources')} ↗</button>
        </>}
        {error && <p role="alert">{error}</p>}
      </div>
      <footer>
        {account?.relay && <button type="button" className="be-inline" disabled={busy} onClick={manual}>{zh ? '切回手动估算' : 'Use manual estimate'}</button>}
        <button type="button" disabled={busy} onClick={close}>{t('common.cancel')}</button>
        {allowed && <button type="submit" disabled={busy} className="be-primary">{busy ? t('common.loading') : zh ? '授权并查询' : 'Authorize and check'}</button>}
      </footer>
    </form>
  </dialog>
}
