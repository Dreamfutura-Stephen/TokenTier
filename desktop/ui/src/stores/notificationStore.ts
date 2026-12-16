import { create } from 'zustand'
import { sendSystemNotification } from '../lib/tauri'

export const NOTIF_KEY = 'tokennet_notifications'
const NOTIF_ITEMS_KEY = 'tokennet_notification_items'

export type NotificationEventType = 'quotaWarning' | 'quotaRefresh' | 'taskDone' | 'taskFail' | 'system'

export type NotificationConfig = {
  popupEnabled: boolean
  voiceEnabled: boolean
  quotaWarning: boolean
  quotaRefresh: boolean
  taskDone: boolean
  taskFail: boolean
  quotaThreshold: number
}

export type NotificationItem = {
  id: string
  type: NotificationEventType
  title: string
  body: string
  createdAt: string
  read: boolean
}

type NotificationState = {
  config: NotificationConfig
  items: NotificationItem[]
  toasts: NotificationItem[]
  setConfig: (config: NotificationConfig) => void
  emit: (input: Omit<NotificationItem, 'id' | 'createdAt' | 'read'>) => void
  removeToast: (id: string) => void
  markRead: (id: string) => void
  markAllRead: () => void
  clear: () => void
}

export function loadNotificationConfig(): NotificationConfig {
  try {
    const raw = localStorage.getItem(NOTIF_KEY)
    if (raw) {
      const cfg = JSON.parse(raw) as Partial<NotificationConfig>
      return {
        popupEnabled: cfg.popupEnabled ?? true,
        voiceEnabled: cfg.voiceEnabled ?? false,
        quotaWarning: cfg.quotaWarning ?? true,
        quotaRefresh: cfg.quotaRefresh ?? true,
        taskDone: cfg.taskDone ?? true,
        taskFail: cfg.taskFail ?? true,
        quotaThreshold: cfg.quotaThreshold ?? 20,
      }
    }
  } catch { /* ignore */ }
  return {
    popupEnabled: true,
    voiceEnabled: false,
    quotaWarning: true,
    quotaRefresh: true,
    taskDone: true,
    taskFail: true,
    quotaThreshold: 20,
  }
}

function loadNotificationItems(): NotificationItem[] {
  try {
    const raw = localStorage.getItem(NOTIF_ITEMS_KEY)
    const items = raw ? JSON.parse(raw) as NotificationItem[] : []
    return items.slice(0, 20)
  } catch {
    return []
  }
}

function persistItems(items: NotificationItem[]) {
  localStorage.setItem(NOTIF_ITEMS_KEY, JSON.stringify(items.slice(0, 20)))
}

function eventEnabled(config: NotificationConfig, type: NotificationEventType) {
  if (type === 'system') return true
  return config[type]
}

function speak(body: string) {
  if (!('speechSynthesis' in window)) return
  window.speechSynthesis.cancel()
  const utterance = new SpeechSynthesisUtterance(body)
  utterance.rate = 0.96
  window.speechSynthesis.speak(utterance)
}

export const useNotificationStore = create<NotificationState>()((set, get) => ({
  config: loadNotificationConfig(),
  items: loadNotificationItems(),
  toasts: [],

  setConfig: (config) => {
    localStorage.setItem(NOTIF_KEY, JSON.stringify(config))
    set({ config })
  },

  emit: (input) => {
    const { config } = get()
    if (!eventEnabled(config, input.type)) return

    const item: NotificationItem = {
      ...input,
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      createdAt: new Date().toISOString(),
      read: false,
    }
    const items = [item, ...get().items].slice(0, 20)
    persistItems(items)
    set((state) => ({
      items,
      toasts: config.popupEnabled ? [item, ...state.toasts].slice(0, 3) : state.toasts,
    }))

    if (config.voiceEnabled) speak(`${item.title}。${item.body}`)
    if (config.popupEnabled) void sendSystemNotification(item.title, item.body)
  },

  removeToast: (id) => set((state) => ({ toasts: state.toasts.filter((item) => item.id !== id) })),

  markRead: (id) => {
    const items = get().items.map((item) => item.id === id ? { ...item, read: true } : item)
    persistItems(items)
    set({ items })
  },

  markAllRead: () => {
    const items = get().items.map((item) => ({ ...item, read: true }))
    persistItems(items)
    set({ items })
  },

  clear: () => {
    persistItems([])
    set({ items: [], toasts: [] })
  },
}))
