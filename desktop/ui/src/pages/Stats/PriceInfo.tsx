import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { bundledDate } from '../../lib/pricing/bundled'
import { mediaDate } from '../../lib/pricing/mediaRates'
import { priceSources } from '../../lib/pricing/sync'
import { vendorNames, type Vendor } from '../../lib/pricing/types'
import { isTauri } from '../../lib/tauri'
import { refreshPrices, usePricingStore } from '../../stores/pricingStore'
import { reportCopy } from './copy'
import { mediaItem, priceModels, textBands } from './priceRows'

const names = { ...vendorNames, doubao: 'Doubao' }

function writePrice(price: string | undefined, vendor: Vendor, long = false) {
  if (!price) return '—'
  const duration = vendor === 'openai' ? (long ? '12h' : '30m')
    : vendor === 'anthropic' || vendor === 'moonshot' ? (long ? '1h' : '5m') : ''
  return <>{price}{duration && <em> · {duration}</em>}</>
}

function PriceTable() {
  const { t, i18n } = useTranslation()
  const copy = reportCopy(i18n.language)
  const { catalog, checked, pending, failed } = usePricingStore()
  const [media, setMedia] = useState(false)
  const [provider, setProvider] = useState('')
  const [search, setSearch] = useState('')
  const [requested, setRequested] = useState(false)
  const models = useMemo(() => priceModels(catalog, media), [catalog, media])
  const providers = [...new Set(models.map(m => m.vendor))]
  const query = search.trim().toLowerCase()
  const visible = models.filter(m => (!provider || provider === m.vendor)
    && [m.id, m.alias, names[m.vendor]].some(s => s?.toLowerCase().includes(query)))
  const format = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' })
  const failures = priceSources.filter(id => failed[id])
  const successes = priceSources.length - failures.length
  const headers = [t('workbench.model'), t('workbench.configProviders'), ...(media
    ? [copy('item'), copy('rateUnit'), copy('unitPrice')]
    : [copy('tier'), t('usage.uncached'), t('dashboard.output'), t('usage.cacheRead'), t('usage.cacheWrite'), copy('longWrite')])]

  return <div className="price-info-body">
    <div className="price-toolbar">
      <div className="price-types">
        {[false, true].map(option => <button type="button" key={String(option)} aria-pressed={media === option}
          onClick={() => { setMedia(option); setProvider('') }}>{copy(option ? 'mediaRates' : 'textRates')}</button>)}
      </div>
      <select value={provider} onChange={e => setProvider(e.target.value)} aria-label={t('workbench.configProviders')}>
        <option value="">{copy('providers')}</option>
        {providers.map(id => <option key={id} value={id}>{names[id]}</option>)}
      </select>
      <label className="price-search">
        <span className="material-symbols-outlined" aria-hidden="true">search</span>
        <input type="search" placeholder={t('modelCatalog.search')} aria-label={t('modelCatalog.search')}
          value={search} onChange={e => setSearch(e.target.value)} />
      </label>
      <span className="price-count">{t('channelCard.modelCount', { count: visible.length })}{!media && ' · USD / ' + copy('millionTokens')}</span>
      <button type="button" className="report-control price-update" disabled={!isTauri || pending}
        title={isTauri ? copy('updateRates') : t('usage.desktop')}
        onClick={() => { setRequested(true); void refreshPrices(true) }}>
        <span className={'material-symbols-outlined' + (pending ? ' animate-spin' : '')} aria-hidden="true">refresh</span>
        {pending ? t('modelCatalog.loading') : copy('updateRates')}
      </button>
    </div>
    <div className="price-feedback" role="status">
      {!pending && (requested || failures.length > 0) && <>
        {requested && successes > 0 && <>{copy('updatedRates')} {successes}/{priceSources.length}</>}
        {failures.length > 0 && <span>
          {requested && successes > 0 && ' · '}{t('fees.usingPrevious')}
          {successes > 0 && ' · ' + failures.map(id => id.startsWith('media-')
            ? names[id.slice(6) as keyof typeof names] + ' (' + copy('mediaRates') + ')' : vendorNames[id as Vendor]
          ).join(', ')}
        </span>}
      </>}
    </div>
    <div className="price-scroll" key={String(media) + provider + query}>
      <table aria-label={copy(media ? 'mediaRates' : 'textRates')}>
        <thead><tr>{headers.map(label => <th key={label} scope="col">{label}</th>)}</tr></thead>
        {visible.map(model => {
          const { vendor, id, source } = model
          const date = source && checked[source]
          const cells = (size: number) => <>
            <th scope="rowgroup" rowSpan={size}>{id}{model.alias && <small>{model.alias}</small>}</th>
            <td rowSpan={size}>{names[vendor]}
              <small title={date ? copy('checked') : undefined}>{date ? format.format(date)
                : t('fees.bundled') + ' · ' + (media ? mediaDate : bundledDate)}</small>
            </td>
          </>
          if (model.media) {
            const entries = Object.entries(model.rate)
            return <tbody key={vendor + id}>{entries.map(([key, price], i) => {
              const { label, spec, unit } = mediaItem(id, key)
              const item = label === 'audio' || label === 'video' || label === 'inputImage' || label === 'outputImage'
                ? copy(label) : t('media.' + label)
              return <tr key={key}>
                {i === 0 && cells(entries.length)}
                <td className="price-spec">{item}{spec && ' · ' + spec}</td>
                <td>{copy(unit)}</td><td>{model.currency} {price}</td>
              </tr>
            })}</tbody>
          }
          const bands = textBands(model.rate)
          return <tbody key={vendor + id}>{bands.map(({ from, to, period, rates }, i) => {
            const tier = period ? copy(period) : to ? (from ? (from + 1).toLocaleString() + ' – ' : '≤ ') + to.toLocaleString()
              : from ? '> ' + from.toLocaleString() : copy('standard')
            const write = vendor === 'deepseek' ? rates.input : rates.write
            return <tr key={period ?? from}>
              {i === 0 && cells(bands.length)}
              <td className="price-spec">{tier}</td>
              <td>{rates.input}</td><td>{rates.output}</td>
              <td>{rates.read ?? '—'}{rates.explicitRead && <small>{copy('explicit')} {rates.explicitRead}</small>}</td>
              <td>{writePrice(write, model.vendor)}</td>
              <td>{writePrice(rates.longWrite, model.vendor, true)}</td>
            </tr>
          })}</tbody>
        })}
      </table>
      {!visible.length && <p>{t('modelCatalog.empty')}</p>}
    </div>
    <details className="price-formula">
      <summary>{copy('formula')}</summary>
      {media ? <p>{t('media.policy')}</p> : <>
        <strong>{t('fees.formula')}</strong>
        <p>{t('fees.ratePolicy')} {t('fees.equivalentHint')}</p>
      </>}
    </details>
  </div>
}

export default function PriceInfo() {
  const { t } = useTranslation()
  const failed = usePricingStore(s => s.failed)
  const [open, setOpen] = useState(false)
  return <details className="price-info" onToggle={e => setOpen(e.currentTarget.open)}>
    <summary>{t('fees.rateInfo')}{!open && Object.keys(failed).length > 0 && ' · ' + t('fees.usingPrevious')}</summary>
    {open && <PriceTable />}
  </details>
}
