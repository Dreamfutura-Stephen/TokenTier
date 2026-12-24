import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { mergePurchases, parsePurchases, purchaseRecord, purchaseUsage, type Purchase } from '../../lib/purchases'
import { invoke, isTauri } from '../../lib/tauri'
import { useSources } from '../../stores/sourceStore'
import { useAppStore } from '../../stores/appStore'
import { useBillingStore } from '../../stores/billingStore'
import '../../components/BillingEditor.css'
import { paidTotals } from '../../lib/apiFunding'
import './purchases.css'

type Edit = 'add' | 'import' | 'fetch' | Purchase
type OfficialOrder = Omit<Purchase, 'id'> & { product: string }
const currencies = ['CNY', 'USD', 'EUR', 'HKD', 'GBP', 'JPY', 'TWD', 'KRW', 'CAD', 'AUD', 'SGD', 'CHF', 'NZD', 'INR', 'THB', 'MYR']

function localDate(date: Date) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 10)
}

export function PurchaseDialog({ edit, close, provider }: { edit: Edit; close: (saved?: boolean) => void; provider?: string }) {
  const { i18n, t } = useTranslation()
  const zh = i18n.language.startsWith('zh')
  const dialog = useRef<HTMLDialogElement>(null)
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [error, setError] = useState('')
  const [batch, setBatch] = useState<Purchase[]>([])
  const [fileName, setFileName] = useState('')
  const current = typeof edit === 'object' ? edit : undefined
  const accounts = useBillingStore(s => s.config.accounts)
  const [accountId, setAccountId] = useState(current?.usage?.accountId ?? '')
  const today = localDate(new Date())
  const [currency, setCurrency] = useState(current?.currency ?? 'USD')
  const [start, setStart] = useState(current?.usage ? localDate(new Date(current.usage.from * 1000)) : today)
  const [endMode, setEndMode] = useState<'open' | 'fixed'>(current?.usage?.until != null ? 'fixed' : 'open')
  const [end, setEnd] = useState(current?.usage?.until != null ? localDate(new Date(current.usage.until * 1000 - 1)) : today)
  const official = edit === 'fetch'
  const allowed = useSources(s => !!s.data?.quota.enabled)
  const importing = edit === 'import' || official
  const [products, setProducts] = useState(new Map<string, string>())
  const [selected, setSelected] = useState(new Set<string>())
  const [querying, setQuerying] = useState(false)
  const [message, setMessage] = useState('')
  const pending = batch.filter(row => (!official || allowed) && selected.has(row.id))
  const [cycle, setCycle] = useState(today.slice(0, 7))
  const [product, setProduct] = useState('sfm')
  const title = official ? (zh ? '获取订单 · 阿里云百炼' : 'Fetch orders · Alibaba Cloud Model Studio')
    : importing ? (zh ? '导入购买记录' : 'Import purchases')
    : current ? (zh ? '编辑购买记录' : 'Edit purchase') : (zh ? '添加购买记录' : 'Add purchase')

  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [])

  function clearQuery() {
    setBatch([])
    setMessage('')
    setError('')
  }

  async function fetchOrders() {
    clearQuery()
    setQuerying(true)
    try {
      const orders = await invoke<OfficialOrder[]>('fetch_aliyun_purchases', { cycle, product })
      const prior = useBillingStore.getState().config.purchases ?? []
      const added = mergePurchases(prior, orders.map(row => purchaseRecord(row))).slice(prior.length)
      setBatch(added)
      setProducts(new Map(orders.map(row => [row.orderId, row.product])))
      setSelected(new Set(added.map(row => row.id)))
      if (!orders.length) setMessage(zh ? '该月没有匹配的已支付预付订单，请核对产品代码。' : 'No paid prepaid orders found. Check the product code.')
      else if (!added.length) setMessage(zh ? '所有订单均已导入。' : 'All orders already imported.')
      else setMessage(zh ? '请勾选要导入的 API 订单，已跳过重复记录。' : 'Select API orders to import. Duplicates are omitted.')
    } catch (e) {
      const code = e instanceof Error ? e.message : String(e)
      if (code === 'missing_cli') setError(zh ? '当前无法获取百炼订单，可改用 CSV 导入。' : 'Order lookup unavailable. Import a CSV instead.')
      else if (code === 'permission_denied') setError(zh ? '数据源授权已变更，请检查额度授权。' : 'Check quota permissions in Data sources.')
      else if (code === 'timeout') setError(zh ? '查询超时，请重试。' : 'Query timed out. Try again.')
      else if (code === 'conflict') setError(zh ? '相同订单号的金额或日期不符，请核对本机记录。' : 'Order details conflict with local records.')
      else setError(zh ? '查询失败，请核对账期、产品代码、CLI 账号和账单权限。' : 'Check the month, product code, CLI account and billing access.')
    } finally {
      setQuerying(false)
    }
  }

  async function read(file?: File) {
    setBatch([])
    setError('')
    if (!file) return
    if (file.size > 1024 * 1024) return setError(zh ? '文件不能超过 1 MB。' : 'Maximum file size is 1 MB.')
    setSaving(true)
    try {
      const rows = parsePurchases(new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer()))
      const prior = useBillingStore.getState().config.purchases ?? []
      const added = mergePurchases(prior, rows).slice(prior.length)
      if (!added.length) setError(zh ? '所有记录均已存在。' : 'All purchases already exist.')
      setSelected(new Set(added.map(row => row.id)))
      setFileName(file.name)
      setBatch(added)
    } catch (e) {
      const code = e instanceof Error ? e.message : ''
      if (code === 'conflict') setError(zh ? '同一订单的购买信息不一致，请核对文件。' : 'Conflicting purchases share an order ID. Check your file.')
      else if (/^\d+$/.test(code)) setError(zh ? `第 ${code} 行格式错误，请核对后重新选择文件。` : `Check line ${code} and choose the file again.`)
      else setError(zh ? '请选择符合示例格式的 UTF-8 CSV 文件。' : 'Choose a UTF-8 CSV file matching the example.')
    } finally {
      setSaving(false)
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving || (importing && !pending.length)) return
    const { config, save } = useBillingStore.getState()
    const prior = (config.purchases ?? []).filter(p => p.id !== current?.id)
    let purchases = prior
    if (!deleting) {
      const form = new FormData(event.currentTarget)
      const field = (name: string) => String(form.get(name) ?? '')
      try {
        if (accountId && !config.accounts.some(a => a.id === accountId)) {
          return setError(zh ? '原计费账号已移除，请重新选择或解除关联。' : 'Choose another account or remove the link to the missing account.')
        }
        const rows = importing ? pending : [purchaseRecord({
          date: field('date'), provider: field('provider'), orderId: field('orderId'),
          amount: field('amount'), currency,
          usage: purchaseUsage(accountId, start, endMode === 'fixed' ? end : ''),
        }, current?.id)]
        purchases = mergePurchases(prior, rows)
        if (purchases.length === prior.length) return setError(zh ? '已存在相同记录，请核对订单号。' : 'Duplicate purchase. Check the order ID.')
      } catch (e) {
        if (e instanceof Error && e.message === 'interval') return setError(zh ? '请填写生效日期。固定结束日期不能早于生效日期。' : 'Enter a start date. A fixed end date cannot be earlier than the start date.')
        if (e instanceof Error && e.message === 'overlap') return setError(zh ? '该账号在此期间已关联其他订单，请调整日期范围。' : 'This account is linked to another order during these dates. Adjust the date range.')
        if (e instanceof Error && e.message === 'conflict') return setError(zh ? '该供应商已有相同订单号。' : 'This order ID already exists for the provider.')
        return setError(zh ? '请核对日期、供应商和币种。金额须大于 0，最多 12 位整数和 6 位小数。' : 'Check date, provider and currency. Enter a positive amount with up to 12 integer and 6 decimal digits.')
      }
    }
    setSaving(true)
    try {
      await save({ ...config, purchases })
      close(true)
    } catch {
      setSaving(false)
      setError(zh ? '无法保存，请重试。' : 'Could not save. Try again.')
    }
  }

  return <dialog className="billing-editor purchase-dialog" ref={dialog} aria-labelledby="purchase-title"
    onCancel={e => { e.preventDefault(); if (!saving) close() }}>
    <header><h2 id="purchase-title">{title}</h2></header>
    <form onSubmit={submit}>
      <div className="be-body">
        {official ? !allowed ? <>
          <p>{zh ? '请先在数据源管理中授权「订阅额度与 API 余额」。' : 'Enable quota access in Data sources first.'}</p>
          <button type="button" className="be-inline" onClick={() => { close(); useAppStore.getState().setPage('sources') }}>{t('nav.sources')} ↗</button>
        </> : <>
          <p>{zh ? '使用本机阿里云 CLI 默认账号，只读查询已支付的预付订单。需要账单权限 bss:DescribeBillList。' : 'Uses your default Alibaba Cloud CLI profile with bss:DescribeBillList to read paid prepaid orders.'}</p>
          <div className="be-fields">
            <label>{zh ? '账期' : 'Billing month'}<input type="month" value={cycle} max={today.slice(0, 7)} required disabled={querying || saving}
              onChange={e => { clearQuery(); setCycle(e.target.value) }} /></label>
            <label>{zh ? '产品代码（以账单为准）' : 'Product code on bill'}<select value={product} disabled={querying || saving}
              onChange={e => { clearQuery(); setProduct(e.target.value) }}>
              {['sfm', 'dashscope', 'bailian'].map(id => <option key={id}>{id}</option>)}
            </select></label>
          </div>
          <button className="be-inline" type="button" disabled={saving || querying || !cycle || cycle > today.slice(0, 7)}
            onClick={() => void fetchOrders()}>{querying ? t('common.loading') : zh ? '查询订单' : 'Query orders'}</button>
          {message && <p role="status">{message}</p>}
        </> : importing ? <>
          {!batch.length && <>
          <p>{zh ? '将官网购买记录整理为 UTF-8 CSV，每行一笔，订单号可留空。文件仅在本机读取。' : 'Use a UTF-8 CSV, one purchase per line. Order ID is optional. Files stay on this device.'}</p>
          <code>{zh ? '日期,供应商,金额,币种,订单号' : 'date,provider,amount,currency,orderId'}<br />2026-01-15,OpenAI,20.00,USD,INV-123</code>
          <a className="pv-link" download="api-purchases.csv" href={'data:text/csv;charset=utf-8,' + encodeURIComponent('\uFEFF' + (zh ? '日期,供应商,金额,币种,订单号' : 'date,provider,amount,currency,orderId') + '\r\n')}>
            {zh ? '下载 CSV 模板' : 'Download CSV template'}
          </a>
          </>}
          <input type="file" accept=".csv,text/csv" aria-label="CSV" disabled={saving}
            onClick={e => { e.currentTarget.value = '' }} onChange={e => void read(e.target.files?.[0])} />
          <p>{zh ? '按供应商和订单号去重。无订单号时，同日、同供应商、同币种和金额的记录仅保留一笔。' : 'Deduplicated by provider and order ID. Without an ID, entries matching provider, date, currency and amount count once.'}</p>
          {batch.length > 0 && <strong className="break-all" role="status">{fileName} · {zh ? `去重后 ${batch.length} 笔` : `${batch.length} new purchases`}</strong>}
        </> : deleting ? <p>{current?.provider} · {current?.currency} {current?.amount} · {zh ? '确认删除这笔本机记录？' : 'Delete this local record?'}</p> : <>
          <div className="be-fields">
            <label>{zh ? '供应商' : 'Provider'}<input name="provider" required maxLength={80} defaultValue={current?.provider ?? provider} list="receipt-providers" placeholder="OpenAI" />
              <datalist id="receipt-providers">{accounts.filter(a => a.mode === 'api').map(a => <option key={a.id}>{a.name}</option>)}</datalist>
            </label>
            <label>{zh ? '购买日期' : 'Date'}<input type="date" name="date" required defaultValue={current?.date ?? today} /></label>
          </div>
          <div className="be-fields">
            <label>{zh ? '实付金额' : 'Amount paid'}<input name="amount" inputMode="decimal" required defaultValue={current?.amount} placeholder="0.00" /></label>
            <label>{zh ? '币种' : 'Currency'}<select name="currency" required value={currency} onChange={e => setCurrency(e.target.value)}>
              {(currencies.includes(currency) ? currencies : [...currencies, currency]).map(code => <option key={code}>{code}</option>)}
            </select></label>
          </div>
          <label>{zh ? '订单号（选填）' : 'Order ID (optional)'}<input name="orderId" maxLength={120} defaultValue={current?.orderId} /></label>
          {(accounts.length > 0 || current?.usage) && <section>
            <label>{zh ? '关联计费账号（选填）' : 'Link billing account (optional)'}
              <select value={accountId} onChange={e => { setAccountId(e.target.value); setError('') }}>
                <option value="">{zh ? '不关联' : 'None'}</option>
                {accountId && !accounts.some(a => a.id === accountId) &&
                  <option value={accountId} disabled>{zh ? '账号已移除' : 'Account removed'}</option>}
                {accounts.map(a => <option key={a.id} value={a.id}>{a.name} · {t('fees.' + a.mode)}</option>)}
              </select>
            </label>
            {accountId && <>
              <div className="be-fields">
                <label>{zh ? '生效日期' : 'Start date'}<input type="date" name="start" required
                  value={start} onChange={e => setStart(e.target.value)} /></label>
                <label>{zh ? '结束' : 'End'}<select value={endMode} onChange={e => setEndMode(e.target.value as 'open' | 'fixed')}>
                  <option value="open">{zh ? '长期有效' : 'No end date'}</option>
                  <option value="fixed">{zh ? '固定日期' : 'Fixed date'}</option>
                </select></label>
              </div>
              {endMode === 'fixed' && <label>{zh ? '结束日期（含当天）' : 'Last day (inclusive)'}
                <input type="date" name="end" required min={start} value={end} onChange={e => setEnd(e.target.value)} />
              </label>}
              <p>{zh ? '所选期间内该账号的调用计入此订单。结束可选固定日期，或长期有效。' : 'Calls on this account in this period count toward this order. Choose a fixed last day, or keep the order open-ended.'}</p>
            </>}
          </section>}
        </>}
        {importing && (!official || allowed) && batch.length > 0 && <>
          <strong>{zh ? '已选实付' : 'Selected'} · {paidTotals(pending).join(' / ') || '—'}</strong>
          {batch.map(row => <label className="be-check order-option" key={row.id}>
            <input type="checkbox" checked={selected.has(row.id)} disabled={saving} onChange={e => {
              const next = new Set(selected)
              if (e.target.checked) next.add(row.id)
              else next.delete(row.id)
              setSelected(next)
            }}/>
            <span>{products.get(row.orderId) ?? row.provider}<br/>{row.date} · {row.orderId}</span>
            <b>{row.currency} {row.amount}</b>
          </label>)}
        </>}
        {error && <p role="alert">{error}</p>}
      </div>
      <footer>
        {current && !deleting && <button type="button" className="mr-auto" disabled={saving} onClick={() => { setDeleting(true); setError('') }}>{t('common.delete')}</button>}
        <button type="button" disabled={saving} onClick={() => close()}>{t('common.cancel')}</button>
        {(!official || (allowed && batch.length > 0)) && <button type="submit" disabled={saving || (importing && !pending.length)} className="be-primary">
          {deleting ? t('common.delete') : importing ? (zh ? '确认导入' : 'Import') : t('common.save')}
          {importing && ' (' + pending.length + ')'}
        </button>}
      </footer>
    </form>
  </dialog>
}

export default function Purchases({ rows: receipts, provider, clear }: {
  rows: Purchase[]; provider?: string; clear: () => void
}) {
  const { i18n } = useTranslation()
  const zh = i18n.language.startsWith('zh')
  const accounts = useBillingStore(s => s.config.accounts)
  const [edit, setEdit] = useState<Edit>()
  const [expanded, setExpanded] = useState(false)
  const [month, setMonth] = useState('')
  const months = new Set(receipts.map(row => row.date.slice(0, 7)))
  if (month) months.add(month)
  const rows = receipts.filter(row => row.date.startsWith(month)).sort((a, b) => b.date.localeCompare(a.date))
  return <div className="purchase-history">
    <div className="purchase-heading">
      {provider && <button onClick={clear}>{provider} ×</button>}
      <select aria-label={zh ? '月份' : 'Month'} value={month} onChange={e => setMonth(e.target.value)}>
        <option value="">{zh ? '全部月份' : 'All months'}</option>
        {[...months].sort().reverse().map(m => <option key={m}>{m}</option>)}
      </select>
      <strong>{rows.length} {zh ? '笔实付' : 'paid'} · {paidTotals(rows).join(' / ') || '—'}</strong>
      {isTauri && !provider && <button type="button" onClick={() => setEdit('fetch')}>{zh ? '获取百炼订单' : 'Fetch Alibaba orders'}</button>}
      <button type="button" onClick={() => setEdit('add')}>{zh ? '记一笔' : 'Add purchase'}</button>
    </div>
    <p>{zh ? '实付金额按币种汇总，不增加余额或重复计入调用成本。编辑订单可关联账号和用量期间。' : 'Payments are separate from balances and usage costs. Edit to link an account and date range.'}</p>
    {!rows.length ? <div className="purchase-empty">{zh ? '暂无购买记录' : 'No purchases recorded'}</div> :
      <div className="purchase-list">
        <table>
          <thead><tr>{(zh ? ['购买日期', '供应商', '实付金额', '订单号', '操作'] : ['Date', 'Provider', 'Amount paid', 'Order ID', 'Action']).map(label => <th key={label}>{label}</th>)}</tr></thead>
          <tbody>{rows.slice(0, expanded ? rows.length : 5).map(row => <tr key={row.id}>
            <td>{row.date}</td><td>{row.provider}</td><td>{row.currency} {row.amount}</td>
            <td>{row.orderId || '—'}{row.usage && <small>{accounts.find(a => a.id === row.usage?.accountId)?.name ?? (zh ? '账号已移除' : 'Account removed')}</small>}</td>
            <td><button type="button" onClick={() => setEdit(row)}>{zh ? '编辑' : 'Edit'}</button></td>
          </tr>)}</tbody>
        </table>
        {rows.length > 5 && <button type="button" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>
          {expanded ? (zh ? '收起' : 'Collapse') : (zh ? `查看全部 ${rows.length} 笔` : `View all ${rows.length}`)}
        </button>}
      </div>}
    {edit && <PurchaseDialog edit={edit} provider={provider} close={saved => { setEdit(undefined); if (saved) { setMonth(''); clear() } }} />}
  </div>
}
