import { useState, useRef, useEffect, type MouseEvent as ReactMouseEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { isMacPlatform, useAppStore, type SettingsSection } from '../../stores/appStore'
import { closeWindow, minimizeWindow, maximizeWindow, startDraggingWindow, isTauri, isWindowsPlatform } from '../../lib/tauri'
import { useNotificationStore } from '../../stores/notificationStore'

import './WindowChrome.css'

function detectPlatform(): 'macos' | 'windows' | 'linux' | 'browser' {
  if (!isTauri) return 'browser'
  if (isWindowsPlatform()) return 'windows'
  return isMacPlatform() ? 'macos' : 'linux'
}

const platform = detectPlatform()
export const TITLEBAR_HEIGHT = 46

const LANGS = [
  { code: 'zh', label: '简体中文' },
  { code: 'en', label: 'English' },
  { code: 'zh-tw', label: '繁體中文' },
  { code: 'ja', label: '日本語' },
  { code: 'ko', label: '한국어' },
  { code: 'es', label: 'Español' },
  { code: 'fr', label: 'Français' },
]

const USER_PROFILE_STORAGE_KEYS = [
  'tokentier-user-profile',
  'tokennet-user-profile',
  'tokentier-profile',
  'tokennet-profile',
  'user-profile',
  'profile',
  'user',
]

const getStringValue = (value: unknown) => typeof value === 'string' ? value.trim() : ''

const readNicknameFromObject = (value: unknown): string => {
  if (!value || typeof value !== 'object') return ''
  const record = value as Record<string, unknown>
  const directName = getStringValue(record.nickname)
    || getStringValue(record.nickName)
    || getStringValue(record.displayName)
    || getStringValue(record.display_name)
  if (directName) return directName
  if ('user' in record) return readNicknameFromObject(record.user)
  if ('profile' in record) return readNicknameFromObject(record.profile)
  if ('state' in record) return readNicknameFromObject(record.state)
  return ''
}

const getStoredDisplayName = () => {
  if (typeof window === 'undefined') return ''
  for (const key of USER_PROFILE_STORAGE_KEYS) {
    const raw = window.localStorage.getItem(key)
    if (!raw) continue
    const plainName = getStringValue(raw)
    if (plainName && !plainName.startsWith('{')) return plainName
    try {
      const nickname = readNicknameFromObject(JSON.parse(raw))
      if (nickname) return nickname
    } catch {
      // Ignore localStorage keys that are not JSON profile payloads.
    }
  }
  return ''
}

type Menu = 'notifications' | 'profile' | 'language'

function useChromeMenu() {
  const [menu, setMenu] = useState<Menu | null>(null)
  const actionsRef = useRef<HTMLDivElement>(null)
  const { lang, setLang, setSettingsSection, setPage } = useAppStore()
  useEffect(() => {
    if (!menu) return
    const outside = (event: Event) => {
      if (!actionsRef.current?.contains(event.target as Node)) setMenu(null)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setMenu(null)
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [menu])

  const toggle = (next: Menu) => setMenu(menu === next ? null : next)
  const openSettings = (section: SettingsSection) => {
    setMenu(null)
    setSettingsSection(section)
    setPage('settings')
  }

  const languageList = (
    <div className="chrome-popup">
      {LANGS.map(({ code, label }) => (
        <button key={code} aria-pressed={lang === code} onClick={() => {
          setLang(code as typeof lang)
          setMenu(null)
        }}>{label}</button>
      ))}
    </div>
  )

  return { menu, setMenu, actionsRef, toggle, openSettings, languageList }
}

function WindowActions() {
  const [name] = useState(getStoredDisplayName)
  const { t, i18n } = useTranslation()
  const { theme, setTheme } = useAppStore()
  const { menu, setMenu, actionsRef, toggle, openSettings, languageList } = useChromeMenu()
  const isLight = theme === 'light' || (theme === 'system' && window.matchMedia('(prefers-color-scheme: light)').matches)
  const notifications = useNotificationStore((s) => s.items)
  const markAllRead = useNotificationStore((s) => s.markAllRead)
  const clearNotifications = useNotificationStore((s) => s.clear)
  const unreadCount = notifications.filter((item) => !item.read).length

  return (
    <div data-no-window-drag ref={actionsRef} className="chrome-actions">
      <div>
        <button className="chrome-icon" title={t('windowChrome.switchLang')} aria-expanded={menu === 'language'} onClick={() => toggle('language')}>
          <span className="material-symbols-outlined">translate</span>
        </button>
        {menu === 'language' && languageList}
      </div>
      <div>
        <button className="chrome-icon" title={t('windowChrome.notifications')} aria-expanded={menu === 'notifications'}
          onClick={() => { toggle('notifications'); markAllRead() }}>
          <span className="material-symbols-outlined">notifications</span>
          {unreadCount > 0 && (
            <span style={{
              position: 'absolute', top: 2, right: 2, minWidth: 13, height: 13,
              padding: '0 3px', borderRadius: 99, background: 'var(--color-primary)',
              color: 'var(--color-on-primary)', fontSize: 8, fontWeight: 900, lineHeight: '13px',
              boxShadow: '0 0 0 2px var(--color-surface)',
            }}>
              {unreadCount > 9 ? '9+' : unreadCount}
            </span>
          )}
        </button>
        {menu === 'notifications' && (
          <div style={{
            position: 'absolute', top: 'calc(100% + 8px)', right: 0, zIndex: 200,
            background: 'var(--color-surface)', border: '1px solid var(--color-border)',
            borderRadius: 10, padding: 12, width: 320,
            boxShadow: '0 18px 42px color-mix(in srgb, var(--color-text) 18%, transparent)',
          }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 10 }}>
              <div style={{ fontFamily: 'var(--font-headline)', fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.1em', color: 'var(--color-text-dim)' }}>{t('windowChrome.notifCenter')}</div>
              {notifications.length > 0 && (
                <button
                  type="button"
                  onClick={clearNotifications}
                  style={{ border: 0, background: 'transparent', color: 'var(--color-text-dim)', cursor: 'pointer', fontSize: 11, fontWeight: 700 }}
                >
                  {t('windowChrome.clearNotifications')}
                </button>
              )}
            </div>
            {notifications.length === 0 ? (
              <div style={{ textAlign: 'center', padding: '16px 0' }}>
                <span className="material-symbols-outlined" style={{ fontSize: 32, color: 'var(--color-text-dim)', display: 'block', marginBottom: 8 }}>notifications_none</span>
                <div style={{ fontSize: 12, color: 'var(--color-text-dim)' }}>{t('windowChrome.noNotif')}</div>
              </div>
            ) : (
              <div style={{ display: 'grid', gap: 8, maxHeight: 360, overflowY: 'auto' }}>
                {notifications.slice(0, 8).map((item) => (
                  <div
                    key={item.id}
                    style={{
                      display: 'grid', gap: 5, padding: '10px 11px', borderRadius: 8,
                      background: item.read ? 'rgba(255,255,255,0.025)' : 'color-mix(in srgb, var(--color-primary) 9%, transparent)',
                      boxShadow: 'inset 0 0 0 1px rgba(137,154,157,0.08)',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      {!item.read && <i style={{ width: 6, height: 6, borderRadius: 99, background: 'var(--color-primary)', flexShrink: 0 }} />}
                      <strong style={{ color: 'var(--color-text)', fontFamily: 'var(--font-headline)', fontSize: 12, fontWeight: 820, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.title}</strong>
                    </div>
                    <p style={{ margin: 0, color: 'var(--color-text-dim)', fontSize: 11, lineHeight: 1.45 }}>{item.body}</p>
                    <span style={{ color: 'var(--color-text-dim)', fontSize: 10, fontWeight: 700 }}>
                      {new Date(item.createdAt).toLocaleString(i18n.language, { hour12: false })}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
      <button className="chrome-icon" title={t(isLight ? 'settings.dark' : 'settings.light')} onClick={() => {
        setMenu(null)
        setTheme(isLight ? 'dark' : 'light')
      }}>
        <span className="material-symbols-outlined">{isLight ? 'dark_mode' : 'light_mode'}</span>
      </button>
      <button className="chrome-icon" title={t('windowChrome.help')} onClick={() => openSettings('about')}>
        <span className="material-symbols-outlined">help</span>
      </button>
      <button className="chrome-icon" title={t('windowChrome.settings')} aria-label={t('windowChrome.settings')} onClick={() => openSettings('general')}>
        <span className="material-symbols-outlined" aria-hidden="true">settings</span>
      </button>
      <div>
        <button className="chrome-user-button" aria-expanded={menu === 'profile'} onClick={() => toggle('profile')}>
          <span className="chrome-avatar material-symbols-outlined" aria-hidden="true">person</span>
          <span className="chrome-name">{name || t('workbench.heroFallbackName')}</span>
          <span className="material-symbols-outlined">expand_more</span>
        </button>
        {menu === 'profile' && <div className="chrome-popup">
          <button onClick={() => openSettings('account')}><span className="material-symbols-outlined">person</span>{t('settings.account')}</button>
        </div>}
      </div>
    </div>
  )
}

export default function WindowChrome({ children }: { children?: React.ReactNode }) {
  const { t } = useTranslation()
  const closeToTray = useAppStore((s) => s.trayVisible && s.closeToTray)
  const actionHoverBg = 'color-mix(in srgb, var(--color-text) 7%, transparent)'
  const handleTitlebarMouseDown = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (!isTauri || event.button !== 0) return
    const target = event.target as HTMLElement
    const interactive = target.closest('button, input, textarea, select, a, [role="button"], [data-no-window-drag]')
    if (interactive) return
    if (event.detail === 2) {
      void maximizeWindow()
      return
    }
    void startDraggingWindow()
  }


  return (
    <div onMouseDown={handleTitlebarMouseDown}
      style={{ height: children ? 48 : TITLEBAR_HEIGHT, padding: '0 14px 0 24px',
        borderBottom: children ? '1px solid var(--color-border)' : undefined,
        position: children ? 'relative' : 'absolute', inset: '0 0 auto', zIndex: 40,
        display: 'flex', alignItems: 'center',
        justifyContent: 'space-between', flexShrink: 0, userSelect: 'none' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
        {platform === 'macos' && (
          <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
            <button
              onClick={closeWindow}
              style={{ width: 14, height: 14, borderRadius: '50%', background: '#ff5f57', border: '1px solid rgba(0,0,0,0.18)', cursor: 'pointer', padding: 0, flexShrink: 0 }}
              title={t('windowChrome.close')}
            />
            <button
              onClick={minimizeWindow}
              style={{ width: 14, height: 14, borderRadius: '50%', background: '#ffbd2e', border: '1px solid rgba(0,0,0,0.18)', cursor: 'pointer', padding: 0, flexShrink: 0 }}
              title={t('windowChrome.minimize')}
            />
            <button
              onClick={maximizeWindow}
              style={{ width: 14, height: 14, borderRadius: '50%', background: '#28c840', border: '1px solid rgba(0,0,0,0.18)', cursor: 'pointer', padding: 0, flexShrink: 0 }}
              title={t('windowChrome.maximize')}
            />
          </div>
        )}
        {children}
      </div>

      <div style={{ display: 'flex', alignItems: 'center' }}>
        <WindowActions />
        {/* Windows / Linux window controls */}
        {platform !== 'macos' && platform !== 'browser' && (
          <>
            <div style={{ width: 1, height: 18, background: 'var(--color-border)', margin: '0 3px' }} />
            {[
              { path: 'M2 8h12', action: minimizeWindow, label: t('windowChrome.minimize') },
              { path: 'M2.5 2.5h11v11h-11z', action: maximizeWindow, label: t('windowChrome.maximize') },
            ].map(({ path, action, label }) => (
              <button key={path} onClick={action} title={label} aria-label={label}
                style={{ width: 32, height: 32, borderRadius: 6, background: 'transparent', border: 'none', color: 'var(--color-text-dim)', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', transition: 'background 0.15s' }}
                onMouseEnter={e => (e.currentTarget.style.background = actionHoverBg)}
                onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
              >
                <svg width="15" height="15" viewBox="0 0 16 16" stroke="currentColor" fill="none" aria-hidden="true">
                  <path d={path} />
                </svg>
              </button>
            ))}
            <button onClick={closeWindow} title={platform === 'windows' && closeToTray ? t('settings.closeToTray') : t('windowChrome.close')}
              style={{ width: 32, height: 32, borderRadius: 6, background: 'transparent', border: 'none', color: 'var(--color-text-dim)', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', transition: 'background 0.15s' }}
              onMouseEnter={e => { e.currentTarget.style.background = '#e81123'; e.currentTarget.style.color = '#fff' }}
              onMouseLeave={e => { e.currentTarget.style.background = 'transparent'; e.currentTarget.style.color = 'var(--color-text-dim)' }}
            >
              <svg width="15" height="15" viewBox="0 0 16 16" stroke="currentColor" fill="none" aria-hidden="true">
                <path d="m2.5 2.5 11 11m0-11-11 11" />
              </svg>
            </button>
          </>
        )}
      </div>
    </div>
  )
}
