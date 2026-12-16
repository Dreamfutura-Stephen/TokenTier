/* Tauri IPC helpers — Tauri v1 API, gracefully falls back when running in browser */

const isTauri = typeof window !== 'undefined' && (
  '__TAURI__' in window ||
  '__TAURI_IPC__' in window ||
  '__TAURI_METADATA__' in window
)

export { isTauri }

export function isWindowsPlatform() {
  if (typeof navigator === 'undefined') return false
  const { userAgentData } = navigator as Navigator & { userAgentData?: { platform?: string } }
  return /^win/i.test(navigator.platform) || userAgentData?.platform === 'Windows' || /Windows NT/i.test(navigator.userAgent)
}

// Cache for Tauri modules to avoid repeated imports
let tauriModule: typeof import('@tauri-apps/api/tauri') | null = null
let windowModule: typeof import('@tauri-apps/api/window') | null = null
let eventModule: typeof import('@tauri-apps/api/event') | null = null
let dialogModule: typeof import('@tauri-apps/api/dialog') | null = null
let shellModule: typeof import('@tauri-apps/api/shell') | null = null
let notificationModule: typeof import('@tauri-apps/api/notification') | null = null

async function getTauriModule() {
  if (!isTauri) return null
  if (!tauriModule) {
    try {
      tauriModule = await import('@tauri-apps/api/tauri')
    } catch (e) {
      console.error('Failed to import @tauri-apps/api/tauri:', e)
      return null
    }
  }
  return tauriModule
}

async function getWindowModule() {
  if (!isTauri) return null
  if (!windowModule) {
    try {
      windowModule = await import('@tauri-apps/api/window')
    } catch (e) {
      console.error('Failed to import @tauri-apps/api/window:', e)
      return null
    }
  }
  return windowModule
}

async function getEventModule() {
  if (!isTauri) return null
  if (!eventModule) {
    try {
      eventModule = await import('@tauri-apps/api/event')
    } catch (e) {
      console.error('Failed to import @tauri-apps/api/event:', e)
      return null
    }
  }
  return eventModule
}

export async function invoke<T = unknown>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!isTauri) {
    console.warn(`[tauri] invoke('${cmd}') called outside Tauri`)
    return undefined as T
  }
  const mod = await getTauriModule()
  if (!mod) {
    throw new Error('Tauri API not available')
  }
  return mod.invoke(cmd, args) as Promise<T>
}

export async function getWindow() {
  if (!isTauri) return null
  const mod = await getWindowModule()
  if (!mod) return null
  return mod.appWindow
}

export async function minimizeWindow() {
  const win = await getWindow()
  await win?.minimize()
}

export async function maximizeWindow() {
  const win = await getWindow()
  await win?.toggleMaximize()
}

export async function startDraggingWindow() {
  const win = await getWindow()
  await win?.startDragging()
}

export async function closeWindow() {
  // Tauri v1's programmatic close bypasses the native CloseRequested handler.
  if (isWindowsPlatform()) return invoke<void>('close_main_window')
  const win = await getWindow()
  await win?.close()
}

export function getPlatform(): string {
  if (!isTauri) return 'browser'
  return (window as unknown as { __TAURI__: { __currentWindow?: { label?: string }; os?: { platform?: string } } })
    .__TAURI__?.os?.platform ?? 'unknown'
}

async function getDialogModule() {
  if (!isTauri) return null
  if (!dialogModule) {
    try {
      dialogModule = await import('@tauri-apps/api/dialog')
    } catch (e) {
      console.error('Failed to import @tauri-apps/api/dialog:', e)
      return null
    }
  }
  return dialogModule
}

async function getShellModule() {
  if (!isTauri) return null
  if (!shellModule) {
    try {
      shellModule = await import('@tauri-apps/api/shell')
    } catch (e) {
      console.error('Failed to import @tauri-apps/api/shell:', e)
      return null
    }
  }
  return shellModule
}

async function getNotificationModule() {
  if (!isTauri) return null
  if (!notificationModule) {
    try {
      notificationModule = await import('@tauri-apps/api/notification')
    } catch (e) {
      console.error('Failed to import @tauri-apps/api/notification:', e)
      return null
    }
  }
  return notificationModule
}

export async function sendSystemNotification(title: string, body: string) {
  if (!isTauri) {
    if (!('Notification' in window)) return
    const permission = Notification.permission === 'granted'
      ? 'granted'
      : await Notification.requestPermission()
    if (permission === 'granted') {
      new Notification(title, { body })
    }
    return
  }

  const mod = await getNotificationModule()
  if (!mod) return
  let granted = await mod.isPermissionGranted()
  if (!granted) {
    const permission = await mod.requestPermission()
    granted = permission === 'granted'
  }
  if (granted) {
    mod.sendNotification({ title, body })
  }
}

export async function setIslandVisible(visible: boolean, tray?: { trayVisible: boolean; startInTray: boolean; closeToTray: boolean }) {
  if (!isTauri) return true
  try {
    await invoke('set_island_visible', isWindowsPlatform() ? { visible, ...tray } : { visible })
    return true
  } catch (error) {
    console.warn('[tauri] set_island_visible failed:', error)
    return false
  }
}

export async function openExternalUrl(url: string) {
  if (!isTauri) {
    window.open(url, '_blank', 'noopener,noreferrer')
    return
  }
  const mod = await getShellModule()
  if (!mod) {
    window.open(url, '_blank', 'noopener,noreferrer')
    return
  }
  await mod.open(url)
}

export async function openFileDialog(options?: { filters?: { name: string; extensions: string[] }[]; multiple?: boolean }): Promise<string | string[] | null> {
  if (!isTauri) {
    console.warn('[tauri] openFileDialog called outside Tauri')
    return null
  }
  const mod = await getDialogModule()
  if (!mod) return null
  return mod.open(options ?? {})
}

export async function listen<T = unknown>(event: string, callback: (event: { payload: T }) => void): Promise<() => void> {
  if (!isTauri) {
    console.warn(`[tauri] listen('${event}') called outside Tauri`)
    return () => {}
  }
  const mod = await getEventModule()
  if (!mod) {
    throw new Error('Tauri event API not available')
  }
  return mod.listen(event, callback)
}
