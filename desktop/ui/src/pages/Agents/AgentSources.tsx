import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ProviderIcon } from '../../components/icons/ProviderIcons'
import { invoke, isTauri } from '../../lib/tauri'
import { useAgentStrategyStore, type AgentStrategy } from '../../stores/agentStrategyStore'
import { useGatewayStore, type Channel } from '../../stores/gatewayStore'
import { grantAgentAccess } from './agentProviders'
import type { AgentSubscription } from './agentSubscription'

function period(minutes: number, locale: string) {
  const [unit, divisor] = minutes % 10080 === 0 ? ['week', 10080] as const
    : minutes % 1440 === 0 ? ['day', 1440] as const
    : minutes % 60 === 0 ? ['hour', 60] as const : ['minute', 1] as const
  return new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay: 'short' }).format(minutes / divisor)
}

export function SubscriptionQuota({ subscription }: { subscription: AgentSubscription }) {
  const { i18n, t } = useTranslation()
  const { provider, source, shared, planKnown, evidence, windows } = subscription
  const locale = i18n.language
  const heading = t(!planKnown ? 'agents.localAccount' : evidence === 'config' ? 'agents.subscriptionConfig' : 'agents.localSubscription')
  return <section className="agent-subscription" aria-label={heading}>
    <header>
      <ProviderIcon providerId={provider.startsWith('MiniMax') ? 'minimax' : provider.toLowerCase()} size={21} />
      <strong>{provider}</strong>
      <span>{heading}</span>
    </header>
    {shared && <p>{t('agents.sharedQuotaSource', { source })}</p>}
    {windows.length ? <div className="agent-quota-windows">
      {windows.map(({ minutes, remaining, reset }, index) => {
        const label = minutes === 10080 ? t('agents.weeklyLimit') : t('agents.periodLimit', { period: period(minutes, locale) })
        const value = t('channelCard.remainingProgress', { progress: remaining.toLocaleString(locale) })
        return <div key={minutes + '-' + index}>
          <div className="agent-quota-caption"><span>{label}</span><strong>{value}</strong></div>
          <progress max={100} value={remaining} aria-label={label} aria-valuetext={value} />
          {reset && <small>{t('fees.resets')} <time dateTime={new Date(reset * 1000).toISOString()}>
            {new Date(reset * 1000).toLocaleString(locale, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
          </time></small>}
        </div>
      })}
    </div> : <p>{t('agents.noAccountQuota')}</p>}
  </section>
}

export function ProviderChecklist({ agentType, available, pending, setPending, onAdded }: {
  agentType: string
  available: Channel[]
  pending: boolean
  setPending: (busy: boolean) => void
  onAdded: () => void
}) {
  const { t } = useTranslation()
  const [selected, setSelected] = useState<number[]>([])
  const [failed, setFailed] = useState(false)
  const ids = available.filter(channel => selected.includes(channel.id)).map(channel => channel.id)

  async function add() {
    if (pending || !ids.length || !isTauri) return
    setPending(true)
    setFailed(false)
    try {
      // The native side validates and saves the entire selection before the UI reflects any changes.
      const strategy = await invoke<AgentStrategy | null>('link_agent_channels', { agentType, channelIds: ids })
      if (strategy) useAgentStrategyStore.setState(({ strategies }) => ({
        strategies: [...strategies.filter(s => s.agentType !== agentType), strategy],
      }))
      useGatewayStore.setState(({ channels }) => ({ channels: grantAgentAccess(channels, agentType, ids) }))
      setSelected([])
      onAdded()
    } catch {
      setFailed(true)
    } finally {
      setPending(false)
    }
  }

  return <section className="agent-providers" aria-label={t('agents.availableChannels')}>
    <header>
      <h4>{t('agents.availableChannels')} <span>{available.length}</span></h4>
      <button className="agent-button primary" type="button" disabled={!ids.length || pending} onClick={add}>
        {t('agents.addSelected')}{ids.length > 0 && ' (' + ids.length + ')'}
      </button>
    </header>
    <div className="agent-provider-options">
      {available.map(channel => <label key={channel.id}>
        <input type="checkbox" checked={ids.includes(channel.id)} disabled={pending} aria-label={channel.name}
          onChange={event => {
            const checked = event.target.checked
            setFailed(false)
            setSelected(current => checked ? [...current, channel.id] : current.filter(id => id !== channel.id))
          }} />
        <ProviderIcon providerId={channel.providerId ?? channel.vendorType.toLowerCase()} size={21} />
        <span><strong>{channel.name}</strong>
          <small title={channel.models.join(', ')}>{channel.models.slice(0, 2).join(' · ')}{channel.models.length > 2 && ' …'}</small>
        </span>
        <small>{t('channelCard.modelCount', { count: channel.models.length })}</small>
      </label>)}
    </div>
    <p role={failed ? 'alert' : undefined}>{t(failed ? 'agents.linkFailed' : 'agents.addChannelsHint')}</p>
  </section>
}
