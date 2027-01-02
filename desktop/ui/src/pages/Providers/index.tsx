import CreditUsageDetails from '../../components/CreditUsageDetails'
import { currentCodexCredits } from '../../lib/quotaResets'
import { accountLabel } from '../../lib/localChannels'
import { officialRelay, relayLabel, unlimitedLabel, type RelayPlatform } from '../../lib/relayPlatforms.ts'
import { useMemo, useState, type ComponentProps } from 'react'
import { useTranslation } from 'react-i18next'
import BillingEditor from '../../components/BillingEditor'
import { ProviderIcon } from '../../components/icons/ProviderIcons'
import { apiDeductions, effectiveRule, effectiveUnitPrice } from '../../lib/billing'
import type { Account, Rule } from '../../lib/billingTypes'
import { localUsageAgents } from '../../lib/usageMetrics'
import { PROVIDERS } from '../../lib/providerCatalog'
import { cleanApiAddress, unlinkedApis } from '../../lib/providerDetails'
import { quotaRows } from '../../lib/quota'
import { invoke, isTauri } from '../../lib/tauri'
import { useUsageLogs } from '../../lib/usage'
import { useAppStore } from '../../stores/appStore'
import { useBillingStore } from '../../stores/billingStore'
import { useGatewayStore } from '../../stores/gatewayStore'
import { canQueryRelay, useSources } from '../../stores/sourceStore'
import { cycle, groupSubscriptions, quotaData } from '../Stats/quotaData'
import RelayDialog from './RelayDialog'
import Purchases, { PurchaseDialog } from './Purchases'
import QuickBalance, { type Target } from './QuickBalance'
import { receiptGroups, paidTotals, officialApi } from '../../lib/apiFunding'
import './providers.css'

type Edit = Pick<ComponentProps<typeof BillingEditor>, 'accountId' | 'provider' | 'chooseProvider' | 'startOnRelays'>
const number = (value: number) => value.toLocaleString(undefined, { maximumFractionDigits: 8 })
const stamp = (time: number, locale: string) => new Date(time * 1000).toLocaleString(locale, {
  month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
})

function Prices({ rule }: { rule?: Rule }) {
  const zh = useTranslation().i18n.language.startsWith('zh')
  if (!rule) return <>—</>
  if (rule.kind === 'debit') return <>{zh ? '按扣费记录' : 'Debits only'}</>
  if (rule.kind === 'tokens') return <>{rule.currency} {effectiveUnitPrice('1', rule)} / {number(Number(rule.packSize))} Token</>
  const first = rule.prices[0]
  if (!first) return <>—</>
  return <details className="provider-prices">
    <summary>{rule.unit} {first.input} / {first.output}{rule.prices.length > 1 && ' +' + (rule.prices.length - 1)}</summary>
    {rule.prices.map(price => <div key={price.model}>
      <b>{price.model === '*' ? (zh ? '其他模型' : 'Fallback') : price.model}</b>
      <span>{rule.unit} / 1M Token · {price.input} / {price.output}</span>
      <span>{zh ? '缓存读 / 写' : 'Cache read / write'} · {price.read} / {price.write}</span>
      <span>{zh ? '折算单价' : 'Effective'} · {rule.currency} {effectiveUnitPrice(price.input, rule)} / {effectiveUnitPrice(price.output, rule)}</span>
      <span>{zh ? '折算缓存读 / 写' : 'Effective cache'} · {effectiveUnitPrice(price.read, rule)} / {effectiveUnitPrice(price.write, rule)}</span>
    </div>)}
    {(rule.unit !== rule.currency || rule.paid !== rule.credited) && <div>{rule.credited} {rule.unit} = {rule.paid} {rule.currency}</div>}
  </details>
}

function ClaudeQuota({ checked }: { checked?: number }) {
  const { t, i18n } = useTranslation()
  const [status, setStatus] = useState<'pending' | 'copied' | 'failed'>()
  const [manual, setManual] = useState('')
  async function copy() {
    setStatus('pending')
    setManual('')
    try {
      const command = await invoke<string>('claude_quota_command')
      if (!command) return setStatus('failed')
      try {
        await navigator.clipboard.writeText(command)
        setStatus('copied')
      } catch {
        setManual(command)
        setStatus(undefined)
      }
    } catch { setStatus('failed') }
  }
  return <details className="pv-claude">
    <summary>{checked ? t('settings.claudeSeen', { time: stamp(checked, i18n.language) }) : t('settings.claudeConnect')}</summary>
    <div>
      <p>{t('settings.claudeHow')}</p>
      <button type="button" className="pv-button" disabled={status === 'pending'} onClick={() => void copy()}>
        <span className="material-symbols-outlined" aria-hidden="true">content_copy</span>{t('settings.claudeCopy')}
      </button>
    </div>
    <span role={status === 'failed' ? 'alert' : 'status'}>
      {status === 'copied' && t('settings.claudeCopied')}
      {status === 'failed' && t('settings.claudeFailed')}
      {manual && <>{t('settings.claudeCopyManual')}<code>{manual}</code></>}
    </span>
  </details>
}

export default function Providers() {
  const { t, i18n } = useTranslation()
  const zh = i18n.language.startsWith('zh')
  const setPage = useAppStore(s => s.setPage)
  const sources = useSources(s => s.data)
  const allowed = !!sources?.quota.enabled
  const { ready, config, error, load } = useBillingStore()
  const channels = useGatewayStore(s => s.channels)
  const [relay, setRelay] = useState<{ account?: Account; platform: RelayPlatform | 'auto' }>()
  const [edit, setEdit] = useState<Edit>()
  const [refreshing, setRefreshing] = useState(false)
  const [refreshError, setRefreshError] = useState(false)
  const [revision, setRevision] = useState(0)
  const usage = useUsageLogs(revision, true)
  const snapshot = allowed ? usage.localChannels : undefined
  const [savedAt, setSavedAt] = useState(() => Date.now() / 1000)
  const now = Math.max(savedAt, usage.observedAt, usage.receivedAt ?? 0)
  const credits = currentCodexCredits(snapshot, now)
  const subscriptions = groupSubscriptions(quotaData(snapshot, {}, now, channels, config, new Map()).rows)
  const periods = [...new Set(subscriptions.flat().filter(w => w.minutes || !w.creditUsage || w.current != null).map(w => w.minutes))].sort((a,b) => (a ?? 0) - (b ?? 0))
  const deductions = useMemo(() => apiDeductions(usage.logs, config, Math.floor(now)), [usage.logs, config, now])
  const apis = quotaRows(undefined, channels, [], config, now, deductions).filter(r => r.mode === 'api')
  const unit = (code?: string) => code === 'tokens' ? 'Token' : code === 'credits' ? t('channelCard.creditUnit')
    : code === 'requests' ? t('channelCard.requestUnit') : code === 'percent' ? '%' : code === 'balance' ? '' : code
  const detected = unlinkedApis(snapshot, config, now)
  const providerName = (id: string) => PROVIDERS.find(p => p.id === id.toLowerCase())?.name ?? id

  const [ledger, setLedger] = useState<{ provider?: string }>()
  const [quick, setQuick] = useState<Target | 'aliyun'>()
  const [receipt, setReceipt] = useState<{ edit: 'add' | 'import' | 'fetch'; provider?: string }>()
  const receipts = config.purchases ?? []
  const groups = receiptGroups(receipts, config.accounts)
  const byName = (name: string) => groups.get(name.trim().toLowerCase()) ?? []
  const known = new Set(apis.map(row => (config.accounts.find(a => a.id === row.accountId)?.name ?? row.name).trim().toLowerCase()))
  const other = [...groups.keys()].filter(key => !known.has(key))
  function quickTarget(row: typeof apis[number]): Target | undefined {
    const account = config.accounts.find(a => a.id === row.accountId)
    const url = account?.apiUrl ?? cleanApiAddress(row.channel?.baseUrl)
    if (account?.relay || account?.relayPlatform || (account && officialRelay(url ?? ''))) return
    return {
      api: isTauri && officialApi(url) || undefined, name: account?.name ?? row.name, url,
      accountId: account?.id, channelId: row.channel?.id, current: row.quota?.remaining,
    }
  }
  const targets = apis.map(quickTarget)
  function paid(name: string) {
    const rows = byName(name)
    return <button className="pv-link pv-paid" onClick={() => rows.length ? setLedger({ provider: name }) : setReceipt({ edit: 'add', provider: name })}>
      {rows.length ? paidTotals(rows).join(' / ') : zh ? '+ 记一笔' : '+ Add payment'}
      {!!rows.length && <small>{rows.length} {zh ? '笔' : 'payments'} ›</small>}
    </button>
  }

  async function refresh() {
    setRefreshing(true)
    setRefreshError(false)
    try {
      await invoke('refresh_local_quota')
    } catch { setRefreshError(true) }
    finally {
      setRevision(v => v + 1)
      setRefreshing(false)
    }
  }
  if (!ready) return <div className="providers-page">{error
    ? <button className="pv-button" onClick={() => void load()}>{t('usage.read_error')} · {t('common.refresh')}</button>
    : t('common.loading')}</div>

  return <div className="providers-page">
    <div className="pv-heading">
      <h1>{t('nav.providers')}</h1>
    </div>
    <section>
      <div className="pv-heading">
        <h2>{zh ? '订阅额度' : 'Subscription quotas'}</h2>
        {allowed && <button className="pv-link" style={{ marginInlineStart: 'auto' }} onClick={() => {
          useAppStore.getState().setSettingsSection('notifications')
          setPage('settings')
        }}>
          <span className="material-symbols-outlined" aria-hidden="true">notifications</span>
          {t('settings.resetGroup')}
        </button>}
        {allowed && isTauri && <button className="pv-link" disabled={refreshing} onClick={() => void refresh()}>
          <span className="material-symbols-outlined" aria-hidden="true">refresh</span>
          {refreshing ? t('common.loading') : t('common.refresh')}
        </button>}
        {!allowed && <button className="pv-link" onClick={() => setPage('sources')}>{t('nav.sources')} ↗</button>}
      </div>
      {(refreshError || usage.quotaFailed) && <p role="alert">{zh ? '额度刷新失败，请稍后重试。' : 'Quota refresh failed. Try again later.'}</p>}
      {!allowed && <p>{zh ? '授权「订阅额度与 API 余额」后可读取当前套餐。' : 'Enable quota access to read active plans.'}</p>}
      {!subscriptions.length ? <div className="pv-empty">{allowed && isTauri && (!snapshot || !snapshot.quota.checked) && !usage.quotaFailed
        ? t('common.loading') : zh ? '暂无可显示的订阅额度' : 'No subscription quotas available'}</div>
        : <div className="pv-table pv-plans"><table><thead><tr>
          <th>{zh ? '供应商 / 应用' : 'Provider / App'}</th><th>{zh ? '套餐' : 'Plan'}</th>
          {periods.map(period => <th key={period ?? 'other'}>
            {period ? cycle(period, zh) + ' · ' : ''}{zh ? '剩余额度' : 'Remaining'}
          </th>)}
        </tr></thead><tbody>{subscriptions.map(windows => {
          const row = windows[0]
          const icon = row.id.split(/[:@]/)[0]
          return <tr key={row.id}>
            <th scope="row"><div className="pv-brand">
              {['codex','minimax','mmx','claude'].includes(icon) && <ProviderIcon providerId={icon === 'codex' ? 'openai' : icon === 'claude' ? 'anthropic' : 'minimax'} size={18}/>}
              {row.name}</div></th>
            <td>{accountLabel(row.plan || '—', row.accountNumber, zh, row.maskedName)}<CreditUsageDetails usage={row.creditUsage} />
              {credits && credits.availableCount > 0 && row.id.startsWith('codex@' + credits.number + '-') &&
                <small>{t('settings.resetCreditCount', { amount: credits.availableCount })}
                  {credits.nextExpiry && ' · ' + t('settings.resetCreditFirst', { time: stamp(credits.nextExpiry, i18n.language) })}
                </small>}
            </td>
            {periods.map(period => {
              const w = windows.find(item => item.minutes === period)
              if (!w) return <td key={period ?? 'other'}>—</td>
              const reset = w.reset ?? w.expires
              return <td key={period ?? 'other'}>
                <div className="pv-level">
                  {w.percent != null && <progress value={w.percent} max={100} aria-label={[accountLabel(row.name, row.accountNumber, zh, row.maskedName), period && cycle(period, zh)].filter(Boolean).join(' ')} />}
                  {w.current == null ? (zh ? '未获取' : 'Unavailable') : number(w.current) + (w.unit === '%' ? '%' : ' ' + unit(w.unit))}
                </div>
                {w.status === 'last' && w.checked && <small>{zh ? '上次读取' : 'Last seen'} {stamp(w.checked, i18n.language)}</small>}
                {reset && <small>{w.reset ? (zh ? '重置' : 'Resets') : (zh ? '到期' : 'Expires')} {stamp(reset, i18n.language)}</small>}
              </td>
            })}
          </tr>
        })}</tbody></table></div>}
      {allowed && isTauri && <ClaudeQuota checked={snapshot?.quota.accounts?.find(a =>
        a.id === 'claude' && a.current && a.windows.length)?.checked} />}
    </section>
    <section>
      <div className="pv-heading">
        <h2>{zh ? 'API 充值' : 'API funding'}</h2>
        <div className="pv-heading">
          <button className="pv-button" onClick={() => setReceipt({ edit: 'import' })}>{zh ? '导入账单' : 'Import CSV'}</button>
          <button className="pv-button primary" onClick={() => { setLedger(undefined); setEdit({ chooseProvider: true, provider: {} }) }}>
            <span className="material-symbols-outlined" aria-hidden="true">add</span>{zh ? '添加 API 供应商' : 'Add API provider'}
          </button>
        </div>
      </div>
      <div className="pv-switch">
        <button aria-pressed={!ledger} onClick={() => setLedger(undefined)}>{zh ? '余额与费率' : 'Balances and rates'}</button>
        <button aria-pressed={!!ledger} onClick={() => setLedger({})}>{zh ? '充值账单' : 'Payments'} · {receipts.length}</button>
      </div>
      {ledger ? <Purchases key={ledger.provider ?? ''} provider={ledger.provider}
        rows={ledger.provider ? byName(ledger.provider) : receipts} clear={() => setLedger({})}/> : <>
      {deductions.size > 0 && usage.warnings.some(code => code !== 'grokbuild_time') && <p role="alert">{zh ? '部分调用记录未能读取，余额估算可能不完整。' : 'Missing usage records may affect balance estimates.'}</p>}
      {!apis.length && !detected.length && !other.length ? <div className="pv-empty">{zh ? '还没有 API 供应商，可手动填写地址、额度和单价。' : 'Add an API provider to record its address, quota and rates.'}</div>
        : <div className="pv-table"><table><thead><tr>
          {(zh ? ['供应商 / API 地址', '剩余 / 总额度', '累计实付', '费率 · 输入 / 输出', '操作'] : ['Provider / API URL', 'Left / total', 'Total paid', 'Input / output', 'Action']).map(label => <th key={label}>{label}</th>)}
        </tr></thead><tbody>
          {apis.map((row, index) => {
            const account = config.accounts.find(a => a.id === row.accountId)
            const url = account?.apiUrl ?? cleanApiAddress(row.channel?.baseUrl)
            const target = targets[index]
            const official = target?.api
            const platform = account?.relay?.platform ?? account?.relayPlatform ?? officialRelay(url ?? '')
            const aliyun = !platform && /^https:\/\/dashscope\.aliyuncs\.com(\/|$)/.test(url ?? '')
            const name = account?.name ?? row.name
            const rule = account && effectiveRule(account, now)
            const deduction = account && deductions.get(account.id)
            const quota = row.quota
            const relayAllowed = row.relay && canQueryRelay(sources,row.relay.platform)
            const code = row.manualUnit ?? (quota?.unit === 'balance' ? row.channel?.currency : quota?.unit)
            return <tr key={row.id}>
              <th scope="row">{name}{url && <small>{url}</small>}
                {relayAllowed && row.relay && <small>{relayLabel(row.relay, zh)} · {stamp(row.relay.checked, i18n.language)}</small>}
                {account && !deduction?.counted && !row.channel && !config.assignments.some(a => a.accountId === account.id) &&
                  <small>{zh ? '未关联本机用量' : 'No usage linked'}</small>}</th>
              <td>{row.relay && !relayAllowed ? (zh ? '未授权' : 'Access disabled') : quota?.expired ? (zh ? '已到期' : 'Expired')
                : row.relay?.unlimited ? unlimitedLabel(row.relay.scope, zh) : quota?.remaining == null ? '—' : <>{number(quota.remaining)}
                {quota.limit != null && ' / ' + number(quota.limit)} {unit(code)}</>}
                {(!row.relay || relayAllowed) && <CreditUsageDetails usage={row.creditUsage} />}
                {relayAllowed && !quota?.expired && row.relay?.accountRemaining != null &&
                  <small>{zh ? '账户余额' : 'Account balance'} {number(row.relay.accountRemaining)} {unit(code)}</small>}
                {deduction && (!row.creditUsage || deduction.skipped || usage.scanning || !usage.usageAllowed) && <small title={account?.apiQuotaFrom ? stamp(account.apiQuotaFrom - 1, i18n.language) : undefined}>
                  {!usage.usageAllowed ? (zh ? '未授权用量' : 'Usage disabled') : usage.scanning ? t('common.loading')
                    : row.creditUsage ? (zh ? '未计价 ' : 'Unpriced ') + deduction.skipped
                    : (zh ? '已扣 ' : 'Used ') + number(deduction.spent) + (deduction.skipped ? (zh ? ' · 未计价 ' : ' · Unpriced ') + deduction.skipped : '')}
                </small>}</td>
              <td>{paid(name)}</td>
              <td><Prices rule={rule}/>{rule && rule.kind !== 'debit' && <small>{zh ? '倍率' : 'Multiplier'} {rule.multiplier ?? '1'}×</small>}</td>
              <td>{target && <button className="pv-link" onClick={() => setQuick(target)}>
                  {official ? (zh ? '查余额' : 'Check balance') : (zh ? '填额度' : 'Set quota')}
                </button>}
                {isTauri && aliyun && <button className="pv-link" onClick={() => setQuick('aliyun')}>{zh ? '查云账户' : 'Cloud balance'}</button>}
                {account && platform && <button className="pv-link" onClick={() => setRelay({ account, platform })}>{zh ? '更新额度' : 'Update quota'}</button>}
                <button className="pv-link" onClick={() => setEdit({ accountId: account?.id,
                provider: { name, url, channelId: row.channel?.id } })}>{zh ? '编辑' : 'Edit'}</button></td>
            </tr>
          })}
          {other.map(key => {
            const name = config.accounts.find(a => a.name.toLowerCase() === key)?.name ?? groups.get(key)![0].provider
            return <tr key={'receipt-' + key}>
              <th scope="row">{name}<small>{zh ? '来自账单' : 'From receipts'}</small></th>
              <td>—</td><td>{paid(name)}</td><td>—</td>
              <td><button className="pv-link" onClick={() => setQuick({ name })}>{zh ? '填额度' : 'Set quota'}</button>
                <button className="pv-link" onClick={() => setEdit({ provider: { name } })}>{zh ? '补充费率' : 'Add rates'}</button></td>
            </tr>
          })}
          {detected.map(ch => <tr key={ch.agentType + ch.provider}>
            <th scope="row">{providerName(ch.provider)}<small>{localUsageAgents[ch.agentType] ?? ch.agentType} · {zh ? '本机识别' : 'Detected'}</small></th>
            <td>—</td><td>—</td><td>—</td>
            <td><button className="pv-link" onClick={() => setEdit({ provider: {
              name: providerName(ch.provider), agent: ch.agentType, vendor: ch.provider,
            } })}>{zh ? '补充费率' : 'Add rates'}</button></td>
          </tr>)}
        </tbody></table></div>}
      </>}
    </section>
    {quick && <QuickBalance target={quick} zh={zh} close={() => setQuick(undefined)}
      orders={() => { setQuick(undefined); setReceipt({ edit: 'fetch' }) }}
      saved={() => { setQuick(undefined); setSavedAt(Date.now() / 1000) }}/>}
    {receipt && <PurchaseDialog {...receipt} close={saved => {
      setReceipt(undefined)
      if (saved && receipt.edit !== 'add') setLedger({})
    }}/>}
    {relay && <RelayDialog {...relay} back={relay.account ? undefined : () => {
      setRelay(undefined)
      setEdit({ chooseProvider: true, startOnRelays: true, provider: {} })
    }} close={() => { setRelay(undefined); setSavedAt(Date.now() / 1000) }} />}
    {edit && <BillingEditor {...edit} onRelay={platform => { setEdit(undefined); setRelay({ platform }) }} initialMode="api" onSaved={() => setSavedAt(Date.now() / 1000)} onClose={() => setEdit(undefined)} />}
  </div>
}
