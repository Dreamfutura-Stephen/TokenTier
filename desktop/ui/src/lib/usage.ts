import { useSources } from '../stores/sourceStore'
import { useLocalChannels } from './useLocalChannels'
import { applyLocalConfig } from './localChannels'
import { useEffect, useMemo, useState } from 'react'
import { invoke, isTauri } from './tauri'

import type { RequestLog } from './usageMetrics'
export { logsForRange, type RequestLog } from './usageMetrics'

type UsageSnapshot = {
  logs: RequestLog[]
  excluded?: RequestLog[]
  warnings: string[]
  receivedAt?: number
  scanning: boolean
}

const empty: UsageSnapshot = { logs: [], warnings: [], scanning: isTauri }

export function useUsageLogs(revision = 0, quotaVisible = false) {
  const [quotaRevision, setQuotaRevision] = useState(0)
  const sources = useSources(s => s.data)
  const usageAllowed = !!(sources?.local.enabled || sources?.magpie.enabled || sources?.ccSwitch.enabled)
  const quotaAllowed = !!sources?.quota.enabled
  const reading = useLocalChannels(quotaAllowed, revision + quotaRevision, quotaVisible)
  async function refreshQuota() {
    try {
      await invoke('refresh_local_quota')
    } finally {
      setQuotaRevision(v => v + 1)
    }
  }
  const [data, setSnapshot] = useState(empty)
  const [sourceRevision, setSourceRevision] = useState(0)
  useEffect(() => {
    const reload = () => {
      setSnapshot(empty)
      setSourceRevision(n => n + 1)
    }
    window.addEventListener('tokentier-usage-sources', reload)
    return () => window.removeEventListener('tokentier-usage-sources', reload)
  }, [])

  useEffect(() => {
    if (!isTauri || !usageAllowed) return
    let active = true
    let timer: number
    async function refresh() {
      let delay = 60_000
      try {
        const result = await invoke<UsageSnapshot>('get_local_usage')
        if (!active) return
        setSnapshot({ ...result, receivedAt: Date.now() / 1000 })
        if (result.scanning) delay = 2000
      } catch {
        if (active) setSnapshot(previous => ({
          ...previous, warnings: ['read_error'], scanning: false,
        }))
      }
      if (active) timer = window.setTimeout(refresh, delay)
    }
    void refresh()
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [sourceRevision, revision, usageAllowed])

  const localChannels = quotaAllowed ? reading.data : undefined
  const logs = useMemo(() => applyLocalConfig(data.logs, localChannels, reading.now), [data.logs, localChannels, reading.now])
  return { ...data, scanning: usageAllowed && data.scanning, usageAllowed, quotaAllowed, logs, localChannels, observedAt: reading.now, quotaFailed: reading.failed, refreshQuota }
}
