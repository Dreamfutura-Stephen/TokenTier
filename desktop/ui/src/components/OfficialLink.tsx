import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { officialLink, socialLink } from '../lib/resetFeeds'
import { openExternalUrl } from '../lib/tauri'

export default function OfficialLink({ url: official, socialUrl, onOpened }: { url?: string; socialUrl?: string; onOpened?: () => void }) {
  const { t } = useTranslation()
  const [failed, setFailed] = useState(false)
  const url = officialLink(official) ? official : socialLink(socialUrl) ? socialUrl : undefined
  if (!url) return null
  return <>
    <button className="official-reset-link" type="button"
      style={{ justifySelf: 'start', color: 'var(--color-primary)', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}
      onClick={() => void openExternalUrl(url).then(onOpened).catch(() => setFailed(true))}>
      {t(url === official ? 'settings.resetFeedSource' : 'settings.resetSocialSource')} ↗
    </button>
    {failed && <span role="alert" style={{ userSelect: 'text', overflowWrap: 'anywhere' }}>{url}</span>}
  </>
}
