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
    before() {}, setAttribute() {}, removeAttribute() {}, querySelector() {}, style: {},
    addEventListener(type, handler) { this[type] = handler },
  }
  await runInNewContext('(async () => {' + script + '})()', {
    isWindowsPlatform: () => windows,
    window: { __TAURI_IPC__: true },
    document: {
      documentElement: { classList: { toggle() {} } }, getElementById,
      querySelectorAll: selector => selector === '[role="tab"]' ? ['quota', 'usage'].map(id => Object.assign(getElementById(id), { id })) : [],
      querySelector() {}, addEventListener() {},
    },
    appWindow: { listen(event, handler) { events[event] = handler }, emit() {} },
    invoke: (name, data) => calls.push([name, data.page]),
  })
  return {
    calls,
    open(id) { elements[id].onclick() },
    reset() { events['tray-reset']({}); return elements.content.innerHTML },
    show(payload, permissions = { quotaAllowed: true, usageAllowed: true, localAllowed: true }) {
      events['island-data']({ payload: { ...payload, ...permissions } })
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

test('permissions default to off and revocation clears cached tray data', async () => {
  const view = await tray()
  const frame = { quota, localCalls: ['codex'], recentLocalIds: ['cursor'] }
  assert.match(view.show(frame, {}), /未开启额度查询/)
  assert.match(view.show(frame), /ChatGPT Plus.*Codex.*任务中/)
  const limited = view.show(frame, { localAllowed: false, quotaAllowed: true })
  assert.match(limited, /ChatGPT Plus/)
  assert.doesNotMatch(limited, /Codex|任务中|cursor/)
  const cleared = view.reset()
  assert.match(cleared, /未开启额度查询/)
  assert.doesNotMatch(cleared, /ChatGPT Plus/)
  view.open('usage')
  assert.match(view.show({}, {}), /未开启用量统计/)
  assert.match(view.show(frame, { usageAllowed: true }), /正在读取本机用量/)
})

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

test('dashboard and settings shortcuts are available in both island modes', async () => {
  for (const windows of [true, false]) {
    const view = await tray(windows)
    view.open('dashboard')
    view.open('settings')
    assert.deepEqual(view.calls, [['open_main_window', 'workbench'], ['open_main_window', 'settings']])
  }
})

test('shared sources appear once and old calls cannot override a local task', async () => {
  const view = await tray()
  const channel = { ...local, channelId: 8, target: 'channel/8', provider: 'Shared' }
  const other = { ...channel, id: 'cursor', name: 'Cursor' }
  const result = view.show({ quota: { ...quota, installed: [codex, { id: 'cursor', name: 'Cursor' }] },
    agentPlans: [channel, other], localCalls: ['codex'], recentLocalIds: ['cursor'],
    gatewayCalls: [{ id: 'codex', name: 'Codex', channelId: 8, calling: true }] })
  assert.equal(result.match(/data-api-quota=/g).length, 1)
  const [subscription, shared] = cards(result)
  assert.match(subscription, /ChatGPT Plus.*正在调用.*Codex.*任务中/)
  assert.match(shared, /API · Shared/)
  assert.doesNotMatch(shared, /正在调用|Cursor/)
  assert.match(result, /近 5 分钟.*Cursor/)
  const ended = view.show({ quota, localCalls: [], recentLocalIds: ['codex'] })
  assert.match(ended, /近 5 分钟.*Codex/)
  assert.doesNotMatch(ended, /正在调用|请求中|任务中/)
})

test('same-named channels stay separate and do not claim a local task', async () => {
  const view = await tray()
  const first = { ...local, target: 'channel/1', channelId: 1 }
  const second = { ...local, target: 'channel/2', channelId: 2 }
  const result = view.show({ quota, agentPlans: [first, second], localCalls: ['codex'] })
  assert.equal(result.match(/API · OpenAI/g).length, 2)
  assert.equal(result.match(/正在调用/g).length, 1)
  assert.match(cards(result)[0], /ChatGPT Plus.*正在调用.*Codex/)
})

test('local API tasks are deduplicated and unverified callers stay unassigned', async () => {
  const view = await tray()
  const team = { ...codex, channelId: 3, mode: 'subscription', provider: 'Partner', plan: 'Team' }
  const installed = [codex, { id: 'workbuddy', name: 'WorkBuddy' }]
  const result = view.show({ quota: { ...quota, installed }, agentPlans: [team, local], localCalls: ['codex', 'codex', 'workbuddy'] })
  const [api, subscription] = cards(result)
  assert.match(api, /API · OpenAI.*正在调用.*Codex.*任务中/)
  assert.match(subscription, /Partner · Team/)
  assert.doesNotMatch(subscription, /正在调用/)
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
    recentLocalIds: ['codex', '<Cursor>'] })
  assert.match(result, /<strong>ChatGPT<\/strong>.*任务中.*近 5 分钟.*&lt;Cursor&gt;/)
  assert.doesNotMatch(result, /Plus|Pro|<Cursor>|近 5 分钟.*Codex/)
})

test('compact island uses a readable plan before an active tool without limits', async () => {
  const view = await tray(false)
  const result = view.show({ quota, localCalls: ['workbuddy'], activeAgentIds: ['workbuddy'] })
  assert.match(result, /ChatGPT Plus.*周额度.*剩 14%/)
  assert.doesNotMatch(result, /WorkBuddy|Codex CLI/)
})

test('legacy counters do not supply account readings', async () => {
  const view = await tray()
  const source = { ...codex, channelId: 1, mode: 'subscription', provider: 'Partner', plan: 'Team' }
  const agent = { agentType: 'codex', name: 'Legacy', channelId: 1, dailyLimit: 10, dailyUsed: 4, quotaUnit: 'credits' }
  const result = view.show({ quota, agentPlans: [source], agents: [agent, { ...agent, agentType: 'cursor' }] })
  assert.doesNotMatch(result, /剩余 6 积分|Legacy/)
  assert.match(result, /ChatGPT Plus.*周额度.*Partner · Team/)
})

test('configured API balances lead without attributing recent tasks to a channel', async () => {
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
  const live = { ...snapshot, localCalls: ['codex'] }
  assert.match(view.show(live), /API · Team.*API · Other.*共 500.*25%.*ChatGPT Plus.*正在调用.*Codex/)
  assert.match(pill.show(live), /API · Team.*0/)
})

test('unconfigured API offers setup and never inherits an old agent limit', async () => {
  const view = await tray()
  const pill = await tray(false)
  const route = { ...local, provider: 'Team', target: 'channel/4', channelId: 4 }
  const data = { quota, agentPlans: [route],
    agents: [{ channelId: 4, agentType: 'codex', weeklyLimit: 100, weeklyUsed: 5, quotaUnit: 'credits' }] }
  const html = view.show(data)
  assert.match(html, /ChatGPT Plus.*API · Team.*配置额度或金额/)
  assert.doesNotMatch(html, /95 积分/)
  assert.match(pill.show(data), /ChatGPT Plus.*14%/)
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

test('cached plans on cold start survive a closed client with no live activity', async () => {
  const view = await tray()
  const cached = { ...quota, checked:0, cached:true, codexChecked:now-3600, installed:[codex,
    {id:'minimax',name:'MiniMax Code',plan:'Build',checked:now-4800,cached:true,
      windows:[{minutes:300,remaining:68,reset:now+300},{minutes:10080,remaining:42,reset:now-1}]}] }
  const html = view.show({quota:cached, balances:[{name:'Relay',remaining:0,unit:'USD',checked:now-600}]})
  assert.equal((html.match(/上次读取/g) ?? []).length,3)
  assert.match(html,/14%/)
  assert.match(html,/68%/)
  assert.doesNotMatch(html,/42%|正在调用/)
  assert.match(html,/Relay.*0 USD/)
  assert.doesNotMatch(view.show({quota:cached},{quotaAllowed:false}),/Relay|14%|68%/)
})
