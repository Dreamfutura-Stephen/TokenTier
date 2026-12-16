import { useState, useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useGatewayStore, type Channel } from '../../stores/gatewayStore'
import { invoke, isTauri } from '../../lib/tauri'
import {
  PROVIDERS, azureEndpoint, channelName, initialChannel, initialModels, matchesCustomChannel,
  matchesProvider, presetForChannel, type ProviderPreset,
} from '../../lib/providerCatalog'
import ProviderModels from './ProviderModels'
import BillingEditor from '../../components/BillingEditor'
import { useBillingStore } from '../../stores/billingStore'
import type { Account } from '../../lib/billingTypes'
import WindowChrome from '../../components/layout/WindowChrome'
import { ProviderIcon } from '../../components/icons/ProviderIcons'
import AddProviderModal from './AddProviderModal'

function planFor(account: Account) {
  return account.mode === 'subscription' ? 'codingplan' : account.mode
}

interface Props {
  editing?: Channel
  onClose: () => void
}

const PROVIDER_LINKS: Record<string, { recharge: string; balance: string }> = {
  openai:    { recharge: 'https://platform.openai.com/settings/organization/billing', balance: 'https://platform.openai.com/usage' },
  anthropic: { recharge: 'https://console.anthropic.com/settings/billing',      balance: 'https://console.anthropic.com/settings/usage' },
  google:    { recharge: 'https://aistudio.google.com/app/billing',              balance: 'https://console.cloud.google.com/billing' },
  azure:     { recharge: 'https://portal.azure.com/#view/Microsoft_Azure_Billing/SubscriptionsBlade', balance: 'https://portal.azure.com/#view/Microsoft_Azure_Billing/UsageAndCreditsBlade' },
  'minimax-cn': { recharge: 'https://platform.minimaxi.com/user-center/basic-information/interface-key', balance: 'https://platform.minimaxi.com/user-center/basic-information/interface-key' },
  glm:       { recharge: 'https://open.bigmodel.cn/finance/purchasepackage',     balance: 'https://open.bigmodel.cn/finance/overview' },
  deepseek:  { recharge: 'https://platform.deepseek.com/top_up',                balance: 'https://platform.deepseek.com/usage' },
  moonshot:  { recharge: 'https://platform.moonshot.cn/console/recharge',       balance: 'https://platform.moonshot.cn/console/info' },
}

async function openUrl(url: string) {
  try {
    const { open } = await import('@tauri-apps/api/shell')
    await open(url)
  } catch {
    window.open(url, '_blank')
  }
}

export default function ChannelConfigOverlay({ editing, onClose }: Props) {
  const { t } = useTranslation()

  const { channels, customProviders, loadCustomProviders, addCustomProvider } = useGatewayStore()
  const editingId = editing && (presetForChannel(editing)?.id ?? 'edited-channel')
  const [selectedId, setSelectedId] = useState(editingId ?? 'openai')
  const [showAddProvider, setShowAddProvider] = useState(false)
  const [search, setSearch] = useState('')

  useEffect(() => { loadCustomProviders() }, [loadCustomProviders])

  const providers: ProviderPreset[] = [...PROVIDERS]
  for (const cp of customProviders) {
    if (cp.type === 'Local' || PROVIDERS.some(p => p.id === cp.id)) continue
    const custom = { ...cp, isCustom: true, models: cp.models.map(m => m.name) }
    if (editing && editingId === 'edited-channel' && matchesCustomChannel(custom, editing)) {
      custom.id = editingId
    }
    providers.push(custom)
  }
  if (editing && editingId === 'edited-channel' && !providers.some(p => p.id === editingId)) {
    providers.push({
      id: editingId, name: editing.name, type: editing.vendorType, baseUrl: editing.baseUrl ?? '',
      desc: editing.vendorType, models: editing.models, isCustom: true,
    })
  }

  const providerDesc = (p: ProviderPreset) => p.isCustom ? p.desc
    : t('providerCatalog.' + p.id + 'Desc', { defaultValue: p.desc })
  const savedFor = (p: ProviderPreset) => {
    if (editingId === p.id) return editing
    return channels.find(ch => p.isCustom
      ? matchesCustomChannel(p, ch)
      : presetForChannel(ch)?.id === p.id)
  }
  const filtered = providers.filter(p => matchesProvider(p, search, providerDesc(p)))
  const provider = providers.find(p => p.id === selectedId) ?? providers[0]

  return (
    <div
      style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.7)', backdropFilter: 'blur(8px)', zIndex: 100, display: 'flex', alignItems: 'stretch' }}
      onClick={(e) => e.target === e.currentTarget && onClose()}
    >
      <div style={{ display: 'flex', flexDirection: 'column', width: '100%', height: '100%', background: 'var(--color-surface)' }}>

        {/* App header */}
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
            onMouseEnter={e => (e.currentTarget.style.color = 'var(--color-text)')}
            onMouseLeave={e => (e.currentTarget.style.color = 'var(--color-text-dim)')}
          >
            <span className="material-symbols-outlined" style={{ fontSize: 18 }}>arrow_back</span>
            {t('common.back')}
          </button>
          <div style={{ width: 1, height: 18, background: 'var(--color-border)', margin: '0 12px' }} />
          <span style={{ fontFamily: 'var(--font-headline)', fontSize: 13, fontWeight: 700, color: 'var(--color-text)', letterSpacing: '0.04em' }}>{t('gateway.title')}</span>
        </WindowChrome>

        {/* Body: left + right */}
        <div style={{ display: 'flex', flex: 1, minHeight: 0 }}>

        {/* Left: Provider list */}
        <div style={{ width: 216, borderRight: '1px solid var(--color-border)', display: 'flex', flexDirection: 'column', flexShrink: 0 }}>
          <div style={{ padding: '14px 12px 10px', borderBottom: '1px solid var(--color-border)' }}>
            <div style={{ fontFamily: 'var(--font-headline)', fontSize: 11, fontWeight: 700, color: 'var(--color-text-dim)', marginBottom: 10, textTransform: 'uppercase', letterSpacing: '0.08em' }}>{t('gateway.selectProvider')}</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, background: 'var(--color-bg)', border: '1px solid var(--color-border)', borderRadius: 8, padding: '7px 12px' }}>
              <span className="material-symbols-outlined" style={{ color: 'var(--color-text-dim)', fontSize: 16 }}>search</span>
              <input
                aria-label={t('modelCatalog.search')}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t('modelCatalog.search')}
                style={{ background: 'none', border: 'none', outline: 'none', color: 'var(--color-text)', fontSize: 12, flex: 1, minWidth: 0 }}
              />
            </div>
          </div>
          <div style={{ flex: 1, overflowY: 'auto', padding: '8px 8px' }}>
            {!filtered.length && <div className="model-empty">{t('modelCatalog.empty')}</div>}
            {filtered.map((p) => {
              const active = selectedId === p.id
              const connected = !!savedFor(p)?.baseUrl
              return (
                <button
                  key={p.id}
                  onClick={() => setSelectedId(p.id)}
                  style={{
                    width: '100%', display: 'flex', alignItems: 'center', gap: 10,
                    padding: '8px 10px', borderRadius: 8, cursor: 'pointer', textAlign: 'left',
                    background: active ? 'color-mix(in srgb, var(--color-primary) 8%, transparent)' : 'transparent',
                    border: `1px solid ${active ? 'color-mix(in srgb, var(--color-primary) 25%, transparent)' : 'transparent'}`,
                    marginBottom: 2, transition: 'all 0.15s',
                  }}
                >
                  <div style={{ width: 30, height: 30, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                    <ProviderIcon providerId={p.id} size={24} />
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontFamily: 'var(--font-headline)', fontSize: 12, fontWeight: 700, color: active ? 'var(--color-text)' : 'var(--color-text-dim)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{p.name}</div>
                    <div style={{ fontSize: 10, color: connected ? 'var(--color-primary)' : 'var(--color-text-dim)', marginTop: 1, lineHeight: 1.3 }}>
                      {providerDesc(p)}
                    </div>
                  </div>
                  {connected && <span className="material-symbols-outlined" style={{ color: 'var(--color-primary)', fontSize: 14, flexShrink: 0, fontVariationSettings: "'FILL' 1" }}>check_circle</span>}
                </button>
              )
            })}

          </div>
          <div style={{ padding: 8, borderTop: '1px solid var(--color-border)' }}>
            <button
              onClick={() => setShowAddProvider(true)}
              style={{
                width: '100%', display: 'flex', alignItems: 'center', gap: 10,
                padding: '8px 10px', borderRadius: 8, cursor: 'pointer', textAlign: 'left',
                background: 'color-mix(in srgb, var(--color-primary) 5%, transparent)',
                border: `1px dashed color-mix(in srgb, var(--color-primary) 40%, transparent)`,
                transition: 'all 0.15s',
              }}
            >
              <div style={{ width: 30, height: 30, borderRadius: 10, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                <span className="material-symbols-outlined" style={{ color: 'var(--color-primary)', fontSize: 24 }}>add_circle</span>
              </div>
              <div style={{ flex: 1 }}>
                <div style={{ fontFamily: 'var(--font-headline)', fontSize: 12, fontWeight: 700, color: 'var(--color-primary)' }}>{t('gateway.addProvider')}</div>
              </div>
            </button>
          </div>
        </div>

          <ProviderForm key={provider.id} provider={provider} description={providerDesc(provider)}
            editing={savedFor(provider)} onClose={onClose} />
        </div>
      </div>
      {/* 新增供应商弹窗 */}
      {showAddProvider && (
        <AddProviderModal
          onClose={() => setShowAddProvider(false)}
          onAdd={(provider) => {
            addCustomProvider(provider)
            setSearch('')
            setSelectedId(provider.id)
            setShowAddProvider(false)
          }}
        />
      )}
    </div>
  )
}

// Remounting on channel changes also discards pending lookups and unsaved credentials.
function ProviderForm({ provider, description, editing: existing, onClose }: Props & {
  provider: ProviderPreset
  description: string
}) {
  const { t } = useTranslation()
  const { channels, addOrUpdateChannel } = useGatewayStore()
  const { config, ready, error } = useBillingStore()
  const local = provider.type === 'Local'
  const links = !provider.isCustom && PROVIDER_LINKS[provider.id]
  const [models, setModels] = useState(() => initialModels(provider, existing))
  const [planType, setPlanType] = useState<Channel['planType']>(local ? 'local' : existing?.planType)
  const [requestJitterMs, setRequestJitterMs] = useState(existing?.executionPolicy?.requestJitterMs ?? 0)
  const [stripClientMetadata, setStripClientMetadata] = useState(existing?.executionPolicy?.stripClientMetadata ?? true)
  const [resource, setResource] = useState('')
  const endpoint = existing?.baseUrl || provider.baseUrl
  const needsResource = provider.id === 'azure' && endpoint.includes('{resource-name}')
  const baseUrl = needsResource ? azureEndpoint(resource.trim()) : endpoint
  const [apiKey, setApiKey] = useState('')
  const [showKey, setShowKey] = useState(false)
  const [remote, setRemote] = useState<string[]>()
  const [lookup, setLookup] = useState('')
  const request = useRef(0)

  const discover = async () => {
    const id = ++request.current
    setLookup('loading')
    try {
      const ids = await invoke<string[]>('fetch_provider_models', { providerId: provider.id, apiKey: apiKey.trim() })
      if (id !== request.current) return
      setRemote(ids)
      setLookup(ids.length ? 'found' : 'empty')
    } catch (err) {
      if (id !== request.current) return
      setLookup(err === 'unauthorized' || err === 'missing_key' ? 'unauthorized' : err === 'rate_limit' ? 'limit' : 'failed')
    }
  }

  const [showBilling, setShowBilling] = useState(false)
  const [billingAccountId, setBillingAccountId] = useState(existing?.billingAccountId)
  const [saveError, setSaveError] = useState(false)
  const [saving, setSaving] = useState(false)
  const billingAccount = config.accounts.find(account => account.id === billingAccountId)
  const bind = (account?: Account) => {
    setBillingAccountId(account?.id)
    if (account) setPlanType(planFor(account))
  }
  const effectiveKey = apiKey.trim() || existing?.apiKey || ''

  const handleSave = async () => {
    if (!models.length || !baseUrl || saving) return
    const ch: Channel = {
      ...initialChannel(existing),
      planType,
      billingAccountId,
      id:          existing?.id ?? channels.reduce((maxId, channel) => Math.max(maxId, channel.id), 0) + 1,
      name:        existing?.name ?? channelName(provider, channels),
      providerId:  provider.id === 'edited-channel' ? existing?.providerId : provider.id,
      vendorType:  provider.type,
      weight:      existing?.weight ?? 10,
      qps:         existing?.qps ?? 120,
      status:      'ACTIVE',
      models,
      apiKey:      effectiveKey,
      baseUrl,
      isCustom:    provider.isCustom,
      executionPolicy: {
        requestJitterMs,
        stripClientMetadata,
      },
      createdAt:   existing?.createdAt ?? new Date().toISOString(),
      updatedAt:   new Date().toISOString(),
    }
    setSaving(true)
    try {
      await addOrUpdateChannel(ch)
      onClose()
    } catch {
      setSaveError(true)
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
        {/* Right: Config */}
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', minWidth: 0 }}>
          {/* Provider identity and billing links */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 20px', borderBottom: '1px solid var(--color-border)', flexShrink: 0, gap: 16 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
              <div style={{ width: 46, height: 46, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                <ProviderIcon providerId={provider.id} size={28} />
              </div>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontFamily: 'var(--font-headline)', fontSize: 16, fontWeight: 700, color: 'var(--color-text)' }}>{provider.name} {t('gateway.coreConfig')}</div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginTop: 2 }}>
                  {!provider.isCustom && <span className="material-symbols-outlined" style={{ color: 'var(--color-primary)', fontSize: 13, fontVariationSettings: "'FILL' 1" }}>verified</span>}
                  <span style={{ fontSize: 11, color: 'var(--color-text-dim)' }}>{description}</span>
                </div>
              </div>
            </div>
            {links && <div className="model-actions">
              <button onClick={() => openUrl(links.recharge)}>{t('gateway.recharge')}</button>
              <button onClick={() => openUrl(links.balance)}>{t('gateway.viewBalance')}</button>
            </div>}
          </div>

          {/* Scrollable body */}
          <div style={{ flex: 1, overflowY: 'auto', padding: '16px 22px', display: 'flex', flexDirection: 'column', gap: 14 }}>

            {/* API endpoint */}
            <Section icon="dns" title={t('gateway.apiAddress')}>
              {needsResource && <input className="model-input" aria-label={t('modelCatalog.resource')}
                placeholder={t('modelCatalog.resource')} value={resource} onChange={event => setResource(event.target.value)} />}
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, background: 'var(--color-surface-high)', border: '1px solid var(--color-border)', borderRadius: 8, padding: '8px 12px' }}>
                <span className="material-symbols-outlined" style={{ color: 'var(--color-text-dim)', fontSize: 16 }}>link</span>
                <input readOnly value={baseUrl || provider.baseUrl} aria-label={t('gateway.apiAddress')} style={{ flex: 1, background: 'none', border: 'none', outline: 'none', color: 'var(--color-text)', fontSize: 12, fontFamily: 'monospace' }} />
              </div>
            </Section>

            {/* API Key */}
            <div style={{ background: 'var(--color-surface-high)', borderRadius: 10, padding: 18, border: '1px solid var(--color-border)' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <span className="material-symbols-outlined" style={{ color: 'var(--color-primary)', fontSize: 16 }}>key</span>
                  <span style={{ fontFamily: 'var(--font-headline)', fontSize: 12, fontWeight: 700, color: 'var(--color-text)', textTransform: 'uppercase', letterSpacing: '0.08em' }}>{t('gateway.apiKey')}</span>
                </div>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <div style={{ flex: 1, display: 'flex', alignItems: 'center', background: 'var(--color-surface)', border: '1px solid var(--color-border)', borderRadius: 8, overflow: 'hidden', minHeight: 48, height: 48, boxSizing: 'border-box', position: 'relative' }}>
                  <input
                    type={showKey ? 'text' : 'password'}
                    aria-label={t('gateway.apiKey')}
                    autoComplete="off"
                    value={apiKey}
                    onChange={(e) => {
                      request.current++
                      setRemote(undefined)
                      setLookup('')
                      setApiKey(e.target.value)
                    }}
                    placeholder={existing?.apiKey ? '••••••••' : t('gateway.apiKey')}
                    style={{
                      flex: 1, display: 'block', background: 'var(--color-bg)', border: '1px solid var(--color-border)',
                      borderRadius: 6, outline: 'none', color: 'var(--color-text)', fontSize: 14,
                      padding: '12px 14px', fontFamily: 'monospace', minWidth: 0, height: 44,
                      lineHeight: '20px', WebkitTextFillColor: 'var(--color-text)',
                      WebkitAppearance: 'none', appearance: 'none',
                      boxShadow: 'inset 0 1px 2px color-mix(in srgb, var(--color-text) 7%, transparent)',
                    }}
                    className="api-key-input"
                  />
                  <button onClick={() => setShowKey((v) => !v)} style={{ padding: '0 12px', background: 'none', border: 'none', color: 'var(--color-text-dim)', cursor: 'pointer', height: '100%', display: 'flex', alignItems: 'center' }}>
                    <span className="material-symbols-outlined" style={{ fontSize: 16 }}>{showKey ? 'visibility_off' : 'visibility'}</span>
                  </button>
                </div>
                {isTauri && provider.discover && !provider.isCustom && baseUrl.replace(/\/+$/, '') === provider.baseUrl &&
                  <div className="model-actions">
                    <button disabled={!apiKey.trim() || lookup === 'loading'} onClick={discover}>
                      <span className="material-symbols-outlined">sync</span>
                      {t(lookup === 'loading' ? 'modelCatalog.loading' : 'modelCatalog.fetch')}
                    </button>
                  </div>}
              </div>
              {lookup && lookup !== 'loading' && <div className="model-note" role="status">
                {t('modelCatalog.' + lookup, { count: remote?.length ?? 0 })}
              </div>}
            </div>

            <Section icon="inventory_2" title={t('gateway.modelList')}
              action={<span className="model-count">{t('modelCatalog.enabled', { count: models.length })}</span>}>
              <ProviderModels provider={provider} saved={existing?.models} selected={models} remote={remote} onChange={setModels} />
            </Section>

            {/* Plan type */}
            <Section icon="workspace_premium" title={t('gateway.planType')}>
              {!local && <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 10 }}>
                {([
                  { key: 'api',        name: t('gateway.apiPlan'),   icon: 'api',               desc: t('gateway.apiPlanDesc') },
                  { key: 'codingplan', name: t('gateway.codingPlan'), icon: 'workspace_premium', desc: t('gateway.codingPlanDesc') },
                  { key: 'trial',      name: t('gateway.trialPlan'),  icon: 'experiment',        desc: t('gateway.trialPlanDesc') },
                ] as const).map((pt) => (
                  <div
                    key={pt.key}
                    onClick={() => {
                      if (planType !== pt.key) setBillingAccountId(undefined)
                      setPlanType(pt.key)
                    }}
                    style={{
                      padding: 14, borderRadius: 8, cursor: 'pointer',
                      background: planType === pt.key ? 'color-mix(in srgb, var(--color-primary) 8%, transparent)' : 'var(--color-bg)',
                      border: `1px solid ${planType === pt.key ? 'color-mix(in srgb, var(--color-primary) 30%, transparent)' : 'var(--color-border)'}`,
                      transition: 'all 0.15s',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
                      <span className="material-symbols-outlined" style={{ color: planType === pt.key ? 'var(--color-primary)' : 'var(--color-text-dim)', fontSize: 18, fontVariationSettings: "'FILL' 1" }}>{pt.icon}</span>
                      <span className="material-symbols-outlined" style={{ color: planType === pt.key ? 'var(--color-primary)' : 'var(--color-text-dim)', fontSize: 18, fontVariationSettings: "'FILL' 1" }}>{planType === pt.key ? 'radio_button_checked' : 'radio_button_unchecked'}</span>
                    </div>
                    <div style={{ fontFamily: 'var(--font-headline)', fontSize: 11, fontWeight: 700, color: planType === pt.key ? 'var(--color-text)' : 'var(--color-text-dim)' }}>{pt.name}</div>
                    <div style={{ fontSize: 10, color: 'var(--color-text-dim)', opacity: 0.6, marginTop: 3, lineHeight: 1.4 }}>{pt.desc}</div>
                  </div>
                ))}
              </div>}
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 14, fontSize: 12 }}>
                <label htmlFor="channel-billing">{t('channelBilling.label')}</label>
                <select
                  id="channel-billing"
                  disabled={!ready}
                  value={billingAccountId ?? ''}
                  onChange={e => bind(config.accounts.find(account => account.id === e.target.value))}
                  style={{ flex: 1, minWidth: 0, border: '1px solid var(--color-border)', background: 'var(--color-surface)', color: 'var(--color-text)', padding: 9, borderRadius: 7 }}
                >
                  <option value="">{t('channelBilling.none')}</option>
                  {billingAccountId && !billingAccount && <option disabled value={billingAccountId}>{t('channelBilling.missing')}</option>}
                  {config.accounts.filter(a => local === (a.mode === 'local')).map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
                <button type="button" className="gateway-tool-button" disabled={!ready} onClick={() => setShowBilling(true)}>
                  {t(billingAccount ? 'channelBilling.edit' : 'channelBilling.add')}
                </button>
              </div>
              {!ready && error && <small role="alert">{t('usage.read_error')}</small>}
            </Section>

            {/* Runtime policy */}
            <Section icon="policy" title={t('gateway.runtimePolicyTitle')}>
              <div style={{ display: 'grid', gap: 12 }}>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 14, alignItems: 'center', background: 'var(--color-bg)', borderRadius: 8, padding: 12, border: '1px solid var(--color-border)' }}>
                  <div>
                    <div style={{ fontFamily: 'var(--font-headline)', fontSize: 11, fontWeight: 700, color: 'var(--color-text)' }}>{t('gateway.requestJitter')}</div>
                    <div style={{ fontSize: 10, color: 'var(--color-text-dim)', marginTop: 2, lineHeight: 1.45 }}>{t('gateway.requestJitterDesc')}</div>
                  </div>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8, color: 'var(--color-text)', fontFamily: 'var(--font-headline)', fontSize: 11, fontWeight: 700 }}>
                    <input
                      type="number"
                      min={0}
                      max={3000}
                      step={50}
                      value={requestJitterMs}
                      onChange={(e) => setRequestJitterMs(Math.max(0, Math.min(3000, Number(e.target.value) || 0)))}
                      style={{ width: 78, padding: '7px 9px', borderRadius: 6, background: 'var(--color-surface-high)', border: '1px solid var(--color-border)', color: 'var(--color-text)', outline: 'none', fontSize: 12 }}
                    />
                    ms
                  </label>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, background: 'var(--color-bg)', borderRadius: 8, padding: 12, border: '1px solid var(--color-border)' }}>
                  <div>
                    <div style={{ fontFamily: 'var(--font-headline)', fontSize: 11, fontWeight: 700, color: 'var(--color-text)' }}>{t('gateway.stripClientMetadata')}</div>
                    <div style={{ fontSize: 10, color: 'var(--color-text-dim)', marginTop: 2, lineHeight: 1.45 }}>{t('gateway.stripClientMetadataDesc')}</div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setStripClientMetadata((v) => !v)}
                    style={{ width: 38, height: 22, borderRadius: 99, background: stripClientMetadata ? 'var(--color-primary)' : 'var(--color-surface-top)', border: 0, transition: 'background 0.2s', cursor: 'pointer', position: 'relative', flexShrink: 0 }}
                    aria-pressed={stripClientMetadata}
                  >
                    <span style={{ position: 'absolute', top: 3, left: stripClientMetadata ? 19 : 3, width: 16, height: 16, borderRadius: '50%', background: stripClientMetadata ? 'var(--color-on-primary)' : 'var(--color-text-dim)', transition: 'left 0.2s' }} />
                  </button>
                </div>
              </div>
            </Section>

          </div>

          {/* Footer */}
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, padding: '16px 28px', borderTop: '1px solid var(--color-border)', flexShrink: 0 }}>
            <button onClick={onClose} style={{ padding: '10px 24px', borderRadius: 8, background: 'var(--color-surface-high)', border: '1px solid var(--color-border)', color: 'var(--color-text-dim)', fontFamily: 'var(--font-headline)', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>{t('common.cancel')}</button>
            {(!baseUrl || !models.length) && <span role="status" className="model-count" style={{ marginRight: 'auto', alignSelf: 'center' }}>
              {t(!baseUrl ? 'modelCatalog.resource' : 'modelCatalog.required')}
            </span>}
            {saveError && <span role="alert" style={{ color: 'var(--color-error)' }}>{t('channelBilling.failed')}</span>}
            <button disabled={saving || !models.length || !baseUrl} onClick={handleSave} style={{ padding: '10px 28px', borderRadius: 8, background: 'var(--color-primary)', border: 'none', color: 'var(--color-on-primary)', fontFamily: 'var(--font-headline)', fontSize: 12, fontWeight: 700, cursor: 'pointer', boxShadow: '0 0 16px color-mix(in srgb, var(--color-primary) 30%, transparent)' }}>{t('gateway.saveConfig')}</button>
          </div>
        </div>
      {showBilling && (
        <BillingEditor
          accountId={billingAccount?.id}
          initialMode={planType === 'codingplan' ? 'subscription' : planType}
          onSaved={bind}
          onClose={() => setShowBilling(false)}
        />
      )}
    </>
  )
}

function Section({ icon, title, children, action }: { icon: string; title: string; children: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div style={{ background: 'var(--color-surface-high)', borderRadius: 10, padding: 18, border: '1px solid var(--color-border)' }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span className="material-symbols-outlined" style={{ color: 'var(--color-primary)', fontSize: 16 }}>{icon}</span>
          <span style={{ fontFamily: 'var(--font-headline)', fontSize: 12, fontWeight: 700, color: 'var(--color-text)', textTransform: 'uppercase', letterSpacing: '0.08em' }}>{title}</span>
        </div>
        {action}
      </div>
      {children}
    </div>
  )
}
