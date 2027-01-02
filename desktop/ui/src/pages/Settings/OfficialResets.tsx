import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import ResetRules from '../../components/ResetRules'
import { ProviderIcon } from '../../components/icons/ProviderIcons'
import { isTauri, openExternalUrl } from '../../lib/tauri'
import {
  affectedSources, feedTitles, focusProviders, isFocus, providers, resetArchive, resetSources,
  socialStatus, sourceCredit, visibleAnnouncements, visibleSocial,
  type Announcement, type FocusProvider,
} from '../../lib/resetFeeds'
import { useSources } from '../../stores/sourceStore'
import { useResetFeeds } from '../../stores/resetFeedStore'
import { useNotificationStore, type NotificationConfig } from '../../stores/notificationStore'

type Props = { config: NotificationConfig; update: (patch: Partial<NotificationConfig>) => void }

function localInput(at: number) {
  const date = new Date(at * 1000)
  return new Date(+date - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}

export default function OfficialResets({ config, update }: Props) {
  const { t, i18n } = useTranslation()
  const allowed = useSources(s => s.data?.quota.enabled)
  const saved = useNotificationStore(s => s.config)
  const { result, checked, pending, refresh } = useResetFeeds()
  const [failedUrl, setFailedUrl] = useState('')
  const [clock, setNow] = useState(() => Date.now() / 1000)
  const now = Math.max(clock, checked)
  useEffect(() => {
    const sync = () => setNow(Date.now() / 1000)
    const timer = window.setInterval(sync, 30_000)
    window.addEventListener('focus', sync)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', sync)
    }
  }, [])

  const changed = saved.resetFeeds !== config.resetFeeds || saved.resetSocial !== config.resetSocial || saved.resetPriorityOnly !== config.resetPriorityOnly
  const live = allowed && isTauri && config.resetFeeds && !changed
  const report = live ? result : undefined
  const active = report ? visibleAnnouncements(report, now, config.resetPriorityOnly) : []
  const social = config.resetSocial ? report?.social : undefined
  const signals = config.resetSocial ? visibleSocial(report, now) : []
  const status = socialStatus(social, now)
  const affected = affectedSources(social)
  const stages = {
    preview: 'settings.resetSocialPending', reported: 'settings.resetSocialReported', hint: 'settings.resetSocialHint',
  } as const
  const warnings = {
    unavailable: 'settings.resetSocialUnavailable', limited: 'settings.resetSocialLimited',
    unconfigured: 'settings.resetSocialUnconfigured', partial: 'settings.resetSocialPartial',
  } as const
  const other = providers.filter(id => !isFocus(id))
  const missing = report ? other.filter(id => !report.ok.includes(id)) : []
  const open = (url: string) => {
    setFailedUrl('')
    void openExternalUrl(url).catch(() => setFailedUrl(url))
  }
  const source = (url: string) =>
    <button type="button" onClick={() => open(url)}>{t('settings.resetFeedSource')} ↗</button>
  const time = (value: number) => new Date(value * 1000).toLocaleString(i18n.language, { dateStyle: 'medium', timeStyle: 'short' })
  const timeLabel = (at: number) => t('settings.resetFeedTime', { time: time(at) })
  const lead = t('settings.resetMinutes', { minutes: config.resetLeadMinutes })
  function planned(at: number) {
    if (!config.quotaResetSoon || at <= now) return null
    const remindAt = at - config.resetLeadMinutes * 60
    return <p>{remindAt > now
      ? t('settings.resetFeedPlanned', { time: time(remindAt) })
      : t('settings.resetFeedWindow')}</p>
  }
  const entry = ({ provider, kind = 'reset', url, published, title, startsAt }: Announcement) =>
    <div key={url + published + title} className="feed-entry">
      <div>
        {config.resetSocial && isFocus(provider) && <span className="feed-tier">{t('settings.resetSocialOfficial')}</span>}
        <strong>{t(feedTitles[kind][0], { name: resetSources[provider].name })}</strong>
        <p>{title}</p>
        {startsAt
          ? <time dateTime={new Date(startsAt * 1000).toISOString()}>{t(kind === 'reset' ? 'settings.resetFeedSchedule' : 'settings.resetFeedStart', { time: time(startsAt) })}</time>
          : <p>{t('settings.resetFeedNoTime')}</p>}
        {startsAt && planned(startsAt)}
      </div>
      {source(url)}
    </div>

  function record(id: FocusProvider, value: string) {
    const resetAt = { ...config.resetAt }
    const at = Date.parse(value) / 1000
    if (Number.isFinite(at)) resetAt[id] = at
    else delete resetAt[id]
    update({ resetAt })
  }

  return <>
    <ResetRules />
    <div className="feed-sources">
      <strong>{t('settings.resetFeedPriority')}</strong>
      <label><input type="checkbox" checked={config.resetPriorityOnly}
        onChange={e => update({ resetPriorityOnly: e.target.checked })} /> {t('settings.resetFeedOnly')}</label>
      {live && <button type="button" className="feed-refresh" disabled={pending} onClick={() => void refresh()}>
        {pending ? t('common.loading') : t('common.refresh')}
      </button>}
    </div>
    {!allowed ? <p>{t('settings.resetFeedEnable')}</p> : !isTauri ? <p>{t('settings.resetFeedDesktop')}</p>
      : changed ? <p role="status">{t('settings.resetFeedPending')}</p>
      : !live ? <p>{t('settings.resetFeedDisabled')}</p>
      : report && <p role="status">{timeLabel(checked)}</p>}
    {report && config.resetSocial && <>
      {social && (status === 'ok' || status === 'partial') &&
        <p role="status">{t('settings.resetSocialChecked', { time: time(social.checked) })}</p>}
      {status !== 'ok' && <p role="status">{t(warnings[status] ?? warnings.unavailable)}
        {affected.length > 0 && ' ' + t('settings.resetSocialFailure', { sources: affected.join(', ') })}
      </p>}
    </>}
    {allowed && isTauri && (!config.resetFeeds || !config.quotaResetSoon) &&
      <div className="feed-sources">
        <button type="button" onClick={() => update({ resetFeeds: true, quotaResetSoon: true, quotaEarlyReset: true })}>
          {t('settings.resetFeedQuick')}
        </button>
        <p>{t('settings.quotaEarlyReset')} · {t('settings.quotaResetSoon')} ({lead})</p>
      </div>}
    {config.resetFeeds && !config.quotaEarlyReset && !config.quotaResetSoon && <p>{t('settings.resetFeedReadOnly')}</p>}
    <div className="feed-priority">
      {focusProviders.map(id => {
        const { name, home } = resetSources[id]
        const list = active.filter(e => e.provider === id)
        const posts = signals.filter(e => e.provider === id)
        return <section key={id}>
          <div className="feed-sources">
            <button type="button" onClick={() => open(home)}>
              <ProviderIcon providerId={id === 'codex' ? 'openai' : 'gemini'} size={18} />{name} ↗
            </button>
            {id === 'gemini' && <button type="button" onClick={() => open('https://antigravity.google/blog/')}>Antigravity ↗</button>}
          </div>
          {report && (!report.ok.includes(id)
            ? <p role="alert">{t('settings.resetFeedError', { providers: name })}</p>
            : report.partial?.includes(id)
              ? <p role="alert">{t('settings.resetFeedPartial', { name })}</p>
              : !list.length && !posts.length && <p>{t('settings.resetFeedNone')}</p>)}
          {list.map(entry)}
          {posts.map(post => <div key={post.url} className={'feed-entry feed-post is-' + post.stage}>
            <div>
              <strong>{t(stages[post.stage])}</strong>
              {post.kind !== 'reset' && <span> · {t(post.kind === 'voucher' ? 'settings.resetSocialVoucher' : 'settings.resetSocialBoth')}</span>}
              <p>{t('settings.resetSocialTime', {
                author: post.author ? '@' + post.author : t('settings.resetSocialUnknown'),
                time: time(post.published),
              })}</p>
              {post.startsAt && <p>{t('settings.resetSocialEstimated', { time: time(post.startsAt) })}</p>}
              {post.source && sourceCredit(post.source) &&
                <button className="feed-credit" type="button" onClick={() => open(post.source!)}>{sourceCredit(post.source)} ↗</button>}
            </div>
            <button type="button" onClick={() => open(post.url)}>{t('settings.resetSocialSource')} ↗</button>
          </div>)}
        </section>
      })}
    </div>
    {allowed && <details className="feed-manual">
      <summary>{t('settings.resetFeedManual')}
        {focusProviders.some(id => saved.resetAt?.[id] !== config.resetAt?.[id] && (config.resetAt?.[id] ?? Infinity) > now)
          && ' · ' + t('settings.resetFeedPending')}
        {focusProviders.map(id => {
          const at = config.resetAt?.[id]
          return at && at > now ? <span key={id}> · {resetSources[id].name} {time(at)}</span> : null
        })}
      </summary>
      <p>{t('settings.resetFeedManualDesc')}</p>
      <label><input type="checkbox" checked={config.quotaResetSoon} onChange={e => update({ quotaResetSoon: e.target.checked })} />
        {' '}{t('settings.quotaResetSoon')} ({lead})</label>
      <div className="notification-timing">
        {focusProviders.map(id => {
          const at = config.resetAt?.[id]
          const name = resetSources[id].name
          const value = at && (at > now || at !== saved.resetAt?.[id]) ? localInput(at) : ''
          return <div key={id}>
            <label>{name}
              <input type="datetime-local" aria-label={name} value={value} disabled={!config.quotaResetSoon}
                min={localInput(Math.floor(now / 60) * 60 + 60)} max="9999-12-31T23:59"
                onChange={e => record(id, e.target.value)} />
            </label>
            {value && <button type="button" aria-label={t('settings.resetFeedManualRemove', { name })}
              onClick={() => record(id, '')}>×</button>}
            {value && at && planned(at)}
            {value && at && at <= now && config.quotaResetSoon && <p role="alert">{t('settings.resetFeedFuture')}</p>}
          </div>
        })}
      </div>
    </details>}
    {!config.resetPriorityOnly && <>
      <div className="feed-sources">
        <strong>{t('settings.resetFeedMore')}</strong>
        {other.map(id => <button key={id} type="button" onClick={() => open(resetSources[id].home)}>
          {resetSources[id].name} ↗
        </button>)}
      </div>
      {missing.length > 0 && <p role="alert">{t('settings.resetFeedError', {
        providers: missing.map(id => resetSources[id].name).join(', '),
      })}</p>}
      {active.filter(e => !isFocus(e.provider)).map(entry)}
    </>}
    <div className="feed-footer">
      <details>
        <summary>{t('settings.resetFeedArchive')}</summary>
        {resetArchive.filter(e => !config.resetPriorityOnly || isFocus(e.provider)).map(e =>
          <div key={e.url} className="feed-entry">
            <div><strong>{resetSources[e.provider].name}</strong> · <time>{e.date}</time> · {t('settings.' + e.title)}</div>
            {source(e.url)}
          </div>)}
      </details>
      <p>{t('settings.resetFeedHint')}</p>
    </div>
    {failedUrl && <p role="alert">{failedUrl}</p>}
  </>
}
