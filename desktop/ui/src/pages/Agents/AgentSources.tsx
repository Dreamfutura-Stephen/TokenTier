import CreditUsageDetails from '../../components/CreditUsageDetails'
import { accountLabel } from '../../lib/localChannels'
import { useTranslation } from 'react-i18next'
import { ProviderIcon } from '../../components/icons/ProviderIcons'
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
      <strong>{accountLabel(provider + (subscription.plan ? ' · ' + subscription.plan : ''), subscription.accountNumber, locale.startsWith('zh'), subscription.maskedName)}</strong>
      <span>{heading}</span>
    </header>
    <CreditUsageDetails usage={subscription.creditUsage} />
    {subscription.cachedAt && <p>{locale.startsWith('zh') ? '上次读取' : 'Last seen'} {new Date(subscription.cachedAt * 1000).toLocaleString(locale)}</p>}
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
    </div> : !subscription.creditUsage && <p>{t('agents.noAccountQuota')}</p>}
  </section>
}
