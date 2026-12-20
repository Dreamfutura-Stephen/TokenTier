import { useCallback, useEffect, useRef, useState } from 'react'
import { invoke } from '../lib/tauri'
import { useSources } from '../stores/sourceStore'
import type { officialApis } from '../lib/apiFunding'

export type Balance = { currency: string; total: string; checked?: number }
export type OfficialApi = typeof officialApis[number]

export default function OfficialBalance({ api, zh, apply, quick, channelId, saving }: {
  api: OfficialApi; zh: boolean; apply: (row: Balance) => void; quick?: boolean; channelId?: number; saving?: boolean
}) {
  const enabled = useSources(s => s.data?.quota.enabled)
  const key = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [rows, setRows] = useState<Balance[]>([])
  const [error, setError] = useState('')
  const started = useRef(false)
  const platform = api.platform
  const check = useCallback(async (credentials: { key: string } | { channelId: number }) => {
    setBusy(true)
    setRows([])
    setError('')
    try {
      const balances = await invoke<Balance[]>('query_official_balance', { platform, ...credentials })
      if (useSources.getState().data?.quota.enabled) setRows(balances.map(row => ({ ...row, checked: Math.floor(Date.now() / 1000) })))
    } catch (err) {
      setError(err === 'missing_key' ? (zh ? '未找到匹配的渠道密钥，请输入官方密钥。' : 'Enter an official key for this channel.')
        : err === 'unauthorized' ? (zh ? '请检查密钥及所属站点。' : 'Check the key and region.')
        : (zh ? '余额查询失败，可重试或手动填写。' : 'Check failed. Retry or enter the balance manually.'))
    } finally { setBusy(false) }
  }, [platform, zh])
  useEffect(() => {
    if (channelId == null || started.current || !enabled) return
    started.current = true
    void check({ channelId })
  }, [channelId, enabled, check])
  function submit() {
    const secret = key.current?.value.trim()
    if (busy || saving) return
    if (!secret) {
      setError(zh ? '请输入 API Key。' : 'Enter an API key.')
      key.current?.focus()
      return
    }
    key.current!.value = ''
    void check({ key: secret })
  }
  const content = !enabled ? <p>{zh ? '请在数据源管理中开启额度查询。' : 'Enable quota checks in Data sources.'}</p> : <>
    <p>{api.host} · {zh ? '密钥仅用于本次查询，不保存。' : 'Entered keys are never saved.'}</p>
    {channelId != null && <button type="button" disabled={busy || saving} onClick={() => void check({ channelId })}>
      {zh ? '使用渠道密钥重新查询' : 'Retry with channel key'}
    </button>}
    <div className="be-link">
      <input ref={key} type="password" autoComplete="new-password" placeholder={zh ? '粘贴官方 API Key' : 'Paste an official API key'} aria-label="API Key"
        onChange={() => { setRows([]); setError('') }}
        disabled={busy || saving} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); void submit() } }}/>
      <button type="button" disabled={busy || saving} onClick={submit}>{busy ? (zh ? '查询中…' : 'Checking…') : zh ? '查询' : 'Check'}</button>
    </div>
    {error && <p role="alert">{error}</p>}
    {rows.length > 0 && <p>{zh ? '可用余额（含赠金或代金券）' : 'Available including grants and vouchers'}</p>}
    {rows.map(row => <div className="be-link" key={row.currency}>
      <output>{row.currency} {row.total}</output>
      <button type="button" disabled={saving} className={quick ? 'be-primary' : undefined} onClick={() => apply(row)}>
        {quick ? (zh ? '保存此余额' : 'Save balance') : (zh ? '填入余额' : 'Use balance')}
      </button>
    </div>)}
  </>
  return <div className="be-official">{content}</div>
}
