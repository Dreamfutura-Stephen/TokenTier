import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { officialLink } from '../lib/resetFeeds'
import { openExternalUrl } from '../lib/tauri'

export default function OfficialLink({ url, onOpened }: { url?: string; onOpened?: () => void }) {
  const { t } = useTranslation()
  const [failed, setFailed] = useState(false)
  if (!officialLink(url)) return null
  return <>
    <button className="official-reset-link" type="button"
      style={{ justifySelf: 'start', color: 'var(--color-primary)', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}
      onClick={() => void openExternalUrl(url).then(onOpened).catch(() => setFailed(true))}>
      {t('settings.resetFeedSource')} ↗
    </button>
    {failed && <span role="alert" style={{ userSelect: 'text', overflowWrap: 'anywhere' }}>{url}</span>}
  </>
}
