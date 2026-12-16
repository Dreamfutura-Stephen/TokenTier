import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { modelOptions, responsesOnly, selectModels, type ProviderPreset } from '../../lib/providerCatalog'
import './providerModels.css'

interface Props {
  provider: ProviderPreset
  selected: string[]
  saved?: string[]
  remote?: string[]
  onChange: (ids: string[]) => void
}

export default function ProviderModels({ provider, selected, saved, remote, onChange }: Props) {
  const { t } = useTranslation()
  const [query, setQuery] = useState('')
  const [view, setView] = useState<'all' | 'selected' | 'remote'>('all')
  const [draft, setDraft] = useState('')
  const azure = provider.id === 'azure'
  const id = draft.trim()
  const valid = id.length > 0 && !/\s/.test(id) && !selected.includes(id)
  const options = modelOptions(provider, selected, saved, remote)
  const mode = view === 'remote' && !remote?.length ? 'all' : view
  const list = mode === 'remote' ? remote! : mode === 'selected' ? selected : options
  const visible = list.filter(name => name.toLowerCase().includes(query.trim().toLowerCase()))
  const enabled = new Set(selected)
  const allEnabled = visible.every(name => enabled.has(name))

  return <div className="model-picker">
    {azure && <div className="model-note">{t('modelCatalog.azure')}</div>}
    {options.length > 0 && <>
      <div className="model-actions">
        <label className="model-search">
          <span className="material-symbols-outlined">search</span>
          <input type="search" value={query} aria-label={t('modelCatalog.filter')} placeholder={t('modelCatalog.filter')}
            onChange={e => setQuery(e.target.value)} />
        </label>
        <select value={mode} aria-label={t('gateway.modelList')} onChange={e => setView(e.target.value as typeof view)}>
          <option value="all">{t('modelCatalog.all')} · {options.length}</option>
          <option value="selected">{t('modelCatalog.enabled', { count: selected.length })}</option>
          {!!remote?.length && <option value="remote">{t('modelCatalog.remote')} · {remote.length}</option>}
        </select>
        <button type="button" disabled={!visible.length} onClick={() => onChange(selectModels(selected, visible, !allEnabled))}>
          {t(allEnabled && visible.length ? 'modelCatalog.clear' : 'modelCatalog.select')}
        </button>
      </div>
      <div className="model-list" key={mode + query}>
        {visible.map(name => <div className="model-row" key={name}>
          <label>
            <input type="checkbox" checked={enabled.has(name)} aria-label={name}
              onChange={e => onChange(selectModels(selected, [name], e.target.checked))} />
            <span title={name}>{name}</span>
          </label>
          {responsesOnly.has(name) && <small>Responses API</small>}
          {selected[0] === name ? <strong>{t('modelCatalog.default')}</strong> : enabled.has(name) &&
            <button type="button" onClick={() => onChange([name, ...selected.filter(other => other !== name)])}>
              {t('modelCatalog.makeDefault')}
            </button>}
        </div>)}
        {!visible.length && <div className="model-empty">{t('modelCatalog.empty')}</div>}
      </div>
    </>}
    <form className="model-actions" onSubmit={event => {
      event.preventDefault()
      if (!valid) return
      onChange([...selected, id])
      setDraft('')
      setQuery('')
      setView('selected')
    }}>
      <input className="model-input" aria-label={t('addProvider.modelIdLabel')} placeholder={t(azure ? 'modelCatalog.deployment' : 'addProvider.modelIdLabel')}
        value={draft} onChange={e => setDraft(e.target.value)} maxLength={256} />
      <button type="submit" disabled={!valid}>
        <span className="material-symbols-outlined">add</span>{t('gateway.addModel')}
      </button>
    </form>
  </div>
}
