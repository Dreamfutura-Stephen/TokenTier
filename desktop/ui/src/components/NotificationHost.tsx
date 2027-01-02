import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import OfficialLink from './OfficialLink'
import { useNotificationStore } from '../stores/notificationStore'

const iconForType = {
  quotaWarning: 'warning',
  quotaRefresh: 'sync',
  quotaEarlyReset: 'bolt',
  quotaResetSoon: 'schedule',
  planExpiry: 'event_upcoming',
  system: 'notifications_active',
}

export default function NotificationHost() {
  const { t } = useTranslation()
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
      {toasts.map((toast) => toast.officialUrl || toast.socialUrl ? (
        <div key={toast.id} className={`notification-toast is-${toast.type}`}>
          <span className="material-symbols-outlined">{iconForType[toast.type]}</span>
          <div className="notification-toast-copy">
            <strong>{toast.title}</strong>
            <em>{toast.body}</em>
            <OfficialLink url={toast.officialUrl} socialUrl={toast.socialUrl} source={toast.socialSource} onOpened={() => { markRead(toast.id); removeToast(toast.id) }} />
          </div>
          <button type="button" aria-label={t('common.close')} onClick={() => removeToast(toast.id)}>
            <span className="material-symbols-outlined notification-toast-close">close</span>
          </button>
        </div>
      ) : (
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
