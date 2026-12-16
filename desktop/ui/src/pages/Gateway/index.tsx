import { useState, useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useGatewayStore } from '../../stores/gatewayStore'
import ChannelCard from './ChannelCard'
import ChannelConfigOverlay from './ChannelConfigOverlay'
import AccountConfigOverlay from './AccountConfigOverlay'

export default function Gateway() {
  const { t } = useTranslation()
  const [editingId, setEditingId] = useState<number | null>(null)
  const [accountOverlayOpen, setAccountOverlayOpen] = useState(false)
  const { channels, deleteChannel, loadChannels } = useGatewayStore()

  useEffect(() => {
    loadChannels()
  }, [loadChannels])

  return (
    <div className="gateway-shell">
      <div className="gateway-header">
        <div className="page-heading">
          <h1>
            {t('gateway.title')}
          </h1>
          <p>
            {t('gateway.description')}
          </p>
        </div>
        <div className="gateway-toolbar">
          <button onClick={() => setAccountOverlayOpen(true)} className="gateway-tool-button">
            <span className="material-symbols-outlined" style={{ fontSize: 16 }}>manage_accounts</span>
            {t('gateway.accountConfig')}
          </button>
          <button onClick={() => setEditingId(-1)} className="gateway-add-button">
            <span className="material-symbols-outlined" style={{ fontSize: 16 }}>tune</span>
            {t('gateway.apiConfig')}
          </button>
        </div>
      </div>

      <div className="gateway-provider-grid">
        {channels.map((ch) => (
          <ChannelCard
            key={ch.id}
            channel={ch}
            onEdit={setEditingId}
            onDelete={deleteChannel}
          />
        ))}

        {channels.length === 0 && (
          <div onClick={() => setEditingId(-1)} className="gateway-add-card is-empty">
            <div>
              <span className="material-symbols-outlined">add</span>
            </div>
            <strong>{t('gateway.addApiConfig')}</strong>
            <p>{t('gateway.emptyApiConfigDesc')}</p>
            <button type="button">
              <span className="material-symbols-outlined">tune</span>
              {t('gateway.apiConfig')}
            </button>
          </div>
        )}
      </div>

      {editingId !== null && <ChannelConfigOverlay editing={channels.find(c => c.id === editingId)} onClose={() => setEditingId(null)} />}
      {accountOverlayOpen && <AccountConfigOverlay onClose={() => setAccountOverlayOpen(false)} />}
    </div>
  )
}
