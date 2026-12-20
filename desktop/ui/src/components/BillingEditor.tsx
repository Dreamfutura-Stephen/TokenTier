import { useId, useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { useBillingStore } from '../stores/billingStore'
import { isValidRule, resolveBilling, summarizeBilling } from '../lib/billing'
import type { Account, Assignment, BillingConfig, Price, Rule } from '../lib/billingTypes'
import { useUsageLogs, type RequestLog } from '../lib/usage'
import { localUsageAgents } from '../lib/usageMetrics'
import { billingEditorCopy } from './billingEditorCopy'
import { apiQuotaDraft, apiQuotaUnits, parseApiQuota } from './ApiQuotaValue'
import { cleanApiAddress } from '../lib/providerDetails'
import { subscriptionPlans } from '../lib/subscriptionRules'
import { PROVIDERS } from '../lib/providerCatalog'
import { officialApi } from '../lib/apiFunding'
import { isTauri } from '../lib/tauri'
import OfficialBalance, { type Balance } from './OfficialBalance'
import ProviderPicker from './ProviderPicker'
import CloudBalance from './CloudBalance'
import { useSources } from '../stores/sourceStore'
import './BillingEditor.css'

type Props = {
  chooseProvider?: boolean
  startOnRelays?: boolean
  onRelay?: (platform: import('../lib/relayPlatforms').RelayPlatform | 'auto') => void
  onClose: () => void
  accountId?: string
  onSaved?: (account: Account) => void
  eventId?: string
  initialMode?: Account['mode']
  provider?: { unit?: string; name?: string; url?: string; agent?: string; vendor?: string; channelId?: number }
}

// Some desktop webviews do not expose crypto.randomUUID on custom origins.
const uniqueId = () => Array.from(crypto.getRandomValues(new Uint32Array(4)), n => n.toString(16).padStart(8, '0')).join('')
const currencies = ['CNY', 'USD', 'EUR', 'HKD', 'GBP', 'JPY', 'TWD', 'KRW', 'CAD', 'AUD', 'SGD']
const emptyPrice = { model: '*', input: '', output: '', read: '', write: '' }
const blankRule: Rule = {
  from: 0, currency: 'CNY', unit: 'USD', paid: '', credited: '1', kind: 'tokens',
  packSize: '1000000', prices: [emptyPrice],
}

function inputTime(seconds: number) {
  const date = new Date(seconds * 1000)
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
}

const displayTime = (seconds: number) => new Date(seconds * 1000).toLocaleString()
const currentTime = () => Math.floor(Date.now() / 1000)
const unixTime = (value: string) => new Date(value).getTime() / 1000

function rateLabel(rule: Rule) {
  const ratio = Number(rule.paid) / Number(rule.credited)
  if (!Number.isFinite(ratio) || ratio <= 0) return '—'
  return '1 ' + rule.unit + ' ≈ ' + ratio.toLocaleString(undefined, { maximumSignificantDigits: 8 }) + ' ' + rule.currency
}

function Currency({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  return <select value={value} onChange={e => onChange(e.target.value)}>
    {currencies.map(code => <option key={code}>{code}</option>)}
  </select>
}

function PriceEditor({ rule, setRule, models }: { rule: Rule; setRule: (rule: Rule) => void; models: string[] }) {
  const { t, i18n } = useTranslation()
  const c = billingEditorCopy(i18n.language)
  const zh = i18n.language.startsWith('zh')
  const [advanced, setAdvanced] = useState(rule.currency !== rule.unit || rule.credited !== '1' || rule.paid !== '1')
  const [recharge, setRecharge] = useState(rule.credited !== '1')
  const update = (change: Partial<Rule>) => setRule({ ...rule, ...change })
  const updatePrice = (i: number, change: Partial<Price>) => update({
    prices: rule.prices.map((p, index) => index === i ? { ...p, ...change } : p),
  })
  const fields = { input: t('usage.uncached'), output: t('workbench.outputToken'), read: t('usage.cacheRead'), write: t('usage.cacheWrite') }
  return <>
    <div className="be-fields">
      <label>{c('currency')}<Currency value={rule.currency} onChange={currency => update(advanced ? { currency } : { currency, unit: currency })} /></label>
      {rule.kind !== 'debit' && <label>{zh ? '计费倍率' : 'Multiplier'}
        <input required inputMode="decimal" value={rule.multiplier ?? '1'} maxLength={48} onChange={e => update({ multiplier: e.target.value })} />
      </label>}
      <label className="be-check"><input type="checkbox" checked={advanced} onChange={e => {
        setAdvanced(e.target.checked)
        if (!e.target.checked) {
          setRecharge(false)
          update({ unit: rule.currency, paid: '1', credited: '1' })
        }
      }}/>{zh ? '自定义充值换算' : 'Custom conversion'}</label>
    </div>
    {advanced && <><div className="be-fields">
      <label>{c('unit')}<input required list="be-units" value={rule.unit} maxLength={32} onChange={e => update({ unit: e.target.value })} /></label>
      <datalist id="be-units">{['USD', 'CNY', c('credits')].map(unit => <option value={unit} key={unit} />)}</datalist>
      <label>{c('conversion')}<select value={recharge ? 'recharge' : 'direct'} onChange={e => {
        setRecharge(e.target.value === 'recharge')
        update({ paid: '', credited: e.target.value === 'direct' ? '1' : '' })
      }}><option value="direct">{c('direct')}</option><option value="recharge">{c('recharge')}</option></select></label>
    </div>
    <div className="be-fields">
      <label>{recharge ? c('paid') + ' · ' + rule.currency : rule.currency + ' / 1 ' + rule.unit}
        <input required inputMode="decimal" value={rule.paid} onChange={e => update({ paid: e.target.value })} />
      </label>
      {recharge && <label>{c('credited')}<input required inputMode="decimal" value={rule.credited} onChange={e => update({ credited: e.target.value })} /></label>}
      <output>{rateLabel(rule)}</output>
    </div></>}
    <div className="be-fields">
      <label>{c('kind')}<select value={rule.kind} onChange={e => update({ kind: e.target.value as Rule['kind'] })}>
        {(['tokens', 'model', 'debit'] as const).map(key => <option key={key} value={key}>{c(key)}</option>)}
      </select></label>
      {rule.kind === 'tokens' && <label>{c('size')} · 1 {rule.unit}<input required inputMode="numeric" value={rule.packSize} onChange={e => update({ packSize: e.target.value })} /></label>}
    </div>
    {rule.kind === 'debit' && <p>{c('debitHint')}</p>}
    {rule.kind === 'model' && <>
      <p>{c('prices')} · {rule.unit}</p>
      <datalist id="be-models">{models.map(model => <option key={model} value={model} />)}</datalist>
      {rule.prices.map((price, i) => <div className="be-prices" key={i}>
        <label>{t('workbench.model')}<input list="be-models" required value={price.model} onChange={e => updatePrice(i, { model: e.target.value })} /></label>
        {(Object.keys(fields) as (keyof typeof fields)[]).map(k => <label key={k}>{fields[k]}<input required inputMode="decimal" value={price[k]} onChange={e => updatePrice(i, { [k]: e.target.value })} /></label>)}
        <button type="button" disabled={rule.prices.length < 2} title={t('common.delete')} onClick={() => update({ prices: rule.prices.filter((_, index) => i !== index) })}>−</button>
      </div>)}
      <button className="be-inline" type="button" onClick={() => update({ prices: [...rule.prices, { ...emptyPrice, model: '' }] })}>+ {t('common.add')}</button>
    </>}
  </>
}

function Preview({ before, after, logs }: { before: BillingConfig; after: BillingConfig; logs: RequestLog[] }) {
  const { i18n } = useTranslation()
  const c = billingEditorCopy(i18n.language)
  const { count, conflicts, summaries } = useMemo(() => {
    const changed = logs.filter(log => {
      const a = resolveBilling(log, before)
      const b = resolveBilling(log, after)
      return a.account?.id !== b.account?.id || a.rule !== b.rule || a.conflict !== b.conflict ||
        (log.eventId && before.assignments.find(item => item.eventId === log.eventId) !== after.assignments.find(item => item.eventId === log.eventId))
    })
    return {
      count: changed.length,
      conflicts: changed.filter(log => resolveBilling(log, after).conflict).length,
      summaries: [before, after].map(config => summarizeBilling(changed, config)),
    }
  }, [before, after, logs])
  return <section className="be-review" aria-live="polite">
    <strong>{c('affected')} · {count.toLocaleString()}</strong>
    {conflicts > 0 && <p role="alert">{c('conflicts')} · {conflicts}</p>}
    {summaries.map((s, i) => <div key={i}>
      <span>{i ? c('after') : c('before')}</span>
      <b>{Object.entries(s.amounts).map(([unit, amount]) => unit + ' ' + amount).join(' + ') || '—'}</b>
      <span>API {c('priced')} {s.priced}/{s.apiCount}</span>
    </div>)}
  </section>
}

type FormProps = Props & { account?: Account; logs: RequestLog[] }

function balanceDraft(quota: ReturnType<typeof apiQuotaDraft>, { currency, total }: Balance) {
  const limit = quota.unit === currency && Number(quota.limit) >= Number(total) ? quota.limit : ''
  return { unit: currency, remaining: total, limit }
}

function EditorForm({ account, logs, initialMode, onSaved, onClose, eventId, provider: preset }: FormProps) {
  const { t, i18n } = useTranslation()
  const c = billingEditorCopy(i18n.language)
  const { config, save } = useBillingStore()
  const zh = i18n.language.startsWith('zh')
  const [name, setName] = useState(account?.name ?? preset?.name ?? '')
  const [address, setAddress] = useState(account?.apiUrl ?? preset?.url ?? '')
  const [recalibrate, setRecalibrate] = useState(false)
  const [quota, setQuota] = useState(() => {
    const draft = apiQuotaDraft(account?.apiQuota)
    if (!account && preset?.unit) draft.unit = preset.unit
    return draft
  })
  const units: Record<string, string> = { tokens: 'Token', requests: t('channelCard.requestUnit'), credits: t('channelCard.creditUnit') }
  const [mode, setMode] = useState(account?.mode ?? initialMode ?? 'api')
  const [monthly, setMonthly] = useState(account?.monthly ?? '')
  const [currency, setCurrency] = useState(account?.currency ?? 'CNY')
  const planOptions = useId()
  const [plan, setPlan] = useState(account?.plan ?? '')
  const [now] = useState(currentTime)
  const event = eventId ? logs.find(log => log.eventId === eventId) : undefined
  const activeRule = account?.rules.filter(r => r.from <= (event?.timestampSecs ?? now)).sort((a, b) => b.from - a.from)[0]
  const [rule, setRule] = useState<Rule>(activeRule ?? account?.rules.at(-1) ?? (preset ? {
    ...blankRule, kind: 'model', unit: preset.unit ?? 'CNY', currency: preset.unit ?? 'CNY', paid: '1',
  } : blankRule))
  const [pricing, setPricing] = useState(!activeRule && !preset)
  const api = isTauri && !account?.relayPlatform && officialApi(address)
  const cloud = isTauri && !account?.relayPlatform && /^https:\/\/dashscope\.aliyuncs\.com(\/|$)/.test(address)
  const allowed = useSources(s => s.data?.quota.enabled)
  const [method, setMethod] = useState<'manual' | 'query'>(api && !account ? 'query' : 'manual')
  const querying = !!preset && !account?.relay && (api || cloud) && method === 'query'
  const [agent, setAgent] = useState(preset?.agent ?? '-')
  const [provider, setProvider] = useState(preset?.vendor ?? '')
  const [historical, setHistorical] = useState(false)
  const [from, setFrom] = useState(() => inputTime(now - 6 * 86400).slice(0, 10) + 'T00:00')
  const [until, setUntil] = useState('')
  const [debit, setDebit] = useState(config.assignments.find(a => eventId && a.eventId === eventId && a.accountId === account?.id)?.debit ?? '')
  const [removed, setRemoved] = useState<string[]>([])
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [pending, setPending] = useState<{ account: Account; config: BillingConfig } | null>(null)
  const models = useMemo(() => Array.from(new Set(logs.map(log => log.model))).sort(), [logs])
  const links = config.assignments.filter(binding => account && binding.accountId === account.id)
  const addingLink = agent !== '-' && !eventId
  const updatingRate = mode === 'api' && pricing
  const timed = addingLink || updatingRate
  const begin = historical && timed ? unixTime(from) : now
  const rate = updatingRate ? rule : activeRule

  function prepare(e: FormEvent) {
    e.preventDefault()
    if (querying) return
    setError('')
    if (!name.trim() || (eventId && !event) || !Number.isSafeInteger(begin) || begin > now || begin < 0 ||
      (addingLink && until && !(unixTime(until) > begin)) ||
      (mode === 'subscription' && monthly && !/^\d+(\.\d+)?$/.test(monthly)) ||
      (mode === 'api' && eventId && debit && !/^\d+(\.\d+)?$/.test(debit))) return setError(c('invalid'))
    if (config.accounts.some(a => a.id !== account?.id && a.name.trim().toLowerCase() === name.trim().toLowerCase())) return setError(c('duplicate'))

    const id = account?.id ?? uniqueId()
    const rules = account?.rules ?? []
    const start = event?.timestampSecs ?? (historical && timed ? begin : currentTime())
    if (addingLink && until && unixTime(until) <= start) return setError(c('invalid'))
    const nextRule = { ...rule, from: start, unit: rule.unit.trim(), multiplier: rule.kind === 'debit' ? undefined : rule.multiplier }
    if (updatingRate && !isValidRule(nextRule)) return setError(zh ? '请检查计价规则。倍率与换算比例须大于零，单价不能为负，模型名不能重复。' : c('invalid'))
    const apiUrl = cleanApiAddress(address)
    if (mode === 'api' && address.trim() && !apiUrl) return setError(zh
      ? '请填写 HTTP 或 HTTPS 地址，勿包含账号、密码、查询参数或密钥。'
      : 'Enter an HTTP(S) address without credentials, query or fragment.')
    const apiQuota = mode === 'api' && (quota.remaining.trim() || quota.limit.trim()) ? parseApiQuota(quota) : undefined
    if (typeof apiQuota === 'string') return setError(zh ? '请检查剩余额度和总额。总额须大于零且不低于剩余额度，次数、积分和 Token 需填整数。' : 'Check the balance and total. Counts must be whole numbers. Total must be positive and cover the balance.')
    const updated: Account = {
      ...account,
      ...(mode === 'api' && { apiUrl, apiQuota, channelId: account?.channelId ?? preset?.channelId }),
      id, name: name.trim(), mode,
      rules: updatingRate ? [...rules.filter(r => r.from !== start), nextRule].sort((a,b) => a.from - b.from) : rules,
      ...(mode === 'subscription' && { monthly, currency, plan: plan.trim() }),
    }
    const accounts = [...config.accounts.filter(a => a.id !== id), updated]
    const assignments = config.assignments.filter(a => !removed.includes(a.id) && (!eventId || a.eventId !== eventId))
    if (addingLink || eventId) {
      const binding: Assignment = {
        id: uniqueId(), accountId: id, agentType: eventId ? '' : agent, from: start,
        ...(eventId ? { eventId } : { provider: provider.trim() || undefined, until: until ? unixTime(until) : undefined }),
      }
      if (event?.debit == null && event?.billedAmount == null && eventId && mode === 'api' && debit && rate) {
        binding.debit = debit
        binding.debitUnit = rate.unit.trim()
      }
      assignments.push(binding)
    }
    setPending({ account: updated, config: { ...config, accounts, assignments } })
  }

  async function commit() {
    if (!pending || saving) return
    setSaving(true)
    try {
      const next = pending.account
      const reset = recalibrate || account?.apiQuota?.remaining !== next.apiQuota?.remaining ||
        account?.apiQuota?.unit !== next.apiQuota?.unit || account?.apiQuotaFrom == null
      const saved = { ...next, apiQuotaFrom: !next.apiQuota ? undefined : reset ? currentTime() + 1 : account?.apiQuotaFrom }
      await save({ ...pending.config, accounts: pending.config.accounts.map(a => a.id === saved.id ? saved : a) })
      onSaved?.(saved)
      onClose()
    } catch {
      setError(c('failed'))
      setSaving(false)
    }
  }

  return <form onSubmit={prepare} onChange={() => { setPending(null); setError('') }} autoComplete="off">
    <div className="be-body">
      <div className="be-fields">
        <label>{preset ? (zh ? '供应商名称' : 'Provider name') : c('name')}<input value={name} onChange={e => setName(e.target.value)} required maxLength={80} /></label>
        {preset ? <label>{zh ? 'API 地址（选填）' : 'API URL (optional)'}
          <input type="url" readOnly={!!account?.relay} list="provider-addresses" placeholder="https://api.example.com/v1" value={address} maxLength={500} onChange={e => setAddress(e.target.value)} />
          <datalist id="provider-addresses">{PROVIDERS.filter(p => !p.baseUrl.includes('{')).map(p => <option key={p.id} value={p.baseUrl}>{p.name}</option>)}</datalist>
        </label> : <label>{c('mode')}<select value={mode} disabled={!!account} onChange={e => setMode(e.target.value as Account['mode'])}>
          {(['subscription', 'api', 'trial', 'local'] as const).map(k => <option key={k} value={k}>{k === 'api' ? 'API' : c(k)}</option>)}
        </select></label>}
      </div>
      {preset && account?.relay && <p>{zh ? '余额来自中转站。可在「更新额度」中选择手动填写。' : 'Balance supplied by the relay. Choose manual entry in Update quota.'}</p>}
      {preset && !account?.relay && (api || cloud) && <div className="be-method">
        <button type="button" aria-pressed={!!querying} onClick={() => { setMethod('query'); setPending(null); setError('') }}>
          {cloud ? (zh ? '查询云账户' : 'Cloud account') : (zh ? '密钥查询' : 'API key')}
        </button>
        <button type="button" aria-pressed={!querying} onClick={() => setMethod('manual')}>{zh ? '手动填写' : 'Manual entry'}</button>
      </div>}
      {querying && cloud && (allowed ? <CloudBalance zh={zh}/> : <p>{zh ? '请在数据源管理中开启额度查询。' : 'Enable quota checks in Data sources.'}</p>)}
      {querying && api && <OfficialBalance key={api.platform} api={api} zh={zh}
        apply={balance => {
          setMethod('manual')
          setQuota(balanceDraft(quota, balance))
          setRecalibrate(true)
          setPending(null)
          setError('')
        }}/>}
      {preset && !account?.relay && !querying && <div className="be-fields">
        <label>{zh ? '额度单位' : 'Quota unit'}<select value={quota.unit} onChange={e => setQuota({ ...quota, unit: e.target.value })}>
          {apiQuotaUnits.map(u => <option key={u} value={u}>{units[u] ?? u}</option>)}
        </select></label>
        <label>{account?.apiQuota ? (zh ? '校准时剩余额度' : 'Opening balance') : (zh ? '剩余额度' : 'Remaining')}<input inputMode="decimal" placeholder="—" value={quota.remaining} onChange={e => setQuota({ ...quota, remaining: e.target.value })} /></label>
        <label>{zh ? '总额度（选填）' : 'Total (optional)'}<input inputMode="decimal" placeholder="—" value={quota.limit} onChange={e => setQuota({ ...quota, limit: e.target.value })} /></label>
      </div>}
      {preset && !account?.relay && !querying && account?.apiQuotaFrom && <label className="be-check">
        <input type="checkbox" checked={recalibrate} onChange={e => setRecalibrate(e.target.checked)} />
        {zh ? '按填写的余额重新起算' : 'Restart from the entered balance'} · {zh ? '上次校准' : 'Last set'} {displayTime(account.apiQuotaFrom - 1)}
      </label>}
      {mode === 'subscription' && <div className="be-fields">
        <label>{c('plan')}<input list={planOptions} value={plan} maxLength={80} onChange={e => setPlan(e.target.value)} />
          <datalist id={planOptions}>{subscriptionPlans.map(name => <option key={name} value={name} />)}</datalist>
        </label>
        <label>{c('monthly')}<input inputMode="decimal" maxLength={32} value={monthly} onChange={e => setMonthly(e.target.value)} /></label>
        <label>{c('currency')}<Currency value={currency} onChange={setCurrency} /></label>
      </div>}
      {mode === 'api' && <section>
        {preset && <p>{zh ? '关联本机用量后，按成功调用自动扣减。修改余额或单位会从保存时重新起算，仅调整费率会保留已扣用量。' : 'Link local usage to deduct successful calls. Changing the balance or unit restarts tracking. Editing rates alone preserves the baseline.'}</p>}
        {activeRule && <p>{displayTime(activeRule.from)} · {rateLabel(activeRule)}</p>}
        {(activeRule || preset) && <label className="be-check"><input type="checkbox" checked={pricing} onChange={e => setPricing(e.target.checked)} />
          {activeRule ? c('pricingFrom') : zh ? '设置计费单价与倍率' : 'Set unit prices and multiplier'}
        </label>}
        {pricing && <PriceEditor rule={rule} setRule={next => { setRule(next); setPending(null) }} models={models} />}
        {event && pricing && <p>{c('rateScope')}</p>}
        {event && event.debit == null && event.billedAmount == null && rate && <label>{c('debitAmount')} · {rate.unit}
          <input inputMode="decimal" value={debit} maxLength={32} onChange={e => setDebit(e.target.value)} />
        </label>}
      </section>}
      <section>
        <h3>{c('binding')}</h3>
        {eventId ? <p>{c('event')} · {event ? displayTime(event.timestampSecs) + ' · ' + event.model : t('common.noData')}</p> : <>
          <div className="be-fields">
            <label>{t('workbench.configAgents')}<select value={agent} onChange={e => setAgent(e.target.value)}>
              <option value="-">{c('none')}</option><option value="">{c('all')}</option>
              {Object.entries(localUsageAgents).map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select></label>
            {addingLink && <label>{c('provider')}<input list="be-providers" maxLength={60} value={provider} onChange={e => setProvider(e.target.value)} />
              <datalist id="be-providers">{[...new Set(logs.map(l => l.provider))].map(p => <option key={p} value={p} />)}</datalist></label>}
          </div>
          {!addingLink && !links.length && <p>{c('linkHint')}</p>}
          {timed && <div className="be-fields">
            <label>{c('from')}<select value={historical ? 'history' : 'now'} onChange={e => setHistorical(e.target.value === 'history')}>
              <option value="now">{c('now')}</option><option value="history">{c('history')}</option>
            </select></label>
            {historical && <label>{c('history')}<input type="datetime-local" required value={from} max={inputTime(now)} onChange={e => setFrom(e.target.value)} /></label>}
            {addingLink && <label>{c('until')}<input type="datetime-local" value={until} onChange={e => setUntil(e.target.value)} /></label>}
          </div>}
          {links.map(link => <div key={link.id} className="be-link">
            <span>{link.eventId ? c('event') : [link.agentType || c('all'), link.provider].filter(Boolean).join(' · ')} · {displayTime(link.from)} {link.until && '– ' + displayTime(link.until)}</span>
            <button type="button" onClick={() => {
              setRemoved(removed.includes(link.id) ? removed.filter(id => id !== link.id) : [...removed, link.id])
              setPending(null)
            }}>{removed.includes(link.id) ? c('restore') : c('undo')}</button>
          </div>)}
        </>}
      </section>
    </div>
    {pending && <Preview before={config} after={pending.config} logs={logs} />}
    {error && <p role="alert">{error}</p>}
    <footer>
      <button type="button" onClick={onClose} disabled={saving}>{t('common.cancel')}</button>
      {querying ? <p>{cloud ? (zh ? '请切换到手动填写，记录百炼额度。' : 'Use manual entry for the product balance.')
        : (zh ? '查询后选择要填入的余额，或切换到手动填写。' : 'Choose a returned balance or switch to manual entry.')}</p> : pending
        ? <button key="apply" type="button" className="be-primary" disabled={saving} onClick={commit}>{t('workbench.apply')}</button>
        : <button key="preview" className="be-primary" type="submit">{c('preview')}</button>}
    </footer>
  </form>
}

export default function BillingEditor(props: Props) {
  const { t, i18n } = useTranslation()
  const c = billingEditorCopy(i18n.language)
  const { config, ready, error } = useBillingStore()
  const { logs, scanning } = useUsageLogs()
  const [id, setId] = useState(props.accountId ?? '')
  const [choice, setChoice] = useState<Props['provider']>()
  const picking = props.chooseProvider && !choice
  const zh = i18n.language.startsWith('zh')
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
  const account = config.accounts.find(a => a.id === id)
  return <dialog className="billing-editor" ref={dialog} onCancel={props.onClose} aria-labelledby="be-title">
    <header>
      {choice && <button type="button" onClick={() => setChoice(undefined)} aria-label={zh ? '重选厂商' : 'Change provider'}>
        <span className="material-symbols-outlined" aria-hidden="true">arrow_back</span>
      </button>}
      <h2 id="be-title">{props.chooseProvider ? [zh ? '添加 API 供应商' : 'Add API provider', choice?.name].filter(Boolean).join(' · ') : props.provider ? (i18n.language.startsWith('zh') ? 'API 供应商' : 'API provider') : c('title')}</h2>
      {!props.provider && <select value={id} aria-label={c('title')} onChange={e => setId(e.target.value)}>
        <option value="">{c('create')}</option>
        {config.accounts.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
      </select>}
      <button type="button" title={t('common.close')} onClick={props.onClose}><span className="material-symbols-outlined">close</span></button>
    </header>
    {picking && props.onRelay ? <ProviderPicker zh={zh} select={setChoice} relay={props.onRelay} startOnRelays={props.startOnRelays}/> : !ready || scanning
      ? <p>{error ? t('usage.read_error') : t('common.loading')}</p>
      : <EditorForm {...props} provider={choice ?? props.provider} key={id} logs={logs} account={account} />}
  </dialog>
}
