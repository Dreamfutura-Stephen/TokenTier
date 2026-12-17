import { useLocalChannels } from './useLocalChannels'
import { applyLocalConfig } from './localChannels'
import { useEffect, useMemo, useState } from 'react'
import { invoke, isTauri } from './tauri'

import type { RequestLog } from './usageMetrics'
export { logsForRange, type RequestLog } from './usageMetrics'

type UsageSnapshot = {
  logs: RequestLog[]
  warnings: string[]
  scanning: boolean
}

const empty: UsageSnapshot = { logs: [], warnings: [], scanning: isTauri }

export function useUsageLogs(gateway = false, revision = 0, quotaVisible = false) {
  const [quotaRevision, setQuotaRevision] = useState(0)
  const reading = useLocalChannels(!gateway, revision + quotaRevision, quotaVisible)
  async function refreshQuota() {
    try {
      await invoke('refresh_local_quota')
    } finally {
      setQuotaRevision(v => v + 1)
    }
  }
  const [snapshot, setSnapshot] = useState({ gateway, data: empty })

  useEffect(() => {
    if (!isTauri) return
    let active = true
    let timer: number
    async function refresh() {
      let delay = 60_000
      try {
        const result: UsageSnapshot = gateway
          ? { logs: await invoke<RequestLog[]>('get_recent_request_logs'), warnings: [], scanning: false }
          : await invoke<UsageSnapshot>('get_local_usage')
        if (!active) return
        setSnapshot({ gateway, data: result })
        if (result.scanning) delay = 2000
      } catch {
        if (active) setSnapshot(previous => ({
          gateway, data: { ...(previous.gateway === gateway ? previous.data : empty), warnings: ['read_error'], scanning: false },
        }))
      }
      if (active) timer = window.setTimeout(refresh, delay)
    }
    void refresh()
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [gateway, revision])

  const data = snapshot.gateway === gateway ? snapshot.data : empty
  const localChannels = gateway ? undefined : reading.data
  const logs = useMemo(() => applyLocalConfig(data.logs, localChannels), [data.logs, localChannels])
  return { ...data, logs, localChannels, observedAt: reading.now, quotaFailed: reading.failed, refreshQuota }
}
