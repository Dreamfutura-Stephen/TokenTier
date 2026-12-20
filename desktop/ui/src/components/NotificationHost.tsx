import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { isTauri, listen } from '../lib/tauri'
import { useSources } from '../stores/sourceStore'
import { useNotificationStore } from '../stores/notificationStore'

const iconForType = {
  quotaWarning: 'warning',
  quotaRefresh: 'sync',
  planExpiry: 'event_upcoming',
  taskDone: 'check_circle',
  taskFail: 'error',
  system: 'notifications_active',
}

export default function NotificationHost() {
  const { t } = useTranslation()
  const local = useSources(s => s.data?.local.enabled)
  useEffect(() => {
    if (!isTauri || !local) return
    let active = true
    const subscription = listen<string>('codex-task-result', ({ payload }) => {
      if (!active || !useSources.getState().data?.local.enabled) return
      if (payload !== 'taskDone' && payload !== 'taskFail') return
      void useNotificationStore.getState().emit({
        type: payload, title: 'Codex', body: t('settings.' + payload),
      })
    }).catch(() => undefined)
    return () => { active = false; void subscription.then(dispose => dispose?.()) }
  }, [local, t])

  const toasts = useNotificationStore((state) => state.toasts)
  const removeToast = useNotificationStore((state) => state.removeToast)
  const markRead = useNotificationStore((state) => state.markRead)

  useEffect(() => {
    if (!toasts.length) return
    const timers = toasts.map((toast) => window.setTimeout(() => removeToast(toast.id), 5200))
    return () => timers.forEach(window.clearTimeout)
  }, [removeToast, toasts])

  if (!toasts.length) return null

  return (
    <div className="notification-toast-stack" aria-live="polite" aria-atomic="false">
      {toasts.map((toast) => (
        <button
          key={toast.id}
          type="button"
          className={`notification-toast is-${toast.type}`}
          onClick={() => {
            markRead(toast.id)
            removeToast(toast.id)
          }}
        >
          <span className="material-symbols-outlined">{iconForType[toast.type]}</span>
          <span className="notification-toast-copy">
            <strong>{toast.title}</strong>
            <em>{toast.body}</em>
          </span>
          <span className="material-symbols-outlined notification-toast-close">close</span>
        </button>
      ))}
    </div>
  )
}
