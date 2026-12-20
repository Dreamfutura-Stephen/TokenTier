import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { usePricingConfig } from '../stores/pricingStore'
import type { RequestLog } from './usageMetrics'
import { usageSeries } from './usageSeries'

export function useUsageSeries(logs: RequestLog[]) {
  const config = usePricingConfig()
  const { t } = useTranslation()
  return useMemo(() => usageSeries(logs, config, kind => {
    if (kind === 'official') return t('channelCard.officialApi')
    if (kind === 'relay') return t('logs.relay')
    if (kind === 'api') return 'API · ' + t('fees.unknown')
    return t('fees.' + kind)
  }), [logs, config, t])
}
