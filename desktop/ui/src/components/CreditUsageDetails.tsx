import { useTranslation } from 'react-i18next'
import type { CreditUsage } from '../lib/quota'
import { canQueryRelay, useSources } from '../stores/sourceStore'

export default function CreditUsageDetails({ usage }: { usage?: CreditUsage }) {
  const { t, i18n } = useTranslation()
  const allowed = useSources(s => !usage?.platform || canQueryRelay(s.data, usage.platform))
  if (!usage || !allowed) return null
  const amount = (value: number) => value.toLocaleString(i18n.language, { maximumFractionDigits: 8 })
  const reset = usage.resetsAt ? new Date(usage.resetsAt * 1000).toLocaleString(i18n.language, {
    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
  }) : undefined
  return <>
    {usage.used != null && <small title={reset && t('channelCard.creditUsage.resets', { time: reset })}>{t('channelCard.creditUsage.' + usage.kind, { amount: amount(usage.used) })}</small>}
    {usage.accountUsed != null && <small>{t('channelCard.creditUsage.account', { amount: amount(usage.accountUsed) })}</small>}
  </>
}
