import { useTranslation } from 'react-i18next'
import './resetRules.css'

export default function ResetRules() {
  const { t } = useTranslation()
  return <details className="reset-rules">
    <summary>{t('settings.resetFeedRules')}</summary>
    <p>{t('settings.resetFeedSources')}</p>
    <p>{t('settings.resetFeedTiming')}</p>
    <p>{t('settings.resetFeedPrivacy')}</p>
  </details>
}
