import { create } from 'zustand'
import { invoke, isTauri } from '../lib/tauri'
import { feedCheckDue, type FeedResult } from '../lib/resetFeeds'
import { useSources } from './sourceStore'
import { useNotificationStore } from './notificationStore'

type State = {
  result?: FeedResult
  checked: number
  pending: boolean
  refresh: () => Promise<void>
  clear: () => void
}

function enabled() {
  const data = useSources.getState().data
  return isTauri && data?.onboarded && data.quota.enabled && useNotificationStore.getState().config.resetFeeds
}

// Replace the entire subscribed set, including failures and withdrawals.
// A scope change or opt-out invalidates any outstanding response.
const empty = { checked: 0, pending: false, result: undefined }
export const useResetFeeds = create<State>((set, get) => {
  let generation = 0
  return {
    ...empty,
    clear: () => {
      generation++
      set(empty)
    },
    refresh: async () => {
      if (!enabled() || get().pending) return
      const request = ++generation
      const { resetPriorityOnly: priorityOnly, resetSocial: includeSocial } = useNotificationStore.getState().config
      set({ pending: true })
      const response = await invoke<FeedResult>('fetch_reset_feeds', { priorityOnly, includeSocial }).catch(() => undefined)
      if (request !== generation) return
      if (!enabled() || priorityOnly !== useNotificationStore.getState().config.resetPriorityOnly) {
        get().clear()
        return
      }
      const result = Array.isArray(response?.ok) && Array.isArray(response?.entries) ? response : { ok: [], entries: [] }
      set({ result, checked: Date.now() / 1000, pending: false })
    },
  }
})

// A React remount is not a permission change. Preserve the pending request
// and check time across remounts, but discard both on actual revocation.
useNotificationStore.subscribe(({ config }, previous) => {
  if (config.resetFeeds !== previous.config.resetFeeds || config.resetSocial !== previous.config.resetSocial || config.resetPriorityOnly !== previous.config.resetPriorityOnly) {
    useResetFeeds.getState().clear()
  }
})
useSources.subscribe(({ data }) => {
  if (!data?.onboarded || !data.quota.enabled) useResetFeeds.getState().clear()
})

export function currentFeed(now: number) {
  const { result, checked, pending, refresh } = useResetFeeds.getState()
  if (!enabled() || pending) return
  if (!result || feedCheckDue(checked, now)) {
    void refresh()
    return
  }
  return result
}
