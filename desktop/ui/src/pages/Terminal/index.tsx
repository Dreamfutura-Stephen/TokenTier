import { useTranslation } from 'react-i18next'

export default function Terminal() {
  const { t } = useTranslation()
  return (
    <div className="p-8">
      <div className="page-heading">
        <h1>{t('nav.terminal')}</h1>
        <p>{t('terminal.migrating')}</p>
      </div>
    </div>
  )
}
