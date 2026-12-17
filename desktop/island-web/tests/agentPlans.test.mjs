import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

const html = readFileSync(new URL('../floating-island.html', import.meta.url), 'utf8')
const script = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1]
  .replace(/^import .*$/gm, '')
  .replace(/const \{ appWindow \} = await import\(.*\);/, '')

// Load the real HTML entrypoint with just the Tauri bridge and DOM used by the quota tab.
async function tray(windows = true) {
  const calls = [], events = {}, elements = {}
  const getElementById = id => elements[id] ??= {
    before() {}, setAttribute() {}, querySelector() {}, style: {},
    addEventListener(type, handler) { this[type] = handler },
  }
  await runInNewContext('(async () => {' + script + '})()', {
    isWindowsPlatform: () => windows,
    window: { __TAURI_IPC__: true },
    document: {
      documentElement: { classList: { toggle() {} } }, getElementById,
      querySelectorAll: () => [], querySelector() {}, addEventListener() {},
    },
    appWindow: { listen(event, handler) { events[event] = handler }, emit() {} },
    invoke: (name, data) => calls.push([name, data.page]),
  })
  return {
    calls,
    show(payload) {
      events['island-data']({ payload })
      return windows ? elements.content.innerHTML : elements['pill-content'].innerHTML
    },
    click(apiQuota) {
      elements.content.click({ target: { closest: selector =>
        selector === '[data-api-quota]' ? { dataset: { apiQuota } } : null } })
    },
  }
}

const codex = { id: 'codex', name: 'Codex CLI' }
const now = Math.floor(Date.now() / 1000)
const quota = { checked: now, installed: [codex], plan: 'ChatGPT Plus',
  windows: [{ minutes: 10080, remaining: 14, reset: now + 3600 }] }
const local = { ...codex, mode: 'api', provider: 'OpenAI', target: 'local/codex/openai' }
const cards = html => [...html.matchAll(/<section class="card">(.*?)<\/section>/gs)].map(match => match[1])

test('subscriptions lead with the tier and retain reset meters, with agents below', async () => {
  const view = await tray()
  const result = view.show({ quota, agentPlans: [{ ...codex, mode: 'subscription' }], localCalls: ['codex'] })
  assert.match(cards(result)[0], /<strong>ChatGPT Plus<\/strong>.*周额度.*剩余 14%.*重置.*正在调用.*Codex.*任务中/)
  assert.equal(cards(result).length, 1)
  assert.equal(result.match(/ChatGPT Plus/g).length, 1)
  assert.doesNotMatch(result, /配置额度|指引/)
  const unknown = view.show({ quota: { checked: now, installed: [codex] }, agentPlans: [], localCalls: [] })
  assert.doesNotMatch(unknown, /订阅套餐|API ·|ChatGPT Plus/)
  assert.match(unknown, /暂未获取额度/)
})

test('a local API replaces cached subscription windows and opens the matching budget editor', async () => {
  const view = await tray()
  const result = view.show({ quota, agentPlans: [local] })
  assert.match(result, /API · OpenAI.*data-api-quota="local\/codex\/openai"/)
  assert.doesNotMatch(result, /ChatGPT Plus|剩余|指引|暂未获取/)
  view.click(local.target)
  view.click('channel/2?admin')
  assert.deepEqual(view.calls, [['open_main_window', 'api-quota/local/codex/openai']])
})

test('channel API rows preserve zero, escape text and coexist with a separate subscription', async () => {
  const view = await tray()
  const channel = { ...local, target: 'channel/1', provider: '<test>',
    balance: { name: '余额', remaining: 0, limit: 12, unit: 'USD' } }
  const channels = [channel, { ...local, target: 'channel/2' }]
  const result = view.show({ quota, agentPlans: channels })
  assert.match(result, /ChatGPT Plus/)
  assert.match(result, /API · &lt;test&gt;.*剩余 0 USD.*共 12/)
  assert.equal(result.match(/data-api-quota=/g).length, 2)
  view.click(channel.target)
  assert.deepEqual(view.calls, [['open_main_window', 'api-quota/channel/1']])
  const apiOnly = view.show({ quota: { checked: now, installed: [codex] }, agentPlans: channels })
  assert.equal(apiOnly.match(/data-api-quota=/g).length, 2)
  assert.doesNotMatch(apiOnly, /Codex CLI/)
  assert.doesNotMatch(apiOnly, /指引|暂未获取/)
})

test('known API plans are available while local quotas load and invalid targets cannot inject markup', async () => {
  const view = await tray()
  const result = view.show({ agentPlans: [local, { ...local, target: 'channel/1" onclick="alert()' }] })
  assert.match(result, /data-api-quota="local\/codex\/openai"/)
  assert.doesNotMatch(result, /onclick=/)
})

test('linked subscription is read-only and separate from a local API', async () => {
  const view = await tray()
  const plan = { ...codex, channelId: 3, mode: 'subscription', provider: 'Demo', plan: 'Team',
    balance: { name: 'Demo', remaining: 34, unit: 'credits' } }
  const result = view.show({ quota, agentPlans: [plan, local] })
  assert.match(result, /<strong>Demo · Team<\/strong>.*剩余 34 积分/)
  assert.equal(result.match(/data-api-quota=/g).length, 1)
  assert.doesNotMatch(result, /ChatGPT Plus/)
})

test('shared sources appear once and calls match only their actual channel', async () => {
  const view = await tray()
  const channel = { ...local, channelId: 8, target: 'channel/8', provider: 'Shared' }
  const other = { ...channel, id: 'cursor', name: 'Cursor' }
  const live = { id: 'codex', name: 'Codex Desktop', channelId: 8, calling: true }
  const result = view.show({ quota: { ...quota, installed: [codex, { id: 'cursor', name: 'Cursor' }] },
    agentPlans: [channel, other], localCalls: ['codex'],
    gatewayCalls: [live, live, { ...live, id: 'cursor', name: 'Cursor', calling: false }] })
  assert.equal(result.match(/data-api-quota=/g).length, 1)
  assert.equal(result.match(/Codex Desktop/g).length, 1)
  const [shared, subscription] = cards(result)
  assert.match(shared, /API · Shared.*正在调用.*Codex Desktop.*请求中/)
  assert.doesNotMatch(shared, /任务中|Cursor/)
  assert.match(subscription, /ChatGPT Plus.*正在调用.*Codex.*任务中/)
  assert.doesNotMatch(subscription, /Codex Desktop|Cursor/)
  assert.match(result, /近 5 分钟.*Cursor/)
  assert.doesNotMatch(result, /<details>/)
  const ended = view.show({ quota, localCalls: [], gatewayCalls: [{ ...live, calling: false }] })
  assert.match(ended, /近 5 分钟.*Codex Desktop/)
  assert.doesNotMatch(ended, /正在调用|请求中|任务中/)
  const unknown = view.show({ quota, gatewayCalls: [{ ...live, channelId: undefined, name: '<test>' }] })
  assert.match(unknown, /未匹配额度.*&lt;test&gt;.*请求中/)
  assert.doesNotMatch(unknown, /正在调用|<test>/)
  assert.doesNotMatch(cards(unknown).slice(0, 2).join(''), /&lt;test&gt;/)
})

test('same-named channels keep separate active agents and a shared balance lists every caller once', async () => {
  const view = await tray()
  const first = { ...local, target: 'channel/1', channelId: 1 }
  const second = { ...local, target: 'channel/2', channelId: 2 }
  const cursor = { id: 'cursor', name: 'Cursor', channelId: 1, calling: true }
  const cli = { id: 'codex', name: 'Codex', channelId: 1, calling: true }
  const other = { ...cli, channelId: 2 }
  const agentPlans = [first, { ...first, id: 'cursor', name: 'Cursor' }, second]
  const result = view.show({ quota, agentPlans, gatewayCalls: [other, cursor, cli, cursor] })
  const [one, two, subscription] = cards(result)
  assert.match(one, /channel\/1.*正在调用.*Cursor.*请求中.*Codex.*请求中/)
  assert.match(two, /channel\/2.*正在调用.*Codex.*请求中/)
  assert.doesNotMatch(subscription, /正在调用/)
  assert.equal(result.match(/Cursor/g).length, 1)
  assert.equal(result.match(/正在调用/g).length, 2)
  assert.equal(result.match(/API · OpenAI/g).length, 2)
  const ended = view.show({ gatewayCalls: [other, { ...cursor, calling: false }] })
  assert.match(ended, /channel\/2.*正在调用.*Codex.*请求中/)
  assert.match(ended, /近 5 分钟.*Cursor/)
  assert.equal(ended.match(/正在调用/g).length, 1)
})

test('local API and routed subscription match only live callers with a known source', async () => {
  const view = await tray()
  const team = { ...codex, channelId: 3, mode: 'subscription', provider: 'Partner', plan: 'Team' }
  const installed = [codex, { id: 'workbuddy', name: 'WorkBuddy' }]
  const result = view.show({ quota: { ...quota, installed }, agentPlans: [team, local], localCalls: ['codex', 'codex', 'workbuddy'],
    gatewayCalls: [{ id: 'codex', name: 'Codex Desktop', channelId: 3, calling: true }] })
  const [api, subscription] = cards(result)
  assert.match(api, /API · OpenAI.*正在调用.*Codex.*任务中/)
  assert.match(subscription, /Partner · Team.*正在调用.*Codex Desktop.*请求中/)
  assert.doesNotMatch(api + subscription, /WorkBuddy/)
  assert.match(result, /未匹配额度.*WorkBuddy.*任务中/)
  assert.equal(result.match(/任务中/g).length, 2)
})

test('MiniMax tier names stay distinct and never imply current activity', async () => {
  const view = await tray()
  const mini = { id: 'minimax', name: 'MiniMax Code', plan: 'M Plan · Build',
    windows: [{ minutes: 300, remaining: 100 }, { minutes: 10080, remaining: 0 }] }
  const cli = { id: 'mmx', name: 'MiniMax Token Plan · mmx', windows: [{ minutes: 300, remaining: 29 }] }
  const installed = [mini, cli, { id: 'workbuddy', name: 'WorkBuddy' }]
  const result = view.show({ quota: { checked: now, installed }, recentLocalIds: ['minimax'],
    agents: [{ agentType: 'cursor', name: 'Cursor', status: 'Running' }] })
  assert.match(result, /<strong>MiniMax Build<\/strong>.*5 小时.*剩余 100%.*周额度.*剩余 0%.*MiniMax Token Plan · mmx.*29%/)
  assert.match(result, /近 5 分钟.*MiniMax Code.*<details>.*WorkBuddy/)
  assert.doesNotMatch(result, /正在调用/)
  assert.doesNotMatch(result, /Cursor/)
  const token = view.show({ quota: { checked: now, installed: [{ ...mini, plan: 'Token Plan · Plus' }] },
    localCalls: ['minimax'], recentLocalIds: ['minimax'] })
  assert.match(token, /<strong>MiniMax Token Plan · Plus<\/strong>.*正在调用.*MiniMax Code/)
  assert.doesNotMatch(token, /近 5 分钟/)
})

test('only explicit activity is live and legacy timestamps have no inferred source', async () => {
  const view = await tray()
  const result = view.show({ quota, activeAgentIds: ['codex'] })
  assert.match(result, /近 5 分钟.*Codex/)
  assert.doesNotMatch(result, /正在调用/)
  assert.doesNotMatch(result.split('近 5 分钟').pop(), /ChatGPT Plus/)
  assert.doesNotMatch(view.show({ quota, activeAgentIds: [], localCalls: [], recentLocalIds: [] }), /近 5 分钟|Codex CLI/)
})

test('detected activity does not guess a missing tier, duplicate recent callers or expose unsafe agent names', async () => {
  const view = await tray()
  const result = view.show({ quota: { ...quota, plan: undefined }, localCalls: ['codex'],
    gatewayCalls: [{ id: 'codex', name: 'Codex', calling: false }, { id: 'cursor', name: '<Cursor>', calling: false }] })
  assert.match(result, /<strong>ChatGPT<\/strong>.*任务中.*近 5 分钟.*&lt;Cursor&gt;/)
  assert.doesNotMatch(result, /Plus|Pro|<Cursor>|近 5 分钟.*Codex/)
})

test('compact island uses a readable plan before an active tool without limits', async () => {
  const view = await tray(false)
  const result = view.show({ quota, localCalls: ['workbuddy'], activeAgentIds: ['workbuddy'] })
  assert.match(result, /ChatGPT Plus.*周额度.*剩 14%/)
  assert.doesNotMatch(result, /WorkBuddy|Codex CLI/)
})

test('legacy counters are folded into the same channel, without swallowing unrelated limits', async () => {
  const view = await tray()
  const source = { ...codex, channelId: 1, mode: 'subscription', provider: 'Partner', plan: 'Team' }
  const agent = { agentType: 'codex', name: 'Legacy', channelId: 1, dailyLimit: 10, dailyUsed: 4, quotaUnit: 'credits' }
  const result = view.show({ quota, agentPlans: [source], agents: [agent, { ...agent, agentType: 'cursor' }] })
  assert.equal(result.match(/剩余 6 积分/g).length, 1)
  assert.match(result, /ChatGPT Plus.*周额度.*Partner · Team.*日额度.*剩余 6 积分/)
})

test('one gateway request and its local task appear once, using the confirmed channel', async () => {
  const view = await tray()
  const channel = { ...local, channelId: 8, target: 'channel/8', provider: 'Shared' }
  const live = { id: 'codex', name: 'Codex', channelId: 8, calling: true }
  const result = view.show({ quota, agentPlans: [channel], localCalls: ['codex'], gatewayCalls: [live] })
  assert.match(cards(result)[0], /API · Shared.*正在调用.*Codex.*请求中/)
  assert.doesNotMatch(cards(result)[1], /正在调用/)
  assert.doesNotMatch(result, /任务中/)
})

test('configured API balances lead, with the exact live route first in the tray and pill', async () => {
  const view = await tray()
  const pill = await tray(false)
  const team = { id: 'channel/4', name: 'Team', mode: 'api', target: 'channel/4', channelId: 4,
    provider: 'Team', manual: true, balance: { name: 'Team', unit: 'CNY', remaining: 0, limit: 100 } }
  const other = { id: 'cursor', name: 'Cursor', mode: 'api', target: 'channel/7', channelId: 7,
    provider: 'Other', balance: { name: 'Other', unit: 'tokens', remaining: 125, limit: 500 } }
  const snapshot = { quota, agentPlans: [team, other] }
  const idle = view.show(snapshot)
  assert.match(idle, /API · Team.*手动设置.*剩余 0 CNY.*API · Other.*剩余 125 Token.*ChatGPT Plus/)
  assert.doesNotMatch(idle, /正在调用|未匹配额度|近 5 分钟/)
  assert.doesNotMatch(idle, /<details>/)
  const live = { ...snapshot, gatewayCalls: [{ id: 'cursor', name: 'Cursor', calling: true, channelId: 7 }] }
  assert.match(view.show(live), /API · Other.*共 500.*25%.*正在调用.*Cursor.*API · Team.*ChatGPT Plus/)
  assert.match(pill.show(live), /API · Other.*125/)
})

test('live API without a balance offers setup and never inherits an old agent limit', async () => {
  const view = await tray()
  const pill = await tray(false)
  const route = { ...local, provider: 'Team', target: 'channel/4', channelId: 4 }
  const data = { quota, agentPlans: [route],
    gatewayCalls: [{ id: 'codex', name: 'Codex', calling: true, channelId: 4 }],
    agents: [{ channelId: 4, agentType: 'codex', weeklyLimit: 100, weeklyUsed: 5, quotaUnit: 'credits' }] }
  const html = view.show(data)
  assert.match(html, /API · Team.*配置额度或金额.*正在调用.*Codex.*请求中.*ChatGPT Plus/)
  assert.doesNotMatch(html, /95 积分/)
  assert.match(pill.show(data), /API · Team.*配置额度或金额/)
})

test('the pill keeps tiny API amounts and a nonzero balance never reads as 0%', async () => {
  const view = await tray()
  const pill = await tray(false)
  const balance = { name: 'OpenAI', unit: 'USD', remaining: 0.000001, limit: 25 }
  const frame = { quota, localCalls: ['codex'], agentPlans: [{ ...local, manual: true, balance }] }
  assert.match(pill.show(frame), /API · OpenAI.*0\.000001USD/)
  assert.match(view.show(frame), /0\.000001 USD.*共 25 · &lt;0\.01%/)
  assert.doesNotMatch(view.show(frame), /ChatGPT Plus/)
})
