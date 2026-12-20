import { useEffect, useState } from 'react'
import type { LocalChannels } from './localChannels'
import { saveQuotaReadings, subscriptionReadings } from './quotaHistory'
import { invoke, isTauri } from './tauri'

type Reading = { data?: LocalChannels; now: number; failed?: boolean }

// Quota polling must not wait for (or retry) the full conversation history.
export function useLocalChannels(enabled: boolean, revision: number, focused = true) {
  const [reading, setReading] = useState<Reading>({ now: 0 })

  useEffect(() => {
    if (!isTauri || !enabled) return
    let active = true
    let timer: number
    async function read() {
      let delay = focused ? 30_000 : 60_000
      try {
        const data = await invoke<LocalChannels>('get_local_channels')
        if (!active) return
        const now = Date.now() / 1000
        setReading({ data, now })
        saveQuotaReadings(subscriptionReadings(data, now), now)
        if (!data.quota.checked) delay = 2_000
        else {
          // A reset can happen between background scans. Stop showing its previous balance on time.
          const windows = [...data.quota.windows, ...(data.quota.accounts ?? []).flatMap(a => a.windows), ...(data.quota.installed ?? []).flatMap(d => d.windows ?? [])]
          for (const end of [data.quota.checked + 240.001, ...windows.map(w => w.reset)]) {
            if (end && end > now) delay = Math.min(delay, Math.ceil((end - now) * 1000))
          }
        }
      } catch {
        delay = 5_000
        if (active) setReading(previous => ({ ...previous, now: Date.now() / 1000, failed: true }))
      }
      if (active) timer = window.setTimeout(read, delay)
    }
    void read()
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [enabled, revision, focused])

  return reading
}
