import test from 'node:test'
import assert from 'node:assert/strict'
import { PROVIDERS, azureEndpoint, channelName, initialChannel, initialModels, matchesCustomChannel, matchesProvider, modelOptions, presetForChannel, responsesOnly, selectModels } from '../src/lib/providerCatalog.ts'

const preset = id => PROVIDERS.find(p => p.id === id)
const channel = p => ({ name: p.name, vendorType: p.type, baseUrl: p.baseUrl, models: ['my-model', 'old'] })

test('fresh providers and the bundled placeholder start unlinked; edits preserve existing access', () => {
  const empty = { agentTypes: [], explicitAgentSelection: true }
  assert.deepEqual(initialChannel(), empty)
  const seed = { id: 1, name: 'OpenAI 官方', vendorType: 'OpenAI', baseUrl: '', apiKey: '', agentTypes: [] }
  assert.deepEqual(initialChannel(seed), { ...seed, ...empty })
  for (const access of [{ agentTypes: [] }, { agentTypes: ['codex', 'workbuddy'] }, empty]) {
    const existing = Object.freeze({ ...channel(preset('openai')), ...access })
    assert.deepEqual(initialChannel(existing), existing)
  }
})

test('official presets are distinct, addressable and use the exact public model IDs', () => {
  for (const field of ['id', 'name', 'baseUrl']) {
    assert.equal(new Set(PROVIDERS.map(p => p[field])).size, PROVIDERS.length)
  }
  for (const p of PROVIDERS) {
    assert.equal(new URL(p.baseUrl).protocol, 'https:')
    assert.equal(new Set(p.models).size, p.models.length)
    assert.equal(presetForChannel(channel(p)), p)
    assert.equal(initialModels(p).length, p.id === 'azure' ? 0 : 1)
    assert.ok(p.models.every(id => id && !/\s/.test(id)))
  }
  for (const id of responsesOnly) assert.ok(PROVIDERS.some(p => p.models.includes(id)))
  for (const [key, id] of Object.entries({
    openai: 'gpt-6.3-astra', anthropic: 'claude-haiku-4-5-20251001', google: 'gemini-4-carbon',
    qwen: 'qwen3-coder-flash', glm: 'glm-5.4', moonshot: 'kimi-k3.1-pro', minimax: 'MiniMax-M4-Highspeed',
    deepseek: 'deepseek-flash', mistral: 'mistral-small-2603', xai: 'grok-4.7', byteplus: 'seed-2-0-lite-260428',
    stepfun: 'step-5', mimo: 'mimo-v2.5-pro', doubao: 'doubao-seed-2-2-turbo-261215', ernie: 'ernie-5.1', hunyuan: 'hy4', cohere: 'command-a-plus-05-2026',
  })) assert.ok(preset(key).models.includes(id), key)
  assert.ok(!preset('google').models.includes('gemini-4-argon'))
  assert.ok(!preset('anthropic').models.includes('claude-opus-4-1'))
  assert.ok(!preset('qwen-intl').models.includes('qwen-long'))
})

test('search matches model IDs, aliases and provider descriptions', () => {
  const find = query => PROVIDERS.filter(p => matchesProvider(p, query, p.desc)).map(p => p.id)
  assert.deepEqual(find('豆包'), ['doubao', 'byteplus'])
  assert.deepEqual(find('  KIMI-K3 '), ['moonshot', 'kimi'])
  assert.deepEqual(find('qwen-long'), ['qwen'])
  assert.deepEqual(find('gpt-6.3-astra'), ['openai'])
})

test('a custom URL or protocol cannot inherit official key discovery, including namesakes', () => {
  const g = channel(preset('google'))
  assert.equal(presetForChannel({...g, baseUrl:'https://generativelanguage.googleapis.com/v1beta/'}).id, 'google')
  for (const p of PROVIDERS) {
    assert.equal(presetForChannel({...channel(p), baseUrl: 'https://example.org/v1'}), undefined)
    assert.equal(presetForChannel({...channel(p), isCustom:true}), undefined)
    assert.equal(presetForChannel({...channel(p), vendorType: 'Local'}), undefined)
  }
  assert.deepEqual(PROVIDERS.filter(p => p.discover).map(p => p.id).sort(),
    ['anthropic', 'deepseek', 'google', 'kimi', 'mistral', 'moonshot', 'openai', 'xai'])
})

test('Azure requires a resource and a deployment, not a public model ID', () => {
  const p = preset('azure')
  for (const bad of ['', 'name/path', 'a.evil', '-abc', 'a-', 'a@b']) assert.equal(azureEndpoint(bad), '')
  const baseUrl = azureEndpoint('team-01')
  assert.equal(baseUrl, 'https://team-01.openai.azure.com/openai/v1')
  assert.equal(presetForChannel({...channel(p), baseUrl}), p)
  assert.deepEqual(initialModels(p), [])
})

test('saved defaults survive catalog expansion, remote results, partial bulk edits and re-opening', () => {
  const p = preset('deepseek')
  const saved = channel(p)
  const selected = initialModels(p, saved)
  assert.deepEqual(selected, ['my-model', 'old'])
  assert.deepEqual(modelOptions(p, selected, saved.models, ['remote', 'deepseek-flash', 'remote']),
    ['my-model', 'old', 'remote', 'deepseek-flash', 'deepseek-v4-pro'])
  const withRemote = selectModels(selected, ['remote', 'old'], true)
  assert.deepEqual(selectModels(withRemote, ['old'], false), ['my-model', 'remote'])
  assert.deepEqual(initialModels(p, {...saved, models: withRemote}), ['my-model', 'old', 'remote'])
  assert.deepEqual(initialModels({...p, isCustom:true}), p.models)
  assert.deepEqual(saved.models, ['my-model', 'old'])
})

test('duplicate names use separate agent identities even after reopening a saved channel', () => {
  const qwen = preset('qwen')
  const custom = {...qwen, id: 'custom_1', isCustom: true, baseUrl: 'https://example.org/api'}
  const saved = {...channel(custom), providerId: custom.id}
  assert.equal(matchesCustomChannel(custom, saved), true)
  assert.equal(presetForChannel(saved), undefined)
  const name = channelName(qwen, [saved])
  assert.equal(name, 'Qwen (2)')
  const official = {...channel(qwen), name, providerId: qwen.id}
  assert.equal(presetForChannel(official), qwen)
  assert.equal(matchesCustomChannel(custom, official), false)
  assert.equal(presetForChannel({...official, baseUrl: custom.baseUrl}), undefined)
  assert.equal(presetForChannel({...channel(preset('openai')), name:'OpenAI 官方', baseUrl:''}).id, 'openai')
})
