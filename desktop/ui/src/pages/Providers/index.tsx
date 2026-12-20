import CreditUsageDetails from '../../components/CreditUsageDetails'
import { accountLabel } from '../../lib/localChannels'
import { relayLabel, unlimitedLabel } from '../../lib/relayPlatforms.ts'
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
import { useSources } from '../../stores/sourceStore'
import { cycle, groupSubscriptions, quotaData } from '../Stats/quotaData'
import RelayDialog from './RelayDialog'
import Purchases from './Purchases'
import './providers.css'

type Edit = Pick<ComponentProps<typeof BillingEditor>, 'accountId' | 'provider'>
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
      <span>{rule.unit} {price.input} / {price.output}</span>
      <span>{zh ? '缓存读 / 写' : 'Cache read / write'} · {price.read} / {price.write}</span>
      <span>{zh ? '折算单价' : 'Effective'} · {rule.currency} {effectiveUnitPrice(price.input, rule)} / {effectiveUnitPrice(price.output, rule)}</span>
      <span>{zh ? '折算缓存读 / 写' : 'Effective cache'} · {effectiveUnitPrice(price.read, rule)} / {effectiveUnitPrice(price.write, rule)}</span>
    </div>)}
    {(rule.unit !== rule.currency || rule.paid !== rule.credited) && <div>{rule.credited} {rule.unit} = {rule.paid} {rule.currency}</div>}
  </details>
}

export default function Providers() {
  const { t, i18n } = useTranslation()
  const zh = i18n.language.startsWith('zh')
  const setPage = useAppStore(s => s.setPage)
  const allowed = useSources(s => !!s.data?.quota.enabled)
  const { ready, config, error, load } = useBillingStore()
  const channels = useGatewayStore(s => s.channels)
  const [relay, setRelay] = useState<{ account?: Account }>()
  const [edit, setEdit] = useState<Edit>()
  const [refreshing, setRefreshing] = useState(false)
  const [refreshError, setRefreshError] = useState(false)
  const [revision, setRevision] = useState(0)
  const usage = useUsageLogs(revision, true)
  const snapshot = allowed ? usage.localChannels : undefined
  const [savedAt, setSavedAt] = useState(() => Date.now() / 1000)
  const now = Math.max(savedAt, usage.observedAt, usage.receivedAt ?? 0)
  const subscriptions = groupSubscriptions(quotaData(snapshot, {}, now, channels, config, new Map()).rows)
  const periods = [...new Set(subscriptions.flat().map(w => w.minutes))].sort((a,b) => (a ?? 0) - (b ?? 0))
  const deductions = useMemo(() => apiDeductions(usage.logs, config, Math.floor(now)), [usage.logs, config, now])
  const apis = quotaRows(undefined, channels, [], config, now, deductions).filter(r => r.mode === 'api')
  const unit = (code?: string) => code === 'tokens' ? 'Token' : code === 'credits' ? t('channelCard.creditUnit')
    : code === 'requests' ? t('channelCard.requestUnit') : code === 'percent' ? '%' : code === 'balance' ? '' : code
  const detected = unlinkedApis(snapshot, config, now)
  const providerName = (id: string) => PROVIDERS.find(p => p.id === id.toLowerCase())?.name ?? id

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
      <button className="pv-button primary" onClick={() => setEdit({ provider: {} })}>
        <span className="material-symbols-outlined" aria-hidden="true">add</span>{zh ? '添加 API 供应商' : 'Add API provider'}
      </button>
    </div>
    <section>
      <div className="pv-heading">
        <h2>{zh ? '订阅额度' : 'Subscription quotas'}</h2>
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
            <td>{accountLabel(row.plan || '—', row.accountNumber, zh, row.maskedName)}<CreditUsageDetails usage={row.creditUsage} /></td>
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
    </section>
    <section>
      <div className="pv-heading"><h2>{zh ? 'API 额度与费率' : 'API quotas and rates'}</h2>
        {isTauri && <button className="pv-link" onClick={() => setRelay({})}>
          <span className="material-symbols-outlined" aria-hidden="true">sync</span>{zh ? '查询中转站额度' : 'Check relay quota'}
        </button>}
      </div>
      <p>{zh ? '中转站显示最近一次查询结果，手动额度按关联调用估算。单价按每百万 Token 展示，展开查看缓存与折算单价。' : 'Relay balances show the last check. Manual balances use linked calls. Expand for cache and effective prices per 1M tokens.'}</p>
      {deductions.size > 0 && usage.warnings.length > 0 && <p role="alert">{zh ? '部分调用记录未能读取，余额估算可能不完整。' : 'Missing usage records may affect balance estimates.'}</p>}
      {!apis.length && !detected.length ? <div className="pv-empty">{zh ? '还没有 API 供应商，可手动填写地址、额度和单价。' : 'Add an API provider to record its address, quota and rates.'}</div>
        : <div className="pv-table"><table><thead><tr>
          {(zh ? ['供应商 / API 地址', '剩余 / 总额度', '倍率', '单价 · 输入 / 输出', '操作'] : ['Provider / API URL', 'Left / total', 'Multiplier', 'Input / output', 'Action']).map(label => <th key={label}>{label}</th>)}
        </tr></thead><tbody>
          {apis.map(row => {
            const account = config.accounts.find(a => a.id === row.accountId)
            const url = account?.apiUrl ?? cleanApiAddress(row.channel?.baseUrl)
            const rule = account && effectiveRule(account, now)
            const deduction = account && deductions.get(account.id)
            const quota = row.quota
            const code = row.manualUnit ?? (quota?.unit === 'balance' ? row.channel?.currency : quota?.unit)
            return <tr key={row.id}>
              <th scope="row">{account?.name ?? row.name}{url && <small>{url}</small>}
                {allowed && row.relay && <small>{relayLabel(row.relay, zh)} · {stamp(row.relay.checked, i18n.language)}</small>}
                {account && !deduction?.counted && !row.channel && !config.assignments.some(a => a.accountId === account.id) &&
                  <small>{zh ? '未关联本机用量' : 'No usage linked'}</small>}</th>
              <td>{row.relay && !allowed ? (zh ? '未授权' : 'Access disabled') : quota?.expired ? (zh ? '已到期' : 'Expired')
                : row.relay?.unlimited ? unlimitedLabel(row.relay.scope, zh) : quota?.remaining == null ? '—' : <>{number(quota.remaining)}
                {quota.limit != null && ' / ' + number(quota.limit)} {unit(code)}</>}
                {(!row.relay || allowed) && <CreditUsageDetails usage={row.creditUsage} />}
                {allowed && !quota?.expired && row.relay?.accountRemaining != null &&
                  <small>{zh ? '账户余额' : 'Account balance'} {number(row.relay.accountRemaining)} {unit(code)}</small>}
                {deduction && (!row.creditUsage || deduction.skipped || usage.scanning || !usage.usageAllowed) && <small title={account?.apiQuotaFrom ? stamp(account.apiQuotaFrom - 1, i18n.language) : undefined}>
                  {!usage.usageAllowed ? (zh ? '未授权用量' : 'Usage disabled') : usage.scanning ? t('common.loading')
                    : row.creditUsage ? (zh ? '未计价 ' : 'Unpriced ') + deduction.skipped
                    : (zh ? '已扣 ' : 'Used ') + number(deduction.spent) + (deduction.skipped ? (zh ? ' · 未计价 ' : ' · Unpriced ') + deduction.skipped : '')}
                </small>}</td>
              <td>{rule && rule.kind !== 'debit' ? (rule.multiplier ?? '1') + '×' : '—'}</td>
              <td><Prices rule={rule}/></td>
              <td>{isTauri && account && <button className="pv-link" onClick={() => setRelay({ account })}>{zh ? '查询额度' : 'Check quota'}</button>}
                <button className="pv-link" onClick={() => setEdit({ accountId: account?.id,
                provider: { name: row.name, url, channelId: row.channel?.id } })}>{zh ? '编辑' : 'Edit'}</button></td>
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
    </section>
    <Purchases />
    {relay && <RelayDialog account={relay.account} close={() => { setRelay(undefined); setSavedAt(Date.now() / 1000) }} />}
    {edit && <BillingEditor {...edit} initialMode="api" onSaved={() => setSavedAt(Date.now() / 1000)} onClose={() => setEdit(undefined)} />}
  </div>
}
