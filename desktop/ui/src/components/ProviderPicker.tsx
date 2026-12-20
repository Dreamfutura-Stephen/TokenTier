import { useState } from 'react'
import { matchesProvider, PROVIDERS, type ProviderPreset } from '../lib/providerCatalog'
import { officialApi } from '../lib/apiFunding'
import { relayPlatforms, relayAddresses, type RelayPlatform } from '../lib/relayPlatforms'
import { isTauri } from '../lib/tauri'
import { ProviderIcon } from './icons/ProviderIcons'

const names: Record<string, string> = {
  qwen: '阿里云百炼', 'qwen-intl': '百炼国际', moonshot: 'Kimi 国内', kimi: 'Kimi 国际',
  'minimax-cn': 'MiniMax 国内', minimax: 'MiniMax 国际', glm: '智谱 GLM', doubao: '火山方舟',
  ernie: '百度千帆', hunyuan: '腾讯混元', stepfun: '阶跃星辰',
}
const usd = new Set(['openai', 'anthropic', 'google', 'azure', 'xai', 'kimi', 'qwen-intl', 'minimax', 'zai', 'byteplus', 'mistral', 'cohere'])
const popular = ['deepseek', 'moonshot', 'kimi', 'qwen', 'openai', 'anthropic', 'google', 'glm', 'minimax-cn', 'doubao', 'xai', 'azure']
const featured = popular.map(id => PROVIDERS.find(p => p.id === id)!)
const others = PROVIDERS.filter(p => !popular.includes(p.id))

export default function ProviderPicker({ zh, select, relay, startOnRelays }: {
  zh: boolean
  select: (choice: { name: string; url: string; unit?: string }) => void
  startOnRelays?: boolean
  relay: (platform: RelayPlatform | 'auto') => void
}) {
  const [relays, setRelays] = useState(!!startOnRelays)
  const [search, setSearch] = useState('')
  function group(items: ProviderPreset[], title: string) {
    const matches = items.filter(p => matchesProvider(p, search, names[p.id] ?? ''))
    if (!matches.length) return null
    return <div>
      <h3>{title}</h3>
      <div className="be-catalog">
        {matches.map(p => {
          const name = zh ? names[p.id] ?? p.name : p.name
          const method = isTauri && officialApi(p.baseUrl) ? (zh ? '密钥查询 / 手填' : 'Key / manual')
            : isTauri && p.id === 'qwen' ? (zh ? '云账户查询 / 手填' : 'Cloud / manual')
            : zh ? '手动填写' : 'Manual entry'
          return <button type="button" key={p.id} onClick={() => select({ name, unit: usd.has(p.id) ? 'USD' : 'CNY', url: p.baseUrl.includes('{') ? '' : p.baseUrl })}>
            <ProviderIcon providerId={p.id} size={23}/>
            <span>{name}<small>{method}</small></span>
          </button>
        })}
      </div>
    </div>
  }
  const top = group(featured, zh ? '常用厂商' : 'Popular providers')
  const more = group(others, zh ? '更多厂商' : 'More providers')
  const platforms = (Object.keys(relayPlatforms) as RelayPlatform[]).filter(id =>
    [id, relayPlatforms[id].name, relayAddresses[id]].some(value => value?.toLowerCase().includes(search.trim().toLowerCase())))
  const placeholder = relays ? (zh ? '搜索中转平台，如 New API、OpenRouter' : 'Search relay platforms') : zh ? '搜索厂商或模型，如 Claude、通义千问' : 'Search providers or models'
  return <>
    <div className="be-picker-head">
      <div className="be-method">
        <button type="button" aria-pressed={!relays} onClick={() => { setRelays(false); setSearch('') }}>{zh ? '官方模型厂商' : 'Model providers'}</button>
        <button type="button" aria-pressed={relays} onClick={() => { setRelays(true); setSearch('') }}>{zh ? '第三方中转站' : 'Third-party relays'}</button>
      </div>
      <input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder={placeholder} aria-label={placeholder}/>
    </div>
    <div className="be-body be-picker" key={String(relays)}>
      {relays ? <>
        <div className="be-catalog">
          {platforms.map(id => <button key={id} type="button" onClick={() => relay(id)}>
            <span className="material-symbols-outlined" aria-hidden="true">{relayAddresses[id] ? 'cloud' : 'dns'}</span>
            <span>{relayPlatforms[id].name}<small>{relayAddresses[id] ? (zh ? '平台固定地址' : 'Hosted service') : (zh ? '填写站点地址' : 'Site URL required')}</small></span>
          </button>)}
        </div>
        {!platforms.length && <p role="status">{zh ? '未找到匹配的平台，可使用自定义中转站。' : 'No matches. Add a custom relay below.'}</p>}
      </> : <>
      {top}{more}
      {!top && !more && <p role="status">{zh ? '未找到匹配的厂商，可选择自定义供应商。' : 'No matches. Add a custom provider below.'}</p>}
      </>}
    </div>
    <footer>
      {relays ? <button type="button" className="be-inline" onClick={() => relay('auto')}>{zh ? '自定义中转站' : 'Custom relay'}</button> :
      <button type="button" className="be-inline" onClick={() => select({ name: '', url: '' })}>{zh ? '自定义供应商' : 'Custom provider'}</button>}
    </footer>
  </>
}
