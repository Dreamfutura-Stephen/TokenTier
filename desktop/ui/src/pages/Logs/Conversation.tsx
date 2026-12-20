import { hasTranscript, sourceLabel } from '../../lib/usageMetrics'
import { mediaTotals, mediaText } from '../../lib/mediaUsage'
import { isMediaRequest } from '../../lib/pricing/media'
import BillingEditor from '../../components/BillingEditor'
import { quote } from '../../lib/pricing/quote'
import { vendorNames } from '../../lib/pricing/types'
import { createUsagePlanResolver } from '../../lib/usagePlan'
import { resolveBilling } from '../../lib/billing'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { invoke } from '../../lib/tauri'
import { billingDisplay } from '../../lib/billingDisplay'
import { usePricingConfig } from '../../stores/pricingStore'
import type { RequestLog } from '../../lib/usage'

type Transcript = {
  messages: { role: 'user' | 'assistant'; text: string; timestampSecs?: number | null; focused: boolean }[]
  truncated: boolean
}

function Messages({ eventId, fromStart }: { eventId: string; fromStart: boolean }) {
  const { t } = useTranslation()
  const [data, setData] = useState<Transcript | null>()
  const list = useRef<HTMLDivElement>(null)
  const focus = useRef<HTMLElement>(null)
  useEffect(() => {
    let active = true
    invoke<Transcript>('get_session_messages', { eventId })
      .then(result => { if (active) setData(result ?? null) })
      .catch(() => { if (active) setData(null) })
    return () => { active = false }
  }, [eventId])
  useEffect(() => {
    if (!fromStart) focus.current?.scrollIntoView({ block: 'center' })
  }, [data, fromStart])
  if (!data?.messages.length) return <p role="status">{t(data === undefined ? 'common.loading' : 'logs.unavailable')}</p>
  const firstFocus = data.messages.findIndex(message => message.focused)
  return <>
    {data.truncated && <p>{t('logs.limited')}</p>}
    <div className="message-navigation">
      <b>{t('logs.messages', { count: data.messages.length })}</b>
      <button onClick={() => list.current?.scrollTo({ top: 0 })}>{t('logs.beginning')}</button>
      {firstFocus >= 0 && <button onClick={() => focus.current?.scrollIntoView({ block: 'center' })}>{t('logs.locate')}</button>}
      <button onClick={() => list.current?.lastElementChild?.scrollIntoView({ block: 'end' })}>{t('logs.end')}</button>
    </div>
    <div className="log-messages" ref={list} tabIndex={0}>
      {data.messages.map((message, i) => <article key={i} data-focused={message.focused} ref={i === firstFocus ? focus : undefined}>
        <header><b>{t(message.role === 'user' ? 'logs.user' : 'logs.assistant')}</b>
          {message.timestampSecs && <time>{new Date(message.timestampSecs * 1000).toLocaleString()}</time>}
        </header>
        <div>{message.text}</div>
      </article>)}
    </div>
  </>
}

export default function Conversation({ calls, close, fromSession }: { fromSession: boolean; calls: RequestLog[]; close: () => void }) {
  const { t, i18n } = useTranslation()
  const dialog = useRef<HTMLDialogElement>(null)
  const [index, setIndex] = useState(0)
  const [fromStart, setFromStart] = useState(fromSession)
  const log = calls[index]
  const config = usePricingConfig()
  const [editing, setEditing] = useState(false)
  const { account, mode, conflict } = resolveBilling(log, config)
  const plan = createUsagePlanResolver(config, i18n.language.startsWith('zh'))(log)
  const cost = billingDisplay([log], config, 4)
  const standard = !log.excludedReason && quote(log, config.catalog)
  const media = isMediaRequest(log)
  const noSession = !hasTranscript(log)
  const quantity = [mediaText(mediaTotals([log]), t), log.media?.resolution,
    log.media?.hasVideoInput != null && t(log.media.hasVideoInput ? 'media.withVideo' : 'media.withoutVideo'),
  ].filter(Boolean).join(' · ')
  const terms = [t('usage.uncached'), t('workbench.outputToken'), t('usage.cacheRead'), t('usage.cacheWrite'), t('usage.cacheWrite') + ' (1h)']
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  return <dialog className="log-dialog" ref={dialog} onCancel={close} aria-labelledby="log-title">
    <header>
      <h2 id="log-title">{t(noSession ? 'fees.details' : 'logs.session')} · {!noSession && (log.projectName || t('logs.unknownProject')) + ' · '}{log.agentName}</h2>
      <button onClick={close} aria-label={t('common.close')} className="material-symbols-outlined">close</button>
    </header>
    {calls.length > 1 && <select aria-label={t('logs.calls')} value={index} onChange={e => { setFromStart(false); setIndex(Number(e.target.value)) }}>
      {calls.map((call, i) => <option key={i} value={i}>#{calls.length - i} · {new Date(call.timestampSecs * 1000).toLocaleString()} · {call.model} · {mediaText(mediaTotals([call]), t) || (call.usageAvailable === false ? '—' : call.totalTokens.toLocaleString() + ' Token')}</option>)}
    </select>}
    <div className="log-info">
      <b>{log.model}</b> · {new Date(log.timestampSecs * 1000).toLocaleString()} · {log.provider || '—'}
      {quantity && <div>{quantity}</div>}
      {!media && <div>{t('usage.uncached')} {log.promptTokens?.toLocaleString() ?? '—'} · {t('workbench.outputToken')} {log.completionTokens?.toLocaleString() ?? '—'} · {t('usage.cacheRead')} {log.cacheReadTokens?.toLocaleString() ?? '—'} · {t('usage.cacheWrite')} {log.cacheWriteTokens?.toLocaleString() ?? '—'}</div>}
      {t('stats.totalToken')} {log.usageAvailable === false ? '—' : log.totalTokens.toLocaleString()}{!log.excludedReason && <> · <span title={t('fees.equivalentHint')}>{t('fees.equivalent')} {cost.equivalentText}</span> · <span title={t('fees.actualHint')}>{t('fees.actual')} {cost.actualText}</span></>}
      {standard && <details key={log.eventId ?? index}>
        <summary>{t('fees.rateInfo')} · {standard.source === 'doubao' ? 'Doubao' : vendorNames[standard.source]}</summary>
        {'terms' in standard ? standard.terms.map(term => <div key={term.unit}>
          {t('media.' + term.unit)} · {term.count.toLocaleString(undefined, { maximumFractionDigits: 6 })} × {term.price} {standard.currency}
          {term.divisor !== 1 && ' ÷ ' + term.divisor.toLocaleString()}
        </div>) : standard.counts.map((n, i) => n > 0 && <div key={i}>
          {terms[i]} · {n.toLocaleString()} × {standard.prices[i]} USD ÷ 1,000,000
        </div>)}
      </details>}
      {media && !standard && <p>{t('media.missing')}</p>}
      {log.sources && <div>
        {sourceLabel(log, t('logs.sessionLog'))} · {log.status}
        {log.latencyMs > 0 && <> · {t('workbench.latency')} {log.latencyMs} ms</>}
        {log.firstTokenMs != null && <> · TTFT {log.firstTokenMs} ms</>}
        {log.requestedModel && log.requestedModel !== log.model && <div>{log.requestedModel} → {log.model}</div>}
        {log.excludedReason && <div>{t('usage.excluded')} · {t('usage.' + log.excludedReason)}</div>}
      </div>}
    </div>
    {!log.excludedReason && log.eventId && <div className="log-info">
      {plan.kind === 'subscription'
        ? <>{t('fees.subscription')} · {plan.name}{plan.inferred && t('quotaRules.inferred')}
          {plan.cycle && ' · ' + t('quotaRules.' + plan.cycle)}</>
        : <>{t(conflict ? 'fees.conflict' : mode === 'unknown' ? 'usage.local' : 'fees.' + mode)} {account?.name}</>}
      {plan.inferred && <div>{t('quotaRules.hint')}</div>}
      {(mode === 'api' || account || conflict || plan.inferred) && <> · <button onClick={() => setEditing(true)}>{t('fees.bind')}</button></>}
    </div>}
    {editing && <BillingEditor accountId={account?.id} eventId={log.eventId}
      onSaved={() => setEditing(false)} onClose={() => setEditing(false)} />}
    {!noSession && log.eventId && log.sessionId
      ? <Messages fromStart={fromStart} key={log.eventId} eventId={log.eventId} />
      : !media && <p>{t('logs.unavailable')}</p>}
  </dialog>
}
