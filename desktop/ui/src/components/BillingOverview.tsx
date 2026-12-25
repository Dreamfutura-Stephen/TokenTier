import { relayLabel, unlimitedLabel } from '../lib/relayPlatforms.ts'
import { apiDeductions } from '../lib/billing'
import { balanceReadings, saveQuotaReadings } from '../lib/quotaHistory'
import { mediaText } from '../lib/mediaUsage'
import { useMemo, useState } from 'react'
import type { Channel } from '../stores/gatewayStore'
import { useTranslation } from 'react-i18next'
import type { Filter } from '../lib/billingFilter'
import { accountLabel, type LocalChannels } from '../lib/localChannels'
import type { RequestLog } from '../lib/usageMetrics'
import { quotaRows, type QuotaRow } from '../lib/quota'
import { invoke, isTauri, openExternalUrl } from '../lib/tauri'
import CreditUsageDetails from './CreditUsageDetails'
import { pastedCredits, pastedCreditUsage } from '../lib/buddyCredits'
import { quotaGuide, readOnlyAgents } from '../lib/detectedAgents'
import { quotaIssueText } from './quotaSourceCopy'
import { useBillingStore } from '../stores/billingStore'
import { quotaSourceCopy } from './quotaSourceCopy'
import './BillingOverview.css'

const modes = ['all', 'subscription', 'api', 'unknown', 'trial', 'local'] as const

export function BillingFilters({ value, onChange }: { value: Filter; onChange: (next: Filter) => void }) {
  const { t } = useTranslation()
  const accounts = useBillingStore(s => s.config.accounts)
  return <>
    <select aria-label={t('fees.mode')} value={value.mode} onChange={e => onChange({ mode: e.target.value as Filter['mode'], account: '' })}>
      {modes.map(mode => <option key={mode} value={mode}>{t('fees.' + mode)}</option>)}
    </select>
    <select aria-label={t('fees.accounts')} value={value.account} onChange={e => onChange({ ...value, account: e.target.value })}>
      <option value="">{t('fees.accounts')}</option>
      {accounts.filter(a => value.mode === 'all' || value.mode === a.mode).map(a => <option value={a.id} key={a.id}>{a.name}</option>)}
    </select>
  </>
}

const copy: Record<string, string[]> = {
  zh: ['订阅额度', 'API 余额与配额', '其他渠道', '账号 / 渠道', '周期 / 单位', '今日 Token', '重置 / 到期', '状态 / 操作', '暂未检测到订阅额度', '在套餐与额度中填写 API 额度后，可在这里查看。', '已到期', '查询失败', '赠送', '充值', '查询于'],
  'zh-tw': ['訂閱額度', 'API 餘額與配額', '其他渠道', '帳號 / 渠道', '週期 / 單位', '今日 Token', '重設 / 到期', '狀態 / 操作', '尚未偵測到訂閱額度', '可在方案與額度中填寫 API 額度。', '已到期', '查詢失敗', '贈送', '儲值', '查詢於'],
  en: ['Subscription limits', 'API balances & limits', 'Other channels', 'Account / channel', 'Window / unit', 'Tokens today', 'Reset / expiry', 'Status / action', 'No subscription limits detected', 'Add an API channel in Plans & limits to see its balance or limits here.', 'Expired', 'Check failed', 'Granted', 'Paid', 'Checked'],
  ja: ['サブスクの上限', 'API 残高と上限', 'その他の経路', 'アカウント / 経路', '期間 / 単位', '本日のトークン', 'リセット / 期限', '状態 / 操作', 'サブスクの上限は未検出です', '「プランと上限」で API 経路を追加すると、残高や上限が表示されます。', '期限切れ', '取得失敗', '付与', '入金', '確認時刻'],
  ko: ['구독 한도', 'API 잔액 및 한도', '기타 채널', '계정 / 채널', '주기 / 단위', '오늘의 토큰', '초기화 / 만료', '상태 / 작업', '감지된 구독 한도가 없습니다', '플랜 및 한도에서 API 채널을 추가하면 잔액 또는 한도를 확인할 수 있습니다.', '만료됨', '조회 실패', '지급', '충전', '조회 시각'],
  es: ['Límites de suscripción', 'Saldos y límites de API', 'Otros canales', 'Cuenta / canal', 'Periodo / unidad', 'Tokens de hoy', 'Reinicio / fin', 'Estado / acción', 'Sin límites de suscripción detectados', 'Añade un canal de API en Planes y cuotas para ver su saldo o límites.', 'Caducado', 'Error de consulta', 'Bonos', 'Recargas', 'Consulta'],
  fr: ['Quotas d’abonnement', 'Soldes et quotas API', 'Autres canaux', 'Compte / canal', 'Période / unité', 'Tokens du jour', 'Renouvellement / fin', 'État / action', 'Aucun quota d’abonnement détecté', 'Ajoutez un canal API dans Offres et quotas pour voir son solde ou ses quotas.', 'Expiré', 'Échec de la requête', 'Offert', 'Rechargé', 'Vérifié à'],
}

type Balance = { currency: string; total: string; granted: string; topUp: string }
type Check = { channel: Channel; values?: Balance[]; checked?: number; failed?: boolean }

// The two clients expose their own account pages, not a common credit balance.
const creditPages = {
  workbuddy: 'https://www.workbuddy.cn/profile/plan',
  codebuddy: 'https://copilot.tencent.com/profile/usage',
}

function CreditBalance({ now }: { now: number }) {
  const { i18n } = useTranslation()
  const source = quotaSourceCopy(i18n.language)
  const [sample, setSample] = useState<{ left?: number; used?: number; at: number }>()
  const [paste, setPaste] = useState<'idle' | 'waiting' | 'invalid'>('idle')
  const hint = source.hint
  if (sample && now < sample.at + 900) {
    const time = new Date(sample.at * 1000).toLocaleTimeString(i18n.language, { hour: '2-digit', minute: '2-digit' })
    return <>
      {sample.left != null && <strong>{sample.left.toLocaleString(i18n.language, { maximumFractionDigits: 4 })}</strong>}
      {sample.used != null && <CreditUsageDetails usage={{ kind: 'reported', used: sample.used }} />}
      <small>{source.pasted.replace('{{time}}', time)} · <button type="button" className="quota-link" onClick={() => setSample(undefined)}>{source.clear}</button></small>
    </>
  }
  if (paste === 'idle') return <div className="quota-credit">
    <span className="quota-muted">{source.official}</span>
    <button type="button" className="quota-link" onClick={() => setPaste('waiting')}>{source.paste}</button>
  </div>
  return <>
    <input autoFocus className="quota-paste" aria-label={hint} placeholder={hint} autoComplete="off"
      value="" onChange={() => setPaste('invalid')} onBlur={() => setPaste('idle')}
      onKeyDown={e => { if (e.key === 'Escape') setPaste('idle') }}
      onPaste={e => {
        e.preventDefault()
        const text = e.clipboardData.getData('text/plain')
        const left = pastedCredits(text)
        const used = pastedCreditUsage(text)
        if (left == null && used == null) return setPaste('invalid')
        setSample({ left, used, at: Date.now() / 1000 })
        setPaste('idle')
      }}/>
    {paste === 'invalid' && <small role="alert">{source.invalid}</small>}
  </>
}

function QuotaEntry({ row, now }: { row: QuotaRow; now: number }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language
  const source = quotaSourceCopy(locale)
  const [expired, failed, grant, topUp, checked] = (copy[locale] ?? copy.en).slice(10)
  const { channel, quota, windows } = row
  const tool = readOnlyAgents.find(agent => agent.key === row.device)
  const credit = tool && tool.key !== 'minimax' && !windows?.length ? tool.key : undefined
  const tokens = row.deviceTokens ?? row.tokens
  const [openFailed, setOpenFailed] = useState(false)
  const [refreshingGrok, setRefreshingGrok] = useState(false)
  const guide = tool && quotaGuide(locale)[tool.key]
  const isGrok = row.device === 'grokbuild'
  async function openSource() {
    setOpenFailed(false)
    try {
      if (isGrok) await invoke('open_report_agent', { id: 'grokbuild' })
      else if (credit) await openExternalUrl(creditPages[credit])
      else await invoke('open_report_agent', { id: 'minimax' })
    } catch { setOpenFailed(true) }
  }
  async function refreshGrok() {
    if (refreshingGrok) return
    setRefreshingGrok(true)
    try { await invoke('refresh_local_quota') } finally { setRefreshingGrok(false) }
  }
  const media = row.media && mediaText(row.media, t, '\n')
  const [result, setResult] = useState<Check>()
  // Don't carry a result across a channel reconfiguration.
  const previous = result?.channel
  const check = row.query && channel && previous && previous.id === channel.id
    && previous.apiKey === channel.apiKey && previous.baseUrl === channel.baseUrl
    && previous.billingAccountId === channel.billingAccountId ? result : undefined
  const pending = check && !check.failed && !check.values
  async function query() {
    if (!channel || !row.query || pending) return
    setResult({ channel })
    try {
      const values = await invoke<Balance[]>('get_deepseek_balance', { channelId: channel.id })
      if (!values?.length) throw new Error()
      const checked = Date.now()
      const seconds = Math.floor(checked / 1000)
      saveQuotaReadings(await balanceReadings(channel, values, seconds), seconds)
      setResult({ channel, values, checked })
    } catch {
      setResult({ channel, failed: true })
    }
  }

  function duration(minutes: number): string {
    const unit = minutes >= 1440 ? 'day' : minutes >= 60 ? 'hour' : 'minute'
    const divisor = unit === 'day' ? 1440 : unit === 'hour' ? 60 : 1
    const first = new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay: 'short' }).format(Math.floor(minutes / divisor))
    const rest = divisor === 1440 ? Math.floor(minutes % divisor / 60) * 60 : minutes % divisor
    return rest ? first + ' ' + duration(rest) : first
  }
  const when = (ms: number) => new Date(ms).toLocaleString(locale, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })
  const unit = quota?.unit && {
    credits: t('channelCard.creditUnit'), tokens: 'Token', requests: t('channelCard.requestUnit'),
    percent: '%', balance: row.manualUnit || channel?.currency || t('channelCard.balanceUnit'),
  }[quota.unit]
  const creditsOnly = !!row.creditUsage && windows?.length === 0
  const periods = windows?.length ? windows : [undefined]
  return <tbody>
    {periods.map((w, i) => {
      const remaining = w?.remaining ?? quota?.remaining
      const percent = w?.remaining ?? quota?.percent
      const ratio = w || quota?.unit === 'percent'
      const expiry = quota?.expired ? expired : row.relay?.expiresAt ? when(row.relay.expiresAt * 1000) : channel?.expiresAt || channel?.countdown
      return <tr key={i}>
        {!i && <th scope="rowgroup" rowSpan={periods.length}>
          {row.name}{(row.detail || row.accountNumber !== undefined) && <small>{accountLabel(row.detail ?? '', row.accountNumber, locale.startsWith('zh'), row.maskedName)}</small>}
          {w && <CreditUsageDetails usage={row.creditUsage} />}
          {row.cachedAt && <small>{locale.startsWith('zh') ? '上次读取' : 'Last seen'} {when(row.cachedAt * 1000)}</small>}
          {row.relay && <small>{relayLabel(row.relay, locale.startsWith('zh'))} · {when(row.relay.checked * 1000)}</small>}
        </th>}
        <td>{w ? duration(w.minutes) : check?.values || row.query ? t('channelCard.balanceUnit') : unit || (credit || creditsOnly ? t('channelCard.creditUnit') : '—')}</td>
        <td aria-live="polite">
          {check?.values ? check.values.map(value => <div className="quota-balance" key={value.currency}>
            <strong>{value.currency} {value.total}</strong>
            <small>{grant} {value.granted} · {topUp} {value.topUp}</small>
          </div>) : row.relay?.unlimited && !quota?.expired && remaining == null ? unlimitedLabel(row.relay.scope, locale.startsWith('zh'))
            : creditsOnly ? <CreditUsageDetails usage={row.creditUsage} />
            : credit ? <CreditBalance now={now} /> : remaining == null ? <span className="quota-muted">
            {row.issue === 'loading' ? t('common.loading') : row.issue ? quotaIssueText(locale, row.issue, row.device) : t('fees.noQuota')}
          </span> :
            <div className="quota-value">
              {percent != null && <progress aria-label={row.name + ' ' + t('fees.left')} value={percent} max={100} />}
              <strong>{remaining.toLocaleString(locale, { maximumFractionDigits: 8 })}{ratio ? '%' : ''}
                {!ratio && quota?.limit != null && quota.limit > 0 && <span className="quota-muted"> / {quota.limit.toLocaleString(locale)}</span>}
              </strong>
              {row.relay?.unlimited && !quota?.expired && <small>{unlimitedLabel(row.relay.scope, locale.startsWith('zh'))}</small>}
            </div>}
          {!row.windows && <CreditUsageDetails usage={row.creditUsage} />}
        </td>
        {!i && <td className="quota-today" rowSpan={periods.length} title={tokens?.toLocaleString(locale)}>
          {tokens == null ? media || '—' : <>
            {tokens.toLocaleString('en', { notation: 'compact', maximumFractionDigits: 2 })} Token
            {row.deviceTokens != null && <small>{t('usage.local')}</small>}
            {media && <small>{media}</small>}
          </>}
        </td>}
        <td className="quota-status">
          {w?.reset ? <>{when(w.reset * 1000)}<small>{t('channelCard.resetAfter', { time: duration(Math.ceil((w.reset - now) / 60)) })}</small></>
            : creditsOnly ? row.creditUsage?.resetsAt ? when(row.creditUsage.resetsAt * 1000) : '—'
            : row.query ? <>
              <button type="button" onClick={query} disabled={pending}>{pending ? t('common.loading') : t('gateway.viewBalance')}</button>
              {check?.failed && <small role="alert">{failed}</small>}
              {check?.checked && <small>{checked} {when(check.checked)}</small>}
            </> : !w && isGrok && isTauri ? <>
              <button type="button" className="quota-link" onClick={() => void openSource()}>
                {source.openApp} ↗
              </button>
              <button type="button" onClick={() => void refreshGrok()} disabled={refreshingGrok}>
                {refreshingGrok ? t('common.loading') : t('common.refresh')}
              </button>
              {openFailed && <small role="alert">{t('agents.failed')}</small>}
            </> : !w && guide && (credit || (isTauri && /Mac/.test(navigator.platform))) ? <>
              <button type="button" className="quota-link" onClick={openSource} title={credit ? undefined : guide}>
                {source[credit || 'openApp']} ↗
              </button>
              {openFailed && <small role="alert">{t('agents.failed')}</small>}
            </> : guide || expiry || '—'}
        </td>
      </tr>
    })}
  </tbody>
}

type Props = { allLogs: RequestLog[]; snapshot?: LocalChannels; channels: Channel[]; now: number; logs: RequestLog[]; failed?: boolean }

export function BillingOverview({ allLogs, snapshot, channels, now, logs, failed }: Props) {
  const { t, i18n } = useTranslation()
  const config = useBillingStore(s => s.config)
  const deductions = useMemo(() => apiDeductions(allLogs, config, Math.floor(now)), [allLogs, config, now])
  const rows = useMemo(() => quotaRows(snapshot, channels, logs, config, now, deductions), [snapshot, channels, logs, config, now, deductions])
  const [subscription, api, other, account, period, , reset, status, noSub, noAPI] = copy[i18n.language] ?? copy.en
  const devices = rows.filter(r => r.device && r.mode === 'unknown')
  const secondary = devices.filter(row => row.tokens == null && row.device !== 'grokbuild' && !readOnlyAgents.some(tool => tool.key === row.device))
  const local = quotaGuide(i18n.language)
  const source = quotaSourceCopy(i18n.language)
  const sections = [
    { title: subscription, items: rows.filter(r => r.mode === 'subscription'),
      empty: failed ? undefined : isTauri && !snapshot?.quota.checked ? t('common.loading') : noSub },
    { title: local.heading, items: devices.filter(row => !secondary.includes(row)) },
    { title: api, items: rows.filter(r => r.mode === 'api'), empty: noAPI },
    { title: other, items: rows.filter(r => !r.device && r.mode !== 'subscription' && r.mode !== 'api') },
  ]

  return <div className="quota-panel">
    {failed && <p role="alert">{t('agents.quotaReadFailed')}</p>}
    {sections.map(({ title, items, empty }) => !empty && !items.length && !(title === local.heading && secondary.length) ? null : <section key={title}>
      <h2>{title}</h2>
      {!items.length ? empty && <p>{empty}</p> :
        <table aria-label={title}>
          <thead><tr>
            <th scope="col">{account}</th>
            <th scope="col">{period}</th>
            <th scope="col">{t('fees.left')}</th>
            <th scope="col">{t('media.today')}</th>
            <th scope="col">{title === api ? status : title === local.heading ? local.view : reset}</th>
          </tr></thead>
          {items.map(row => <QuotaEntry key={row.id} row={row} now={now} />)}
        </table>}
      {title === local.heading && secondary.length > 0 && <details className="quota-detected">
        <summary>{t('agents.installed')} · {secondary.length} · {source.official}</summary>
        <small>{secondary.map(row => row.name).join('  ·  ')}</small>
      </details>}
    </section>)}
    {rows.length > 0 && <small>{t('usage.unknown')}</small>}
  </div>
}
