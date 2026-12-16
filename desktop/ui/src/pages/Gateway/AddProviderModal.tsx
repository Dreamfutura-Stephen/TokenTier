import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { CustomProvider, VendorType } from '../../stores/gatewayStore'

interface Props {
  onClose: () => void
  onAdd: (provider: CustomProvider) => void
}

const VENDOR_TYPES: { value: VendorType; labelKey: string }[] = [
  { value: 'OpenAI', labelKey: 'addProvider.vendorOpenAI' },
  { value: 'Anthropic', labelKey: 'addProvider.vendorAnthropic' },
  { value: 'Google', labelKey: 'addProvider.vendorGoogle' },
]

export default function AddProviderModal({ onClose, onAdd }: Props) {
  const { t } = useTranslation()
  const [name, setName] = useState('')
  const [desc, setDesc] = useState('')
  const [type, setType] = useState<VendorType>('OpenAI')
  const [baseUrl, setBaseUrl] = useState('https://api.example.com/v1')
  const [models, setModels] = useState([{ name: '', context1m: false }])
  const [expandedIdx, setExpandedIdx] = useState<number | null>(0)
  const [error, setError] = useState('')

  const addModel = () => {
    const newIdx = models.length
    setModels([...models, { name: '', context1m: false }])
    setExpandedIdx(newIdx)
  }

  const removeModel = (idx: number) => {
    setModels(models.filter((_, i) => i !== idx))
    if (expandedIdx === idx) setExpandedIdx(null)
    else if (expandedIdx !== null && expandedIdx > idx) setExpandedIdx(expandedIdx - 1)
  }

  const updateModel = (idx: number, field: string, value: string) => {
    const newModels = [...models]
    newModels[idx] = { ...newModels[idx], [field]: value }
    setModels(newModels)
  }

  const handleSubmit = () => {
    if (!name.trim()) {
      setError(t('addProvider.errName'))
      return
    }
    if (!baseUrl.trim()) {
      setError(t('addProvider.errUrl'))
      return
    }
    const validModels = models.filter(m => m.name.trim())
    if (validModels.length === 0) {
      setError(t('addProvider.errModel'))
      return
    }

    const id = `custom_${Date.now()}`
    onAdd({
      id,
      name: name.trim(),
      desc: desc.trim() || t('addProvider.defaultDescription'),
      type,
      baseUrl: baseUrl.trim(),
      models: validModels.map(m => ({
        name: m.name.trim(),
        category: t('addProvider.customCategory'),
        context: m.context1m ? '1M context' : '128k context',
        price: t('addProvider.customPrice')
      }))
    })
  }

  return (
    <div style={{
      position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.8)', backdropFilter: 'blur(8px)',
      zIndex: 200, display: 'flex', alignItems: 'center', justifyContent: 'center'
    }} onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div style={{
        background: 'var(--color-surface)', borderRadius: 16, width: 520, maxHeight: '85vh',
        display: 'flex', flexDirection: 'column', border: '1px solid var(--color-border)'
      }}>
        {/* Header */}
        <div style={{
          display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          padding: '20px 24px', borderBottom: '1px solid var(--color-border)'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span className="material-symbols-outlined" style={{ color: 'var(--color-primary)', fontSize: 22 }}>add_business</span>
            <span style={{ fontFamily: 'var(--font-headline)', fontSize: 15, fontWeight: 700, color: 'var(--color-text)' }}>{t('addProvider.title')}</span>
          </div>
          <button onClick={onClose} style={{ background: 'none', border: 'none', cursor: 'pointer', color: 'var(--color-text-dim)' }}>
            <span className="material-symbols-outlined" style={{ fontSize: 20 }}>close</span>
          </button>
        </div>

        {/* Body */}
        <div style={{ flex: 1, overflowY: 'auto', padding: '20px 24px', display: 'flex', flexDirection: 'column', gap: 16 }}>
          {error && (
            <div style={{
              background: 'rgba(255,113,108,0.1)', border: '1px solid rgba(255,113,108,0.3)',
              borderRadius: 8, padding: '10px 14px', display: 'flex', alignItems: 'center', gap: 8
            }}>
              <span className="material-symbols-outlined" style={{ color: '#ff716c', fontSize: 16 }}>error</span>
              <span style={{ fontSize: 12, color: '#ff716c' }}>{error}</span>
            </div>
          )}

          {/* 基本信息 */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
            <div>
              <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: 'var(--color-text-dim)', marginBottom: 6, textTransform: 'uppercase', letterSpacing: '0.05em' }}>{t('addProvider.nameLabel')} *</label>
              <input
                value={name} onChange={(e) => setName(e.target.value)}
                placeholder={t('addProvider.namePlaceholder')}
                style={{
                  width: '100%', padding: '10px 12px', borderRadius: 8, background: 'var(--color-bg)',
                  border: '1px solid var(--color-border)', color: 'var(--color-text)', fontSize: 13, outline: 'none'
                }}
              />
            </div>
            <div>
              <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: 'var(--color-text-dim)', marginBottom: 6, textTransform: 'uppercase', letterSpacing: '0.05em' }}>{t('addProvider.descLabel')}</label>
              <input
                value={desc} onChange={(e) => setDesc(e.target.value)}
                placeholder={t('addProvider.descPlaceholder')}
                style={{
                  width: '100%', padding: '10px 12px', borderRadius: 8, background: 'var(--color-bg)',
                  border: '1px solid var(--color-border)', color: 'var(--color-text)', fontSize: 13, outline: 'none'
                }}
              />
            </div>
          </div>

          {/* API 类型 */}
          <div>
            <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: 'var(--color-text-dim)', marginBottom: 6, textTransform: 'uppercase', letterSpacing: '0.05em' }}>{t('addProvider.apiType')}</label>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 }}>
              {VENDOR_TYPES.map((vt) => (
                <button
                  key={vt.value}
                  onClick={() => setType(vt.value)}
                  style={{
                    padding: '10px', borderRadius: 8, fontSize: 12, fontWeight: 600,
                    background: type === vt.value ? 'color-mix(in srgb, var(--color-primary) 15%, transparent)' : 'var(--color-bg)',
                    border: `1px solid ${type === vt.value ? 'var(--color-primary)' : 'var(--color-border)'}`,
                    color: type === vt.value ? 'var(--color-primary)' : 'var(--color-text-dim)',
                    cursor: 'pointer'
                  }}
                >
                  {t(vt.labelKey)}
                </button>
              ))}
            </div>
          </div>

          {/* Base URL */}
          <div>
            <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: 'var(--color-text-dim)', marginBottom: 6, textTransform: 'uppercase', letterSpacing: '0.05em' }}>{t('addProvider.baseUrlLabel')} *</label>
            <input
              value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)}
              placeholder="https://api.example.com/v1"
              style={{
                width: '100%', padding: '10px 12px', borderRadius: 8, background: 'var(--color-bg)',
                border: '1px solid var(--color-border)', color: 'var(--color-text)', fontSize: 13, outline: 'none',
                fontFamily: 'monospace'
              }}
            />
          </div>

          {/* Models */}
          <div>
            <label style={{ display: 'block', fontSize: 11, fontWeight: 700, color: 'var(--color-text-dim)', marginBottom: 6, textTransform: 'uppercase', letterSpacing: '0.05em' }}>{t('addProvider.modelListLabel')} *</label>
            <div style={{ fontSize: 11, color: 'var(--color-text-dim)', opacity: 0.7, lineHeight: 1.5, marginBottom: 10 }}>
              {t('addProvider.modelListDesc')}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {models.map((m, idx) => {
                const isOpen = expandedIdx === idx
                const displayName = m.name || t('addProvider.modelFallbackName', { index: idx + 1 })
                return (
                  <div key={idx} style={{ borderRadius: 8, border: '1px solid var(--color-border)', overflow: 'hidden', background: 'var(--color-bg)' }}>
                    {/* Header */}
                    <div
                      onClick={() => setExpandedIdx(isOpen ? null : idx)}
                      style={{
                        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                        padding: '10px 14px', cursor: 'pointer', transition: 'background 0.15s',
                        background: isOpen ? 'color-mix(in srgb, var(--color-primary) 4%, transparent)' : 'transparent',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span className="material-symbols-outlined" style={{ fontSize: 16, color: 'var(--color-text-dim)', transition: 'transform 0.2s', transform: isOpen ? 'rotate(0deg)' : 'rotate(-90deg)' }}>expand_more</span>
                        <span style={{ fontFamily: 'monospace', fontSize: 12, fontWeight: 600, color: m.name ? 'var(--color-text)' : 'var(--color-text-dim)' }}>{displayName}</span>
                      </div>
                      <button
                        onClick={(e) => { e.stopPropagation(); removeModel(idx) }}
                        disabled={models.length === 1}
                        style={{
                          background: 'none', border: 'none', padding: 2, display: 'flex', alignItems: 'center', borderRadius: 4,
                          cursor: models.length === 1 ? 'not-allowed' : 'pointer',
                          color: models.length === 1 ? 'var(--color-border)' : 'var(--color-text-dim)',
                          transition: 'color 0.15s',
                        }}
                        onMouseEnter={e => { if (models.length > 1) e.currentTarget.style.color = '#f87171' }}
                        onMouseLeave={e => { if (models.length > 1) e.currentTarget.style.color = 'var(--color-text-dim)' }}
                      >
                        <span className="material-symbols-outlined" style={{ fontSize: 16 }}>close</span>
                      </button>
                    </div>
                    {/* Body */}
                    {isOpen && (
                      <div style={{ padding: '0 14px 14px', display: 'flex', flexDirection: 'column', gap: 10, borderTop: '1px solid var(--color-border)' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 12 }}>
                          <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--color-text-dim)', width: 80, flexShrink: 0 }}>{t('addProvider.modelIdLabel')}</span>
                          <input
                            value={m.name}
                            onChange={(e) => updateModel(idx, 'name', e.target.value)}
                            placeholder={t('addProvider.modelIdPlaceholder')}
                            style={{ flex: 1, padding: '7px 10px', borderRadius: 6, background: 'var(--color-surface-high)', border: '1px solid var(--color-border)', color: 'var(--color-text)', fontFamily: 'monospace', fontSize: 12, outline: 'none' }}
                          />
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                          <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--color-text-dim)' }}>{t('gateway.context1m')}</span>
                          <button
                            onClick={() => { const newModels = [...models]; newModels[idx] = { ...newModels[idx], context1m: !m.context1m }; setModels(newModels) }}
                            style={{
                              width: 40, height: 22, borderRadius: 11, border: 'none', cursor: 'pointer', position: 'relative',
                              background: m.context1m ? 'var(--color-primary)' : 'var(--color-surface-top)', transition: 'background 0.2s',
                            }}
                          >
                            <div style={{
                              width: 16, height: 16, borderRadius: '50%', background: m.context1m ? 'var(--color-on-primary)' : 'var(--color-text-dim)',
                              position: 'absolute', top: 3,
                              left: m.context1m ? 21 : 3, transition: 'left 0.2s',
                            }} />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
            {/* Add button */}
            <button
              onClick={addModel}
              style={{
                width: '100%', marginTop: 10, padding: '10px 0', borderRadius: 8, cursor: 'pointer',
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
                background: 'transparent', border: '1.5px dashed var(--color-border)',
                color: 'var(--color-text-dim)', fontSize: 11, fontWeight: 700,
                transition: 'all 0.15s',
              }}
              onMouseEnter={e => { e.currentTarget.style.borderColor = 'color-mix(in srgb, var(--color-primary) 50%, transparent)'; e.currentTarget.style.color = 'var(--color-primary)' }}
              onMouseLeave={e => { e.currentTarget.style.borderColor = 'var(--color-border)'; e.currentTarget.style.color = 'var(--color-text-dim)' }}
            >
              <span className="material-symbols-outlined" style={{ fontSize: 15 }}>add</span>
              {t('gateway.addModel')}
            </button>
          </div>
        </div>

        {/* Footer */}
        <div style={{
          display: 'flex', justifyContent: 'flex-end', gap: 10,
          padding: '16px 24px', borderTop: '1px solid var(--color-border)'
        }}>
          <button onClick={onClose} style={{
            padding: '10px 20px', borderRadius: 8, background: 'var(--color-surface-high)',
            border: '1px solid var(--color-border)', color: 'var(--color-text-dim)',
            fontFamily: 'var(--font-headline)', fontSize: 12, fontWeight: 700, cursor: 'pointer'
          }}>{t('common.cancel')}</button>
          <button onClick={handleSubmit} style={{
            padding: '10px 24px', borderRadius: 8, background: 'var(--color-primary)',
            border: 'none', color: 'var(--color-on-primary)',
            fontFamily: 'var(--font-headline)', fontSize: 12, fontWeight: 700, cursor: 'pointer'
          }}>{t('addProvider.confirmAdd')}</button>
        </div>
      </div>
    </div>
  )
}
