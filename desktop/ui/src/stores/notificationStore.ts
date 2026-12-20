import { create } from 'zustand'
import { invoke, isTauri, sendSystemNotification } from '../lib/tauri.ts'

export const NOTIF_KEY = 'tokennet_notifications'
const NOTIF_ITEMS_KEY = 'tokennet_notification_items'

const eventTypes = ['quotaWarning', 'quotaRefresh', 'planExpiry', 'system'] as const
export type NotificationEventType = typeof eventTypes[number]

export type NotificationFailure = 'system' | 'island' | 'voice' | 'storage'

export type NotificationConfig = {
  islandEnabled: boolean
  planExpiry: boolean
  expiryDays: number
  expiryTime: string
  popupEnabled: boolean
  systemEnabled: boolean
  voiceEnabled: boolean
  quotaWarning: boolean
  quotaRefresh: boolean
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
  setConfig: (config: NotificationConfig) => boolean
  emit: (input: Omit<NotificationItem, 'id' | 'createdAt' | 'read'>, preview?: NotificationConfig) => Promise<NotificationFailure[]>
  removeToast: (id: string) => void
  markRead: (id: string) => void
  markAllRead: () => void
  clear: () => void
}

const defaults: NotificationConfig = {
  popupEnabled: true,
  systemEnabled: true,
  islandEnabled: true,
  voiceEnabled: false,
  planExpiry: true,
  expiryDays: 3,
  expiryTime: '09:00',
  quotaWarning: true,
  quotaRefresh: true,
  quotaThreshold: 20,
}

const validDays = (days: number) => Number.isInteger(days) && days >= 1 && days <= 30
const validTime = (time: string) => typeof time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(time)

export function loadNotificationConfig(): NotificationConfig {
  const config = { ...defaults }
  try {
    const raw = localStorage.getItem(NOTIF_KEY)
    if (!raw) return config
    const saved = JSON.parse(raw)
    for (const key of ['popupEnabled', 'voiceEnabled', 'islandEnabled', 'planExpiry', 'quotaWarning', 'quotaRefresh'] as const) {
      if (typeof saved[key] === 'boolean') config[key] = saved[key]
    }
    // Older versions used popupEnabled for both channels.
    config.systemEnabled = typeof saved.systemEnabled === 'boolean' ? saved.systemEnabled : config.popupEnabled
    const { expiryDays, expiryTime, quotaThreshold } = saved
    if (validDays(expiryDays)) config.expiryDays = expiryDays
    if (validTime(expiryTime)) config.expiryTime = expiryTime
    if (Number.isInteger(quotaThreshold) && quotaThreshold >= 5 && quotaThreshold <= 50) config.quotaThreshold = quotaThreshold
  } catch { /* Invalid or unavailable storage leaves the defaults intact. */ }
  return config
}

function loadNotificationItems(): NotificationItem[] {
  try {
    const raw = localStorage.getItem(NOTIF_ITEMS_KEY)
    const items = raw ? JSON.parse(raw) as NotificationItem[] : []
    return items.filter(item => eventTypes.includes(item?.type)).slice(0, 20)
  } catch {
    return []
  }
}

function persistItems(items: NotificationItem[]) {
  try {
    localStorage.setItem(NOTIF_ITEMS_KEY, JSON.stringify(items.slice(0, 20)))
    return true
  } catch { return false }
}

function eventEnabled(config: NotificationConfig, type: NotificationEventType) {
  if (type === 'system') return true
  return eventTypes.includes(type) && config[type]
}

function speak(body: string) {
  if (!('speechSynthesis' in window)) return false
  window.speechSynthesis.cancel()
  const utterance = new SpeechSynthesisUtterance(body)
  utterance.rate = 0.96
  window.speechSynthesis.speak(utterance)
  return true
}

export const useNotificationStore = create<NotificationState>()((set, get) => ({
  config: loadNotificationConfig(),
  items: loadNotificationItems(),
  toasts: [],

  setConfig: (config) => {
    if (!validTime(config.expiryTime) || !validDays(config.expiryDays)) return false
    try {
      localStorage.setItem(NOTIF_KEY, JSON.stringify(config))
    } catch { return false }
    set({ config })
    return true
  },

  emit: async (input, preview) => {
    const config = preview ?? get().config
    if (!eventEnabled(config, input.type)) return []
    const failed: NotificationFailure[] = []

    const item: NotificationItem = {
      ...input,
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      createdAt: new Date().toISOString(),
      read: false,
    }
    const items = [item, ...get().items].slice(0, 20)
    if (!persistItems(items)) failed.push('storage')
    set((state) => ({
      items,
      toasts: config.popupEnabled ? [item, ...state.toasts].slice(0, 3) : state.toasts,
    }))

    // One unavailable channel must not prevent delivery to another.
    const { title, body } = item
    const attempts: Promise<void>[] = []
    async function deliver(channel: NotificationFailure, send: () => Promise<boolean> | boolean) {
      try {
        if (await send()) return
      } catch { /* Return the channel name without exposing native error details. */ }
      failed.push(channel)
    }
    if (config.islandEnabled) attempts.push(deliver('island', () =>
      isTauri && invoke<boolean>('publish_island_notification', { title, body })))
    if (config.systemEnabled) attempts.push(deliver('system', () => sendSystemNotification(title, body)))
    if (config.voiceEnabled) attempts.push(deliver('voice', () => speak(`${title}。${body}`)))
    await Promise.all(attempts)
    return failed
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
