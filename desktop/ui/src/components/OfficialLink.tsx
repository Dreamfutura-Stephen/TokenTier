import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { officialLink, socialLink, sourceCredit } from '../lib/resetFeeds'
import { openExternalUrl } from '../lib/tauri'

type Props = { url?: string; socialUrl?: string; source?: string; onOpened?: () => void }

export default function OfficialLink({ url: official, socialUrl, source, onOpened }: Props) {
  const { t } = useTranslation()
  const [failed, setFailed] = useState('')
  const url = officialLink(official) ? official : socialLink(socialUrl) ? socialUrl : undefined
  if (!url) return null
  const credit = !official && sourceCredit(source)
  const open = (target: string) => void openExternalUrl(target).then(onOpened).catch(() => setFailed(target))
  return <>
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 12px', fontSize: 12, fontWeight: 600 }}>
      <button className="official-reset-link" type="button" style={{ color: 'var(--color-primary)', cursor: 'pointer' }}
        onClick={() => open(url)}>
        {t(url === official ? 'settings.resetFeedSource' : 'settings.resetSocialSource')} ↗
      </button>
      {credit && source && <button type="button" style={{ color: 'var(--color-text-dim)', cursor: 'pointer' }}
        onClick={() => open(source)}>{credit} ↗</button>}
    </div>
    {failed && <span role="alert" style={{ userSelect: 'text', overflowWrap: 'anywhere' }}>{failed}</span>}
  </>
}
