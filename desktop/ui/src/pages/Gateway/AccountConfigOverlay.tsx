import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import WindowChrome from '../../components/layout/WindowChrome'
import { openExternalUrl } from '../../lib/tauri'
import { ProviderIcon } from '../../components/icons/ProviderIcons'

type AuthStatus = 'idle' | 'opening' | 'opened' | 'connected' | 'error'

interface OfficialProvider {
  id: string
  launchId: string
  name: string
  descKey: string
  loginUrl: string
  docsUrl: string
  icon: string
  accent: string
}

interface AccountRecord {
  providerId: string
  providerName: string
  status: 'connected'
  connectedAt: string
  lastActionAt: string
}

const STORAGE_KEY = 'tokentier_official_accounts'

const PROVIDERS: OfficialProvider[] = [
  {
    id: 'openai',
    launchId: 'openai',
    name: 'OpenAI',
    descKey: 'accountAuth.providerOpenAIDesc',
    loginUrl: 'https://chatgpt.com/auth/login',
    docsUrl: 'https://help.openai.com/en/articles/7426629-why-cant-i-log-in-to-chatgpt',
    icon: 'auto_awesome',
    accent: '#4ade80',
  },
  {
    id: 'anthropic',
    launchId: 'anthropic',
    name: 'Anthropic',
    descKey: 'accountAuth.providerAnthropicDesc',
    loginUrl: 'https://claude.ai/login',
    docsUrl: 'https://support.claude.com/en/articles/13189465-log-in-to-your-claude-account',
    icon: 'blur_on',
    accent: '#d97757',
  },
  {
    id: 'google',
    launchId: 'google',
    name: 'Google Gemini',
    descKey: 'accountAuth.providerGoogleDesc',
    loginUrl: 'https://gemini.google.com/app',
    docsUrl: 'https://support.google.com/gemini/answer/14886647',
    icon: 'experiment',
    accent: '#60a5fa',
  },
]

const AUTH_PROVIDER_IDS = new Set(PROVIDERS.map((provider) => provider.id))

const formatTime = (iso: string | undefined, locale: string, emptyLabel: string) => {
  if (!iso) return emptyLabel
  return new Date(iso).toLocaleString(locale, { hour12: false })
}

const loadRecords = (): AccountRecord[] => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    const records: AccountRecord[] = raw ? JSON.parse(raw) : []
    return records.filter((record) => AUTH_PROVIDER_IDS.has(record.providerId))
  } catch {
    return []
  }
}

const saveRecords = (records: AccountRecord[]) => {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(records))
}

export default function AccountConfigOverlay({ onClose }: { onClose: () => void }) {
  const { t, i18n } = useTranslation()
  const [selectedId, setSelectedId] = useState('openai')
  const [search, setSearch] = useState('')
  const [records, setRecords] = useState<AccountRecord[]>(() => loadRecords())
  const [status, setStatus] = useState<AuthStatus>('idle')
  const [messageKey, setMessageKey] = useState('accountAuth.messageSelectProvider')
  const [messageText, setMessageText] = useState('')

  const provider = PROVIDERS.find((p) => p.id === selectedId) ?? PROVIDERS[0]
  const record = records.find((item) => item.providerId === provider.id)
  const connectedCount = records.length
  const filtered = PROVIDERS.filter(
    (item) => item.name.toLowerCase().includes(search.toLowerCase()) || t(item.descKey).toLowerCase().includes(search.toLowerCase())
  )
  const statusMessage = messageText || t(messageKey)

  useEffect(() => {
    saveRecords(records)
  }, [records])

  const resetStatus = (nextProvider: OfficialProvider) => {
    setSelectedId(nextProvider.id)
    const nextRecord = records.find((item) => item.providerId === nextProvider.id)
    setStatus(nextRecord ? 'connected' : 'idle')
    setMessageText('')
    setMessageKey(nextRecord ? 'accountAuth.messageConnected' : 'accountAuth.messageSelectProvider')
  }

  const persistRecord = (nextRecord: AccountRecord) => {
    const nextRecords = records.filter((item) => item.providerId !== nextRecord.providerId)
    nextRecords.unshift(nextRecord)
    setRecords(nextRecords)
    saveRecords(nextRecords)
  }

  const openOfficialLogin = async () => {
    setStatus('opening')
    setMessageText('')
    setMessageKey('accountAuth.messageOpening')
    try {
      await openExternalUrl(provider.loginUrl)
      setStatus('opened')
      setMessageKey('accountAuth.messageOpened')
    } catch (error) {
      setStatus('error')
      setMessageText(error instanceof Error ? error.message : t('accountAuth.messageOpenFailed'))
    }
  }

  const markConnected = () => {
    const now = new Date().toISOString()
    persistRecord({
      providerId: provider.id,
      providerName: provider.name,
      status: 'connected',
      connectedAt: record?.connectedAt ?? now,
      lastActionAt: now,
    })
    setStatus('connected')
    setMessageText('')
    setMessageKey('accountAuth.messageMarkedConnected')
  }

  const disconnect = () => {
    const nextRecords = records.filter((item) => item.providerId !== provider.id)
    setRecords(nextRecords)
    saveRecords(nextRecords)
    setStatus('idle')
    setMessageText('')
    setMessageKey('accountAuth.messageDisconnected')
  }

  return (
    <div
      style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.72)', backdropFilter: 'blur(10px)', zIndex: 100, display: 'flex', alignItems: 'stretch' }}
      onClick={(event) => event.target === event.currentTarget && onClose()}
    >
      <div style={{ display: 'flex', flexDirection: 'column', width: '100%', height: '100%', background: 'var(--color-surface)' }}>
        <WindowChrome>
          <button
            onClick={onClose}
            style={{
              display: 'flex', alignItems: 'center', gap: 6,
              background: 'none', border: 'none', cursor: 'pointer',
              color: 'var(--color-text-dim)', fontFamily: 'var(--font-headline)',
              fontSize: 12, fontWeight: 700, letterSpacing: '0.04em',
              padding: '6px 12px 6px 4px', borderRadius: 7, transition: 'color 0.15s', flexShrink: 0,
            }}
            onMouseEnter={(event) => (event.currentTarget.style.color = 'var(--color-text)')}
            onMouseLeave={(event) => (event.currentTarget.style.color = 'var(--color-text-dim)')}
          >
            <span className="material-symbols-outlined" style={{ fontSize: 18 }}>arrow_back</span>
            {t('common.back')}
          </button>
          <div style={{ width: 1, height: 18, background: 'var(--color-border)', margin: '0 12px' }} />
          <span style={{ fontFamily: 'var(--font-headline)', fontSize: 13, fontWeight: 700, color: 'var(--color-text)', letterSpacing: '0.04em' }}>{t('gateway.accountConfig')}</span>
          <span style={{ marginLeft: 10, padding: '2px 8px', borderRadius: 999, background: 'color-mix(in srgb, var(--color-primary) 10%, transparent)', color: 'var(--color-primary)', fontSize: 10, fontWeight: 800 }}>
            {t('accountAuth.officialAuth')}
          </span>
        </WindowChrome>

        <div style={{ display: 'flex', flex: 1, minHeight: 0 }}>
          <div style={{ width: 240, borderRight: '1px solid var(--color-border)', display: 'flex', flexDirection: 'column', flexShrink: 0 }}>
            <div style={{ padding: '14px 12px 10px', borderBottom: '1px solid var(--color-border)' }}>
              <div style={{ fontFamily: 'var(--font-headline)', fontSize: 11, fontWeight: 700, color: 'var(--color-text-dim)', marginBottom: 10, textTransform: 'uppercase', letterSpacing: '0.08em' }}>{t('accountAuth.officialProviders')}</div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, background: 'var(--color-bg)', border: '1px solid var(--color-border)', borderRadius: 8, padding: '7px 12px' }}>
                <span className="material-symbols-outlined" style={{ color: 'var(--color-text-dim)', fontSize: 16 }}>search</span>
                <input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder={t('gateway.searchProvider')}
                  style={{ background: 'none', border: 'none', outline: 'none', color: 'var(--color-text)', fontSize: 12, flex: 1 }}
                />
              </div>
            </div>
            <div style={{ flex: 1, overflowY: 'auto', padding: '8px 8px' }}>
              {filtered.map((item) => {
                const active = selectedId === item.id
                const connected = records.some((recordItem) => recordItem.providerId === item.id)
                return (
                  <button
                    key={item.id}
                    onClick={() => resetStatus(item)}
                    style={{
                      width: '100%', display: 'flex', alignItems: 'center', gap: 10,
                      padding: '10px 12px', borderRadius: 10, cursor: 'pointer', textAlign: 'left',
                      background: active ? 'color-mix(in srgb, var(--color-primary) 8%, transparent)' : 'transparent',
                      border: `1px solid ${active ? 'color-mix(in srgb, var(--color-primary) 25%, transparent)' : 'transparent'}`,
                      marginBottom: 3, transition: 'all 0.15s',
                    }}
                  >
                    <div style={{ width: 38, height: 38, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                      <ProviderIcon providerId={item.id} size={23} />
                    </div>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontFamily: 'var(--font-headline)', fontSize: 12, fontWeight: 700, color: active ? 'var(--color-text)' : 'var(--color-text-dim)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{item.name}</div>
                      <div style={{ fontSize: 10, color: 'var(--color-text-dim)', marginTop: 1, opacity: 0.62, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{t('accountAuth.officialAccountCenter')}</div>
                    </div>
                    {connected && (
                      <span className="material-symbols-outlined" style={{ color: 'var(--color-primary)', fontSize: 16 }}>verified</span>
                    )}
                  </button>
                )
              })}
            </div>
          </div>

          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '22px 26px', borderBottom: '1px solid var(--color-border)', flexShrink: 0, gap: 18 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 15, minWidth: 0 }}>
                <div style={{
                  width: 58, height: 58,
                  display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
                }}>
                  <ProviderIcon providerId={provider.id} size={34} />
                </div>
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <span style={{ fontFamily: 'var(--font-headline)', fontSize: 20, fontWeight: 800, color: 'var(--color-text)' }}>{provider.name}</span>
                    <span style={{ padding: '3px 9px', borderRadius: 999, background: record ? 'color-mix(in srgb, var(--color-primary) 12%, transparent)' : 'var(--color-surface-top)', color: record ? 'var(--color-primary)' : 'var(--color-text-dim)', fontFamily: 'var(--font-headline)', fontSize: 10, fontWeight: 800 }}>
                      {record ? t('accountAuth.authorized') : t('accountAuth.notAuthorized')}
                    </span>
                  </div>
                  <p style={{ fontSize: 12, color: 'var(--color-text-dim)', marginTop: 4, lineHeight: 1.5 }}>
                    {t(provider.descKey)} {t('accountAuth.providerIntroSuffix')}
                  </p>
                </div>
              </div>
              <button
                onClick={openOfficialLogin}
                disabled={status === 'opening'}
                style={{
                  padding: '11px 18px', borderRadius: 10,
                  background: 'var(--color-primary)', border: 'none',
                  color: 'var(--color-on-primary)', fontFamily: 'var(--font-headline)',
                  fontSize: 12, fontWeight: 800, cursor: status === 'opening' ? 'wait' : 'pointer',
                  display: 'flex', alignItems: 'center', gap: 7, flexShrink: 0,
                }}
              >
                <span className="material-symbols-outlined" style={{ fontSize: 17, animation: status === 'opening' ? 'spin 1s linear infinite' : undefined }}>
                  {status === 'opening' ? 'refresh' : 'open_in_browser'}
                </span>
                {status === 'opening' ? t('accountAuth.opening') : t('accountAuth.openOfficialAuth')}
              </button>
            </div>

            <div style={{ flex: 1, overflowY: 'auto', padding: '26px 30px' }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.25fr) minmax(280px, 0.75fr)', gap: 18, alignItems: 'start' }}>
                <section style={{ background: 'var(--color-surface-high)', border: '1px solid var(--color-border)', borderRadius: 16, padding: 22, position: 'relative', overflow: 'hidden' }}>
                  <div style={{ position: 'absolute', inset: '-80px -110px auto auto', width: 220, height: 220, borderRadius: '50%', background: `radial-gradient(circle, color-mix(in srgb, ${provider.accent} 18%, transparent), transparent 68%)`, pointerEvents: 'none' }} />
                  <div style={{ position: 'relative' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 9, marginBottom: 14 }}>
                      <span className="material-symbols-outlined" style={{ color: provider.accent, fontSize: 19 }}>verified_user</span>
                      <span style={{ fontFamily: 'var(--font-headline)', fontSize: 14, fontWeight: 800, color: 'var(--color-text)' }}>{t('accountAuth.flowTitle')}</span>
                    </div>
                    <div style={{ display: 'grid', gap: 12 }}>
                      {[
                        ['1', t('accountAuth.flowStep1Title'), t('accountAuth.flowStep1Desc', { provider: provider.name })],
                        ['2', t('accountAuth.flowStep2Title'), t('accountAuth.flowStep2Desc')],
                        ['3', t('accountAuth.flowStep3Title'), t('accountAuth.flowStep3Desc')],
                      ].map(([step, title, desc]) => (
                        <div key={step} style={{ display: 'flex', gap: 12, padding: 14, borderRadius: 12, background: 'var(--color-bg)', border: '1px solid var(--color-border)' }}>
                          <div style={{ width: 24, height: 24, borderRadius: '50%', background: 'color-mix(in srgb, var(--color-primary) 13%, transparent)', color: 'var(--color-primary)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 11, fontWeight: 900, flexShrink: 0 }}>{step}</div>
                          <div>
                            <div style={{ fontFamily: 'var(--font-headline)', fontSize: 12, fontWeight: 800, color: 'var(--color-text)', marginBottom: 3 }}>{title}</div>
                            <div style={{ fontSize: 11, color: 'var(--color-text-dim)', lineHeight: 1.6 }}>{desc}</div>
                          </div>
                        </div>
                      ))}
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 18, padding: '13px 15px', borderRadius: 12, background: status === 'error' ? 'rgba(248,113,113,0.07)' : 'color-mix(in srgb, var(--color-primary) 8%, transparent)', border: `1px solid ${status === 'error' ? 'rgba(248,113,113,0.25)' : 'color-mix(in srgb, var(--color-primary) 20%, transparent)'}` }}>
                      <span className="material-symbols-outlined" style={{ fontSize: 19, color: status === 'error' ? '#f87171' : 'var(--color-primary)' }}>
                        {status === 'error' ? 'error' : status === 'connected' || record ? 'check_circle' : 'info'}
                      </span>
                      <div style={{ fontSize: 12, color: status === 'error' ? '#fca5a5' : 'var(--color-text)', lineHeight: 1.5 }}>{statusMessage}</div>
                    </div>

                    <div style={{ display: 'flex', gap: 10, marginTop: 18, flexWrap: 'wrap' }}>
                      <button
                        onClick={openOfficialLogin}
                        disabled={status === 'opening'}
                        style={{ padding: '10px 16px', borderRadius: 10, border: 'none', background: 'var(--color-primary)', color: 'var(--color-on-primary)', fontSize: 12, fontWeight: 800, cursor: status === 'opening' ? 'wait' : 'pointer', display: 'flex', alignItems: 'center', gap: 7 }}
                      >
                        <span className="material-symbols-outlined" style={{ fontSize: 16 }}>{status === 'opening' ? 'refresh' : 'login'}</span>
                        {record ? t('accountAuth.reopenOfficialPage') : t('accountAuth.startOfficialAuth')}
                      </button>
                      <button
                        onClick={markConnected}
                        disabled={status === 'opening'}
                        style={{ padding: '10px 16px', borderRadius: 10, border: '1px solid var(--color-border)', background: record ? 'color-mix(in srgb, var(--color-primary) 10%, transparent)' : 'var(--color-surface-top)', color: record ? 'var(--color-primary)' : 'var(--color-text)', fontSize: 12, fontWeight: 800, cursor: status === 'opening' ? 'wait' : 'pointer', display: 'flex', alignItems: 'center', gap: 7 }}
                      >
                        <span className="material-symbols-outlined" style={{ fontSize: 16 }}>{record ? 'verified' : 'check_circle'}</span>
                        {record ? t('accountAuth.updateAuthRecord') : t('accountAuth.markAuthDone')}
                      </button>
                      <button
                        onClick={() => void openExternalUrl(provider.docsUrl)}
                        style={{ padding: '10px 14px', borderRadius: 10, border: '1px solid var(--color-border)', background: 'transparent', color: 'var(--color-text-dim)', fontSize: 12, fontWeight: 700, cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6 }}
                      >
                        <span className="material-symbols-outlined" style={{ fontSize: 16 }}>article</span>
                        {t('accountAuth.officialDocs')}
                      </button>
                    </div>
                  </div>
                </section>

                <aside style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                  <div style={{ background: 'var(--color-surface-high)', border: '1px solid var(--color-border)', borderRadius: 16, padding: 18 }}>
                    <div style={{ fontFamily: 'var(--font-headline)', fontSize: 13, fontWeight: 800, color: 'var(--color-text)', marginBottom: 12 }}>{t('accountAuth.authStatus')}</div>
                    <div style={{ display: 'grid', gap: 10 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, fontSize: 12 }}>
                        <span style={{ color: 'var(--color-text-dim)' }}>{t('accountAuth.currentProvider')}</span>
                        <span style={{ color: 'var(--color-text)', fontWeight: 700 }}>{provider.name}</span>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, fontSize: 12 }}>
                        <span style={{ color: 'var(--color-text-dim)' }}>{t('accountAuth.connectionStatus')}</span>
                        <span style={{ color: record ? 'var(--color-primary)' : 'var(--color-text-dim)', fontWeight: 800 }}>{record ? t('accountAuth.authorized') : t('accountAuth.notAuthorized')}</span>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, fontSize: 12 }}>
                        <span style={{ color: 'var(--color-text-dim)' }}>{t('accountAuth.authTime')}</span>
                        <span style={{ color: 'var(--color-text)', textAlign: 'right' }}>{formatTime(record?.connectedAt, i18n.language, t('accountAuth.notAuthorizedYet'))}</span>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 16, fontSize: 12 }}>
                        <span style={{ color: 'var(--color-text-dim)' }}>{t('accountAuth.connectedAccounts')}</span>
                        <span style={{ color: 'var(--color-text)', fontWeight: 700 }}>{connectedCount}</span>
                      </div>
                    </div>
                    {record && (
                      <button
                        onClick={disconnect}
                        style={{ width: '100%', marginTop: 16, padding: '9px 12px', borderRadius: 10, border: '1px solid rgba(248,113,113,0.25)', background: 'rgba(248,113,113,0.06)', color: '#fca5a5', fontSize: 12, fontWeight: 800, cursor: 'pointer' }}
                      >
                        {t('accountAuth.removeLocalRecord')}
                      </button>
                    )}
                  </div>

                  <div style={{ background: 'var(--color-bg)', border: '1px solid var(--color-border)', borderRadius: 16, padding: 18 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                      <span className="material-symbols-outlined" style={{ color: 'var(--color-primary)', fontSize: 18 }}>lock</span>
                      <span style={{ fontFamily: 'var(--font-headline)', fontSize: 13, fontWeight: 800, color: 'var(--color-text)' }}>{t('accountAuth.securityTitle')}</span>
                    </div>
                    <p style={{ margin: 0, fontSize: 11, lineHeight: 1.7, color: 'var(--color-text-dim)' }}>
                      {t('accountAuth.securityDesc')}
                    </p>
                  </div>
                </aside>
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 12, padding: '16px 24px', borderTop: '1px solid var(--color-border)' }}>
              <button onClick={onClose} style={{ padding: '10px 24px', borderRadius: 8, background: 'none', border: '1px solid var(--color-border)', color: 'var(--color-text-dim)', fontFamily: 'var(--font-headline)', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}>{t('common.close')}</button>
              <button onClick={onClose} style={{ padding: '10px 24px', borderRadius: 8, background: 'var(--color-primary)', border: 'none', color: 'var(--color-on-primary)', fontFamily: 'var(--font-headline)', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}>{t('common.confirm')}</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
