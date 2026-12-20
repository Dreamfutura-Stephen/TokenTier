import { useCallback, useEffect, useRef, useState } from 'react'
import type { Balance } from './OfficialBalance'
import { invoke } from '../lib/tauri'

export default function CloudBalance({ zh, orders }: { zh: boolean; orders?: () => void }) {
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<Balance>()
  const [error, setError] = useState('')
  const started = useRef(false)
  const query = useCallback(async () => {
    setBusy(true)
    setError('')
    setResult(undefined)
    try {
      setResult(await invoke<Balance>('query_aliyun_balance'))
    } catch (reason) {
      setError(reason === 'missing_cli' ? (zh ? '本机暂时无法查询云账户。' : 'Cloud account lookup unavailable.')
        : zh ? '查询失败，请检查默认账号登录状态和 bss:DescribeAcccount 权限。' : 'Check your active profile and bss:DescribeAcccount permission.')
    } finally { setBusy(false) }
  }, [zh])
  useEffect(() => {
    if (started.current) return
    started.current = true
    void query()
  }, [query])
  return <>
    <p>{zh ? '使用本机 CLI 当前账号。中国站账户可用额度可能包含信用额度，不能作为百炼专属余额。'
      : 'Uses the current China site CLI profile. Available funds may include credit and cover the entire cloud account.'}</p>
    <div className="be-link">
      <output>{busy ? (zh ? '查询中…' : 'Checking…') : result ? result.currency + ' ' + result.total : '—'}</output>
      <button type="button" disabled={busy} onClick={query}>{zh ? '重新查询' : 'Check again'}</button>
    </div>
    {error && <p role="alert">{error}</p>}
    {orders && <button type="button" className="be-inline" onClick={orders}>{zh ? '获取百炼预付订单 →' : 'Fetch Model Studio orders →'}</button>}
  </>
}
