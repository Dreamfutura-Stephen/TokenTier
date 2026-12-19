import { useState, useMemo } from 'react'
import { useTranslation } from 'react-i18next'

// ── Types ─────────────────────────────────────────────
interface Shortcut {
  id: string
  name: string
  description: string
  key: string
  category: string
  editable: boolean
  enabled: boolean
}

// ── Components ────────────────────────────────────────
function Kbd({ children, small = false }: { children: string; small?: boolean }) {
  return (
    <kbd
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 2,
        padding: small ? '2px 6px' : '4px 10px',
        fontFamily: "'JetBrains Mono', 'SF Mono', monospace",
        fontSize: small ? 10 : 12,
        fontWeight: 600,
        color: 'var(--color-text)',
        background: 'var(--color-surface-top)',
        border: '1px solid var(--color-border)',
        borderRadius: 6,
        boxShadow: '0 1px 0 rgba(0,0,0,0.2)',
        whiteSpace: 'nowrap',
      }}
    >
      {children.split(' ').map((k, i) => (
        <span key={i}>
          {i > 0 && <span style={{ color: 'var(--color-text-dim)', margin: '0 2px' }}>+</span>}
          {k}
        </span>
      ))}
    </kbd>
  )
}

function Toggle({ checked, onChange }: { checked: boolean; onChange: () => void }) {
  const { t } = useTranslation()

  return (
    <button
      onClick={(e) => {
        e.stopPropagation()
        onChange()
      }}
      style={{
        width: 40,
        height: 22,
        borderRadius: 99,
        background: checked ? 'var(--color-primary)' : 'var(--color-surface-top)',
        border: '1px solid transparent',
        cursor: 'pointer',
        position: 'relative',
        transition: 'background 0.2s',
        flexShrink: 0,
      }}
      aria-label={checked ? t('shortcuts.disableShortcut') : t('shortcuts.enableShortcut')}
    >
      <div style={{ position: 'absolute', top: 2, left: checked ? 20 : 2, width: 16, height: 16, borderRadius: '50%', background: checked ? 'var(--color-on-primary)' : 'var(--color-text-dim)', transition: 'left 0.2s' }} />
    </button>
  )
}

function ShortcutRow({
  shortcut,
  isEditing,
  onEdit,
  onSave,
  onCancel,
  onToggleEnabled,
}: {
  shortcut: Shortcut
  isEditing: boolean
  onEdit: () => void
  onSave: (newKey: string) => void
  onCancel: () => void
  onToggleEnabled: () => void
}) {
  const { t } = useTranslation()
  const [tempKey, setTempKey] = useState(shortcut.key)

  if (isEditing) {
    return (
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '12px 16px',
          background: 'color-mix(in srgb, var(--color-primary) 8%, transparent)',
          border: '1px solid color-mix(in srgb, var(--color-primary) 30%, transparent)',
          borderRadius: 8,
          gap: 16,
        }}
      >
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text)' }}>{shortcut.name}</div>
          <div style={{ fontSize: 11, color: 'var(--color-text-dim)', marginTop: 2 }}>{shortcut.description}</div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
          <input
            autoFocus
            value={tempKey}
            onChange={(e) => setTempKey(e.target.value)}
            placeholder={t('shortcuts.pressShortcut')}
            style={{
              width: 100,
              padding: '6px 10px',
              fontFamily: "'JetBrains Mono', monospace",
              fontSize: 12,
              color: 'var(--color-text)',
              background: 'var(--color-bg)',
              border: '1px solid var(--color-border)',
              borderRadius: 6,
              outline: 'none',
            }}
          />
          <button
            onClick={() => onSave(tempKey)}
            style={{
              padding: '6px 12px',
              fontSize: 11,
              fontWeight: 600,
              color: 'var(--color-on-primary)',
              background: 'var(--color-primary)',
              border: 'none',
              borderRadius: 6,
              cursor: 'pointer',
            }}
          >
            {t('common.save')}
          </button>
          <button
            onClick={onCancel}
            style={{
              padding: '6px 12px',
              fontSize: 11,
              fontWeight: 600,
              color: 'var(--color-text-dim)',
              background: 'transparent',
              border: '1px solid var(--color-border)',
              borderRadius: 6,
              cursor: 'pointer',
            }}
          >
            {t('common.cancel')}
          </button>
          <Toggle checked={shortcut.enabled} onChange={onToggleEnabled} />
        </div>
      </div>
    )
  }

  return (
    <div
      onClick={shortcut.editable ? onEdit : undefined}
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '12px 16px',
        background: 'transparent',
        border: '1px solid transparent',
        borderRadius: 8,
        cursor: shortcut.editable ? 'pointer' : 'default',
        opacity: shortcut.editable ? 1 : 0.6,
        transition: 'all 0.15s',
      }}
      onMouseEnter={(e) => {
        if (shortcut.editable) {
          e.currentTarget.style.background = 'var(--color-surface-high)'
          e.currentTarget.style.borderColor = 'var(--color-border)'
        }
      }}
      onMouseLeave={(e) => {
        e.currentTarget.style.background = 'transparent'
        e.currentTarget.style.borderColor = 'transparent'
      }}
    >
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--color-text)' }}>{shortcut.name}</div>
        <div style={{ fontSize: 11, color: 'var(--color-text-dim)', marginTop: 2 }}>{shortcut.description}</div>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
        <Kbd>{shortcut.key}</Kbd>
        <Toggle checked={shortcut.enabled} onChange={onToggleEnabled} />
        {shortcut.editable && (
          <span
            className="material-symbols-outlined"
            style={{ fontSize: 16, color: 'var(--color-text-dim)' }}
          >
            edit
          </span>
        )}
      </div>
    </div>
  )
}

// ── Main Panel ─────────────────────────────────────────
export default function ShortcutsPanel() {
  const { t } = useTranslation()
  const [editingId, setEditingId] = useState<string | null>(null)
  const [shortcuts, setShortcuts] = useState(() => [
    { id: 'open-search', name: t('shortcuts.openSearch'), description: t('shortcuts.openSearchDesc'), key: '⌘ K', category: t('shortcuts.catGeneral'), editable: true, enabled: false },
    { id: 'toggle-island', name: t('shortcuts.toggleIsland'), description: t('shortcuts.toggleIslandDesc'), key: '⌘ B', category: t('shortcuts.catGeneral'), editable: true, enabled: false },
    { id: 'new-chat', name: t('shortcuts.newChat'), description: t('shortcuts.newChatDesc'), key: '⌘ N', category: t('shortcuts.catGeneral'), editable: true, enabled: false },
    { id: 'close-window', name: t('shortcuts.closeWindow'), description: t('shortcuts.closeWindowDesc'), key: '⌘ W', category: t('shortcuts.catGeneral'), editable: false, enabled: false },
    { id: 'quit-app', name: t('shortcuts.quitApp'), description: t('shortcuts.quitAppDesc'), key: '⌘ Q', category: t('shortcuts.catGeneral'), editable: false, enabled: false },
    { id: 'go-agents', name: t('shortcuts.goAgents'), description: t('shortcuts.goAgentsDesc'), key: '⌘ 1', category: t('shortcuts.catNav'), editable: true, enabled: false },
    { id: 'go-providers', name: t('shortcuts.goProviders'), description: t('shortcuts.goProvidersDesc'), key: '⌘ 2', category: t('shortcuts.catNav'), editable: true, enabled: false },
    { id: 'go-settings', name: t('shortcuts.goSettings'), description: t('shortcuts.goSettingsDesc'), key: '⌘ ,', category: t('shortcuts.catNav'), editable: false, enabled: false },
    { id: 'toggle-agent', name: t('shortcuts.toggleAgent'), description: t('shortcuts.toggleAgentDesc'), key: 'Space', category: t('nav.agents'), editable: true, enabled: false },
    { id: 'reload-agent', name: t('shortcuts.reloadAgent'), description: t('shortcuts.reloadAgentDesc'), key: '⌘ R', category: t('nav.agents'), editable: true, enabled: false },
    { id: 'open-terminal', name: t('shortcuts.openTerminal'), description: t('shortcuts.openTerminalDesc'), key: '⌘ T', category: t('nav.agents'), editable: true, enabled: false },
  ])

  const grouped = useMemo(() => {
    const groups: Record<string, Shortcut[]> = {}
    shortcuts.forEach((s) => {
      if (!groups[s.category]) groups[s.category] = []
      groups[s.category].push(s)
    })
    return groups
  }, [shortcuts])

  const handleSave = (id: string, newKey: string) => {
    setShortcuts((prev) => prev.map((s) => s.id === id ? { ...s, key: newKey } : s))
    setEditingId(null)
  }

  const handleReset = () => {
    setShortcuts([
      { id: 'open-search', name: t('shortcuts.openSearch'), description: t('shortcuts.openSearchDesc'), key: '⌘ K', category: t('shortcuts.catGeneral'), editable: true, enabled: false },
      { id: 'toggle-island', name: t('shortcuts.toggleIsland'), description: t('shortcuts.toggleIslandDesc'), key: '⌘ B', category: t('shortcuts.catGeneral'), editable: true, enabled: false },
      { id: 'new-chat', name: t('shortcuts.newChat'), description: t('shortcuts.newChatDesc'), key: '⌘ N', category: t('shortcuts.catGeneral'), editable: true, enabled: false },
      { id: 'close-window', name: t('shortcuts.closeWindow'), description: t('shortcuts.closeWindowDesc'), key: '⌘ W', category: t('shortcuts.catGeneral'), editable: false, enabled: false },
      { id: 'quit-app', name: t('shortcuts.quitApp'), description: t('shortcuts.quitAppDesc'), key: '⌘ Q', category: t('shortcuts.catGeneral'), editable: false, enabled: false },
      { id: 'go-agents', name: t('shortcuts.goAgents'), description: t('shortcuts.goAgentsDesc'), key: '⌘ 1', category: t('shortcuts.catNav'), editable: true, enabled: false },
      { id: 'go-providers', name: t('shortcuts.goProviders'), description: t('shortcuts.goProvidersDesc'), key: '⌘ 2', category: t('shortcuts.catNav'), editable: true, enabled: false },
      { id: 'go-settings', name: t('shortcuts.goSettings'), description: t('shortcuts.goSettingsDesc'), key: '⌘ ,', category: t('shortcuts.catNav'), editable: false, enabled: false },
      { id: 'toggle-agent', name: t('shortcuts.toggleAgent'), description: t('shortcuts.toggleAgentDesc'), key: 'Space', category: t('nav.agents'), editable: true, enabled: false },
      { id: 'reload-agent', name: t('shortcuts.reloadAgent'), description: t('shortcuts.reloadAgentDesc'), key: '⌘ R', category: t('nav.agents'), editable: true, enabled: false },
      { id: 'open-terminal', name: t('shortcuts.openTerminal'), description: t('shortcuts.openTerminalDesc'), key: '⌘ T', category: t('nav.agents'), editable: true, enabled: false },
    ])
    setEditingId(null)
  }

  const handleToggleEnabled = (id: string) => {
    setShortcuts((prev) => prev.map((s) => s.id === id ? { ...s, enabled: !s.enabled } : s))
  }

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      {/* Header */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '20px 24px',
          borderBottom: '1px solid var(--color-border)',
          flexShrink: 0,
        }}
      >
        <div>
          <h2
            style={{
              fontFamily: 'var(--font-headline)',
              fontSize: 20,
              fontWeight: 700,
              color: 'var(--color-text)',
              margin: 0,
            }}
          >
            {t('shortcuts.title')}
          </h2>
          <p style={{ fontSize: 12, color: 'var(--color-text-dim)', margin: '4px 0 0' }}>
            {t('shortcuts.desc')}
          </p>
        </div>
        <button
          onClick={handleReset}
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            padding: '8px 14px',
            fontSize: 11,
            fontWeight: 600,
            color: 'var(--color-text-dim)',
            background: 'var(--color-surface-high)',
            border: '1px solid var(--color-border)',
            borderRadius: 8,
            cursor: 'pointer',
            transition: 'all 0.15s',
          }}
          onMouseEnter={(e) => {
            e.currentTarget.style.color = 'var(--color-text)'
            e.currentTarget.style.borderColor = 'color-mix(in srgb, var(--color-primary) 30%, transparent)'
          }}
          onMouseLeave={(e) => {
            e.currentTarget.style.color = 'var(--color-text-dim)'
            e.currentTarget.style.borderColor = 'var(--color-border)'
          }}
        >
          <span className="material-symbols-outlined" style={{ fontSize: 14 }}>refresh</span>
          {t('common.reset')}
        </button>
      </div>


      {/* Shortcuts List */}
      <div
        style={{
          flex: 1,
          overflowY: 'auto',
          padding: '16px 24px',
        }}
      >
        {Object.keys(grouped).length === 0 ? (
          <div style={{ textAlign: 'center', padding: '60px 20px' }}>
            <span className="material-symbols-outlined" style={{ fontSize: 48, color: 'var(--color-border)', marginBottom: 16 }}>
              keyboard
            </span>
            <div style={{ fontSize: 14, color: 'var(--color-text-dim)' }}>{t('shortcuts.noMatch')}</div>
          </div>
        ) : (
          Object.entries(grouped).map(([category, items]) => (
            <div key={category} style={{ marginBottom: 24 }}>
              {/* Category Header */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                  marginBottom: 8,
                  padding: '0 8px',
                }}
              >
                <span
                  style={{
                    fontFamily: 'var(--font-headline)',
                    fontSize: 10,
                    fontWeight: 700,
                    textTransform: 'uppercase',
                    letterSpacing: '0.1em',
                    color: 'var(--color-primary)',
                  }}
                >
                  {category}
                </span>
                <div style={{ flex: 1, height: 1, background: 'var(--color-border)' }} />
                <span style={{ fontSize: 10, color: 'var(--color-text-dim)' }}>{items.length} {t('shortcuts.items')}</span>
              </div>

              {/* Items */}
              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 2,
                  background: 'var(--color-surface-high)',
                  border: '1px solid var(--color-border)',
                  borderRadius: 10,
                  padding: '4px',
                }}
              >
                {items.map((shortcut) => (
                  <ShortcutRow
                    key={shortcut.id}
                    shortcut={shortcut}
                    isEditing={editingId === shortcut.id}
                    onEdit={() => setEditingId(shortcut.id)}
                    onSave={(key) => handleSave(shortcut.id, key)}
                    onCancel={() => setEditingId(null)}
                    onToggleEnabled={() => handleToggleEnabled(shortcut.id)}
                  />
                ))}
              </div>
            </div>
          ))
        )}

        {/* Tips */}
        <div
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            gap: 10,
            padding: '14px 16px',
            background: 'color-mix(in srgb, var(--color-primary) 5%, transparent)',
            border: '1px solid color-mix(in srgb, var(--color-primary) 15%, transparent)',
            borderRadius: 8,
            marginTop: 8,
          }}
        >
          <span className="material-symbols-outlined" style={{ fontSize: 18, color: 'var(--color-primary)', flexShrink: 0 }}>
            lightbulb
          </span>
          <div style={{ fontSize: 12, color: 'var(--color-text-dim)', lineHeight: 1.5 }}>
            <strong style={{ color: 'var(--color-text)' }}>{t('shortcuts.tip')}</strong>
            {t('shortcuts.tipContent')}
          </div>
        </div>
      </div>
    </div>
  )
}
