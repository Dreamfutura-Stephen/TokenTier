import { useState } from 'react'
import { useLocalChannels } from '../../lib/useLocalChannels'
import { invoke, isTauri } from '../../lib/tauri'
import { agentSubscription } from './agentSubscription'

export function useAgentQuota(key?: string) {
  const [revision, setRevision] = useState(0)
  const [refreshing, setRefreshing] = useState(false)
  const reading = useLocalChannels(true, revision)

  async function refreshQuota() {
    if (refreshing || !isTauri) return
    setRefreshing(true)
    try {
      await invoke('refresh_local_quota')
    } catch {
      // A timeout does not invalidate an unexpired snapshot. Re-read the local state below.
    } finally {
      setRevision(v => v + 1)
      setRefreshing(false)
    }
  }

  const subscription = key && reading.data ? agentSubscription(key, reading.data, reading.now) : undefined
  return { subscription, refreshing, refreshQuota, failed: reading.failed, loading: !reading.now && isTauri }
}
