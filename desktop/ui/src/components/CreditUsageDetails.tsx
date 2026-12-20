import { useTranslation } from 'react-i18next'
import { creditProgress, type CreditUsage } from '../lib/quota'
import './CreditUsageDetails.css'
import { canQueryRelay, useSources } from '../stores/sourceStore'

export default function CreditUsageDetails({ usage }: { usage?: CreditUsage }) {
  const { t, i18n } = useTranslation()
  const allowed = useSources(s => !usage?.platform || canQueryRelay(s.data, usage.platform))
  if (!usage || !allowed) return null
  const amount = (value: number) => value.toLocaleString(i18n.language, { maximumFractionDigits: 8 })
  const reset = usage.resetsAt ? new Date(usage.resetsAt * 1000).toLocaleString(i18n.language, {
    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
  }) : undefined
  const change = usage.balanceChange
  const changed = usage.changedAt && new Date(usage.changedAt * 1000)
  const cap = usage.limit != null ? amount(usage.limit) : undefined
  const { week } = usage
  const progress = creditProgress(usage)
  const label = progress && t(week?.estimated ? 'channelCard.creditUsage.weekEstimate' : 'channelCard.creditUsage.week', {
    amount: amount(progress.total),
  })
  return <>
    {usage.balance != null && <small>
      {t('channelCard.creditUsage.balance', { amount: amount(usage.balance) })}
      {change != null && changed && <> · <time dateTime={changed.toISOString()}
        title={t('channelCard.creditUsage.change', { time: changed.toLocaleString(i18n.language) })}>
        {changed.toLocaleTimeString(i18n.language, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}
        {' '}{change > 0 ? '+' : '−'}{amount(Math.abs(change))}
      </time></>}
    </small>}
    {(usage.used != null || cap) && <small title={reset && t('channelCard.creditUsage.resets', { time: reset })}>
      {usage.used != null
        ? t('channelCard.creditUsage.' + usage.kind, { amount: amount(usage.used) + (cap ? ' / ' + cap : '') })
        : t('channelCard.creditUsage.limit', { amount: cap })}
    </small>}
    {week && progress && <details className="credit-week">
      <summary>
        <span>{label}</span>
        {progress.ratio != null && <>
          <span>{progress.ratio.toLocaleString(i18n.language, { style: 'percent', maximumFractionDigits: 1 })}</span>
          <progress max={1} value={progress.ratio} aria-label={label} />
        </>}
      </summary>
      {[...week.daily].reverse().map((value, index) => <div key={index}>
        <span>{t('channelCard.creditUsage.hoursAgo', { range: `${24 * index}–${24 * (index + 1)}` })}</span>
        <span>{amount(value)}</span>
      </div>)}
      {week.estimated && <small>{t('channelCard.creditUsage.estimateHint')}</small>}
      {progress.ratio != null && <small>{t('channelCard.creditUsage.weekRatio')}</small>}
    </details>}
    {usage.accountUsed != null && <small>{t('channelCard.creditUsage.account', { amount: amount(usage.accountUsed) })}</small>}
  </>
}
