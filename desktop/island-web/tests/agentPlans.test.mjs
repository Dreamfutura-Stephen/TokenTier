import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

const html = readFileSync(new URL('../floating-island.html', import.meta.url), 'utf8')
const script = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1]
  .replace(/^import .*$/gm, '')
  .replace(/const \{ appWindow \} = await import\(.*\);/, '')

// Load the real HTML entrypoint with just the Tauri bridge and DOM used by the quota tab.
async function tray(windows = true, overrides = {}) {
  const calls = [], events = {}, elements = {}, groups = []
  const chart = { querySelector() { return { focus() {} } }, querySelectorAll() { return [] } }
  const getElementById = id => elements[id] ??= {
    offsetWidth: 0, clientWidth: 0,
    before() {}, setAttribute() {}, removeAttribute() {}, querySelectorAll(selector) {
      if (selector !== '.quota-channel') return []
      groups.length = 0
      for (const match of this.innerHTML.matchAll(/<details class="quota-channel"( open)?>/g)) groups.push({ open: !!match[1] })
      return groups
    }, querySelector(selector) {
      if (selector === '.usage-trend') return chart
      if (selector === '.usage-calendar') return { ...chart }
    }, style: {},
    addEventListener(type, handler) { this[type] = handler },
  }
  await runInNewContext('(async () => {' + script + '})()', {
    isWindowsPlatform: () => windows,
    matchMedia: () => ({ matches: true }),
    usageCalendar: () => ({ days: [], weeks: 0 }),
    modelColorOrder: rows => new Map(rows.sort((a,b) => b.totalTokens - a.totalTokens).map((row, i) => [row.model, i])),
    seriesColor: i => 'color' + i,
    window: { __TAURI_IPC__: true },
    document: {
      documentElement: { classList: { toggle() {} } }, getElementById,
      querySelectorAll: selector => selector === '[role="tab"]' ? ['quota', 'usage'].map(id => Object.assign(getElementById(id), { id })) : [],
      querySelector() {}, addEventListener() {},
    },
    appWindow: { listen(event, handler) { events[event] = handler }, emit() {} },
    invoke: (name, data) => calls.push([name, data.page]),
    ...overrides,
  })
  return {
    calls, elements, groups, events,
    open(id) { elements[id].onclick() },
    expand() { events['island-expand'](); return elements.content.innerHTML },
    collapse() { events['island-collapse']() },
    chart,
    select(key, value) {
      chart.onclick({ target: { closest: selector => selector === '[data-' + key + ']'
        ? { dataset: { [key]: value } } : null } })
      return chart.innerHTML
    },
    reset() { events['tray-reset']({}); return elements.content.innerHTML },
    show(payload, permissions = { quotaAllowed: true, usageAllowed: true, localAllowed: true }) {
      events['island-data']({ payload: { lang: 'zh', ...payload, ...permissions } })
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

test('the Windows tray and compact island follow Pro tier changes without guessing a tier', async () => {
  for (const view of [await tray(), await tray(false)]) {
    for (const plan of ['ChatGPT Pro 100', 'ChatGPT Pro 200', 'ChatGPT Pro 500', 'ChatGPT Pro']) {
      const html = view.show({ quota: { ...quota, plan } })
      assert.deepEqual(html.match(/ChatGPT Pro(?: \d+)?/g), [plan])
      assert.match(html, /14%/)
    }
  }
})

test('numbered accounts split identical subscriptions and calls in the tray and compact pill', async () => {
  const previous = { id: 'codex', number: 1, multiple: true, current: false, checked: now,
    plan: 'ChatGPT Pro 200', windows: [{ minutes: 300, remaining: 7 }] }
  const current = { ...previous, number: 2, current: true, windows: [{ minutes: 300, remaining: 81 }] }
  const expired = { ...previous, number: 3, windows: [{ minutes: 300, remaining: 0, reset: now }] }
  const frame = { quota: { ...quota, accounts: [previous, current, expired] }, localCalls: ['codex'],
    planActivity: [1, 2].map(n => ({ source: 'subscription/codex/' + n, agent: 'codex', tokens: 10 * n, calls: 1, seconds: 60 })) }
  const view = await tray()
  const rows = cards(view.show(frame))
  assert.equal(rows.length, 2)
  assert.match(rows[0], /ChatGPT Pro 200（2号）.*81%.*正在调用.*20 Token/)
  assert.match(rows[1], /ChatGPT Pro 200（1号）.*上次读取.*7%/)
  assert.doesNotMatch(rows[1], /正在调用|Token|agent-usage/)
  const pill = (await tray(false)).show(frame)
  assert.match(pill, /200（2号）.*81%.*200（1号）.*上次读取.*7%/)
  assert.doesNotMatch(pill, /Plus|14%|3号/)
  const offline = view.show({ ...frame, quota: { ...quota, accounts: [previous] } })
  assert.match(offline, /未匹配额度/)
  assert.doesNotMatch(offline, /正在调用|Plus/)
  const single = view.show({ ...frame, quota: { ...quota, accounts: [{ ...current, multiple: false }] } })
  assert.match(single, /ChatGPT Pro 200<.*20 Token/)
  assert.doesNotMatch(single, /号|10 Token/)
})

test('switching to an account with no windows never borrows the previous login’s quota or unscoped calls', async () => {
  const view = await tray()
  const update = current => {
    const accounts = [1, 2].map(number => ({ id: 'codex', number, multiple: true, checked: now,
      plan: 'ChatGPT Pro 200', current: number === current, windows: number === 1 ? quota.windows : [] }))
    return cards(view.show({ quota: { ...quota, accounts }, localCalls: ['codex'],
      planActivity: [{ source: 'subscription/codex', agent: 'codex', tokens: 500, calls: 2, seconds: 5 }] }))
  }
  assert.match(update(1)[0], /200<.*14%.*正在调用/)
  const [before, after] = update(2)
  assert.match(before, /200（1号）.*上次读取/)
  assert.doesNotMatch(before, /正在调用/)
  assert.match(after, /200（2号）.*暂未获取额度.*正在调用/)
  assert.doesNotMatch(after, /14%|500 Token/)
  assert.doesNotMatch(update(null)[0], /正在调用/)
  assert.match(update(1)[0], /200<.*14%.*正在调用/)
})

test('cached subscription accounts do not claim API calls or another provider’s number', async () => {
  const view = await tray()
  const previous = { id: 'codex', current: false, number: 1, checked: now, windows: quota.windows, plan: 'ChatGPT Pro 100' }
  const mini = { ...previous, id: 'minimax', current: true, plan: 'M Plan · Build' }
  const rows = cards(view.show({ quota: { ...quota, accounts: [previous, mini] }, agentPlans: [local],
    localCalls: ['codex', 'minimax'] }))
  assert.equal(rows.length, 3)
  assert.match(rows[0], /API · OpenAI.*正在调用.*Codex/)
  assert.match(rows[1], /ChatGPT Pro 100<.*上次读取/)
  assert.doesNotMatch(rows[1], /正在调用/)
  assert.match(rows[2], /MiniMax Build<.*正在调用.*MiniMax Code/)
})

test('the tray keeps separate Pro tiers in the same usage bar', async () => {
  const view = await tray()
  view.show({ usage: { checked: now, buckets: [[now, 60, 3]], plans: {
    'ChatGPT Pro 100': [[now, 10, 1]], 'ChatGPT Pro 200': [[now, 20, 1]], 'ChatGPT Pro 500': [[now, 30, 1]],
  } } })
  view.open('usage')
  const plans = view.select('dimension', 'plans')
  assert.match(plans, /flex-grow:30.*flex-grow:20.*flex-grow:10.*ChatGPT Pro 500.*ChatGPT Pro 200.*ChatGPT Pro 100/)
})

test('plan usage translates an inferred subscription and keeps its account number', async () => {
  const view = await tray()
  view.show({ lang: 'en', usage: { checked: now, buckets: [[now, 30, 2]], plans: {
    'MiniMax Build（推定）': [[now, 20, 1]], 'MiniMax Build（2号）（推定）': [[now, 10, 1]],
  } } })
  view.open('usage')
  const plans = view.select('dimension', 'plans')
  assert.match(plans, /MiniMax Build \(inferred\).*MiniMax Build #2 \(inferred\)/)
})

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
  assert.doesNotMatch(result, /近 5 分钟|Cursor/)
  const ended = view.show({ quota, localCalls: [], recentLocalIds: ['codex'] })
  assert.match(ended, /ChatGPT Plus.*14%/)
  assert.doesNotMatch(ended, /正在调用|请求中|任务中|近 5 分钟|Codex/)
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
  assert.match(result, /<details>.*WorkBuddy/)
  assert.doesNotMatch(result, /近 5 分钟|MiniMax Code/)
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
  assert.match(result, /ChatGPT Plus.*14%/)
  assert.doesNotMatch(result, /近 5 分钟|Codex|正在调用/)
  assert.doesNotMatch(view.show({ quota, activeAgentIds: [], localCalls: [], recentLocalIds: [] }), /近 5 分钟|Codex CLI/)
})

test('detected activity does not guess a missing tier, duplicate recent callers or expose unsafe agent names', async () => {
  const view = await tray()
  const result = view.show({ quota: { ...quota, plan: undefined }, localCalls: ['codex', '<Cursor>'],
    recentLocalIds: ['codex', '<Cursor>'] })
  assert.match(result, /<strong>ChatGPT<\/strong>.*任务中.*未匹配额度.*&lt;Cursor&gt;/)
  assert.doesNotMatch(result, /Plus|Pro|<Cursor>|近 5 分钟/)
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

test('each plan keeps only live callers and matching cycle estimates until they stop', async () => {
  const view = await tray()
  const mini = { id: 'minimax', name: 'MiniMax Code', plan: 'M Plan · Build',
    windows: [{ minutes: 300, remaining: 93, reset: now + 2000 }, { minutes: 10080, remaining: 35, reset: now + 3000 }] }
  const stats = { source: 'subscription/minimax', agent: 'minimax', recent: true,
    calls: 54, tokens: 10000, seconds: 3730, windows: [
      { minutes: 300, reset: now + 1999, percent: 99 },
      { minutes: 300, reset: now + 2000, percent: 6.25, tokens: 700, calls: 3, seconds: 75 },
      { minutes: 10080, reset: now + 3000, percent: 65, tokens: 10000, calls: 54, seconds: 3730 },
    ] }
  const frame = {quota: {...quota, installed: [codex, mini]}, recentLocalIds: ['minimax','codex'],
    localCalls: ['codex','minimax'], planActivity: [stats, {...stats, agent:'codex', source:'subscription/codex', tokens:500, windows:[]} ] }
  const html = view.show(frame)
  const [pro, build] = cards(html)
  assert.match(pro, /Codex.*500 Token/)
  assert.doesNotMatch(pro, /MiniMax|近 5 分钟/)
  assert.match(build, /MiniMax Code.*正在调用.*1 小时 2 分.*54 次.*10K Token/)
  assert.match(build, /5 小时.*≈6.25%.*周额度.*≈65%/)
  assert.doesNotMatch(build, /≈99%|Codex/)
  assert.equal(html.match(/MiniMax Code/g)?.length, 1)
  const partial = view.show({ ...frame, localCalls: ['codex'] })
  assert.match(partial, /Codex.*500 Token.*MiniMax Build.*93%.*35%/)
  assert.doesNotMatch(partial, /MiniMax Code|10K Token|近 5 分钟|≈65%/)
  const stopped = view.show({ ...frame, localCalls: [] })
  assert.match(stopped, /ChatGPT Plus.*14%.*MiniMax Build.*93%.*35%/)
  assert.doesNotMatch(stopped, /Codex|MiniMax Code|Token|agent-usage|callers|activity-note|近 5 分钟/)
  const rotated = view.show({ ...frame, quota: { ...quota, installed: [codex, {
    ...mini, windows: [mini.windows[0], { ...mini.windows[1], reset: now + 4000 }] }] } })
  assert.match(rotated, /MiniMax Code.*3 次.*700 Token/)
  assert.doesNotMatch(rotated, /10K Token|≈65%/)
  const swapped = view.show({...frame,agentPlans:[local]})
  assert.doesNotMatch(swapped, /500 Token/)
  assert.doesNotMatch(view.show(frame,{quotaAllowed:true,localAllowed:false,usageAllowed:true}), /10K Token|近 5 分钟/)
  assert.doesNotMatch(view.show(frame,{quotaAllowed:true,localAllowed:true,usageAllowed:false}), /10K Token/)
})

test('usage tabs repartition one total, retaining the time range and unassigned rows', async () => {
  const view = await tray()
  const yesterday = new Date()
  yesterday.setDate(yesterday.getDate() - 1)
  const old = [Math.floor(yesterday.getTime() / 1000), 50, 1]
  const usage = { checked: now, buckets: [[now,100,3],old],
    models: { demo: [[now,100,3],old] },
    plans: { 'Plus <team>': [[now,100,3]], '': [old] },
    agents: { codex: [[now,80,2]], gemini: [[now,20,1]], '': [old] },
    tasks: { [`project:${now}:1:项目:<demo>`]: [[now,80,2]], [`codex:${now}:2`]: [[now,20,1]], '': [old] } }
  view.show({ usage }, { usageAllowed: true })
  view.open('usage')
  assert.match(view.chart.innerHTML, /data-dimension="models" aria-pressed="true".*demo/)
  const agents = view.select('dimension', 'agents')
  assert.match(agents, /<strong>100<.*flex-grow:80.*flex-grow:20.*Codex.*Gemini CLI/)
  assert.doesNotMatch(agents, /demo|未识别智能体/)
  assert.match(view.select('days', '7'), /<strong>150<.*未识别智能体/)
  const tasks = view.select('dimension', 'tasks')
  assert.match(tasks, /<strong>150<.*data-days="7" aria-pressed="true".*data-dimension="tasks" aria-pressed="true">任务/)
  assert.match(tasks, /flex-grow:80.*flex-grow:20.*项目:&lt;demo&gt; · \d+\/\d+ \d+:\d+:\d+.*未归类.*Codex · .*#2/)
  assert.doesNotMatch(tasks, /codex:|Gemini/)
  const plans = view.select('dimension', 'plans')
  assert.match(plans, /<strong>150<.*data-days="7" aria-pressed="true".*Plus &lt;team&gt;.*未识别套餐/)
  assert.doesNotMatch(plans, /<team>|Codex|Gemini/)
  view.show({ usage: { checked: now + 1, buckets: usage.buckets } }, { usageAllowed: true })
  assert.match(view.chart.innerHTML, /暂无套餐分组数据/)
  assert.doesNotMatch(view.chart.innerHTML, /Plus/)
})

test('task hover shows only that period’s sessions and restores the full list on exit', async () => {
  const view = await tray()
  const before = now - 2 * 86400
  const current = [now, 20, 2], previous = [before, 80, 4]
  view.show({ usage: { checked: now, buckets: [previous, current],
    tasks: { [`codex:${before}:1`]: [previous], [`codex:${now}:1`]: [current] } } })
  view.open('usage')
  view.select('days', '7')
  const rows = [0, 1].map(() => ({ cells: [{}, {}, {}, {}], classList: { toggle() {} } }))
  const bar = { dataset: { index: 6 }, setAttribute() {}, classList: { add() {} } }
  const list = { style: {}, offsetHeight: 60, querySelector: () => ({}) }
  view.chart.querySelector = selector => selector === '.model-list' ? list
    : selector === '.bar.active' ? null : { focus() {} }
  view.chart.querySelectorAll = selector => selector === '[data-index]' ? [bar] : rows
  view.select('dimension', 'tasks')
  bar.onmouseenter()
  assert.deepEqual(rows.map(row => row.hidden), [true, false])
  assert.equal(rows[1].cells[3].textContent, '100.0%')
  view.chart.onmouseleave()
  assert.deepEqual(rows.map(row => row.hidden), [false, false])
  assert.equal(rows[1].cells[3].textContent, '20.0%')
})

test('the same agent in two sources does not transfer recent activity to a new login', async () => {
  const view = await tray()
  const item = { source: 'subscription/codex', agent:'codex', calls: 2, seconds:60, tokens:80, recent:false }
  const channel = { ...local, channelId: 8, target: 'channel/8', provider: 'Shared' }
  const frame = { quota, agentPlans:[channel], recentLocalIds:['codex'],
    planActivity:[item, {...item, agent:'cursor', tokens:25, recent:true},
      {...item, source:channel.target, tokens:20, recent:true}] }
  assert.doesNotMatch(view.show(frame), /Codex|Cursor|Token|近 5 分钟/)
  const [pro, api] = cards(view.show({ ...frame, localCalls: ['codex'] }))
  assert.match(pro, /ChatGPT Plus.*正在调用.*80 Token/)
  assert.doesNotMatch(pro, /近 5 分钟|20 Token|Cursor|25 Token/)
  assert.match(api, /API · Shared/)
  assert.doesNotMatch(api, /正在调用|近 5 分钟|Token/)
})

test('live API usage ends with the local call without hiding the balance', async () => {
  const view = await tray()
  const frame = { quota, agentPlans: [{ ...local, balance: { remaining: 13, unit: 'USD' } }],
    planActivity: [{ source: local.target, agent: 'codex', tokens: 57, calls: 1, seconds: 60, recent: true }] }
  const active = view.show({ ...frame, localCalls: ['codex','codex'] })
  assert.match(active, /API · OpenAI.*13 USD.*Codex.*正在调用.*57 Token/)
  assert.equal(active.match(/正在调用/g).length, 1)
  const idle = view.show(frame)
  assert.match(idle, /API · OpenAI.*13 USD/)
  assert.doesNotMatch(idle, /正在调用|Codex|近 5 分钟|57 Token/)
})

test('compact quota groups readable plans and all windows, followed by standalone balances', async () => {
  const view = await tray(false)
  const mini = { id:'minimax', name:'MiniMax Code', plan:'M Plan · Build',
    windows:[{minutes:300,remaining:100},{minutes:10080,remaining:35},{minutes:1440,remaining:0},
      {minutes:60,remaining:99,reset:now-1}] }
  const team = { id:'cursor', mode:'api', provider:'Team', channelId:3, target:'channel/3',
    balance:{remaining:0,unit:'credits'} }
  const missing = { id:'claude', mode:'api', provider:'No balance', target:'local/claude/anthropic' }
  const data = {quota:{...quota,installed:[codex,mini]},localCalls:['claude'],
    agentPlans:[missing, team, {...team,id:'codex'}], balances:[{name:'Relay <B>',remaining:0.000001,unit:'CNY',checked:now-30}]}
  const html = view.show(data)
  assert.match(html,/API · Team.*0积分.*ChatGPT Plus.*14%.*MiniMax Build.*5 小时.*100%.*周额度.*35%.*日额度.*0%.*Relay &lt;B&gt;.*0\.000001CNY/)
  assert.doesNotMatch(html,/99%|No balance|<B>/)
  assert.equal(html.match(/API · Team/g).length,1)
  assert.equal(html.match(/MiniMax Build/g).length,1)
  assert.doesNotMatch(view.show(data,{}),/Team|Plus|Build|Relay/)
})

test('compact island plays a single horizontal pass and retains the cooldown across refreshes and reopening', async () => {
  const timers = new Set()
  const motion = { matches: false }
  const view = await tray(false, {
    matchMedia: () => motion,
    setTimeout(fn, delay) { const timer = { fn, delay }; timers.add(timer); return timer },
    clearTimeout(timer) { timers.delete(timer) },
    Date: class extends Date { static now() { return now * 1000 } },
  })
  const pill = view.elements['pill-content']
  const viewport = view.elements['pill-viewport']
  viewport.clientWidth = 478
  pill.offsetWidth = 478
  let pass
  pill.animate = (frames, options) => (pass = { frames, options, cancel() {} })
  view.show({ quota })
  assert.equal(timers.size, 0)
  pill.offsetWidth = 758
  const update = plan => view.show({ quota: { ...quota, plan } })
  update('ChatGPT Pro')
  const [first] = timers
  assert.equal(first.delay, 3000)
  update('ChatGPT Pro 200')
  assert.deepEqual([...timers], [first])
  timers.delete(first)
  first.fn()
  assert.equal(pass.frames.at(-1).transform, 'translateX(-280px)')
  assert.equal(pass.options.duration, 10000)
  assert.equal(pass.options.endDelay, 2000)
  pass.onfinish()
  assert.equal([...timers][0].delay, 180000)
  view.expand()
  assert.equal(timers.size, 0)
  view.collapse()
  assert.equal([...timers][0].delay, 180000)
  pill.offsetWidth = 350
  update('ChatGPT Plus')
  assert.equal(timers.size, 0)
  motion.matches = true
  pill.offsetWidth = 758
  update('ChatGPT Pro')
  assert.equal(timers.size, 0)
})

test('compact quota distinguishes cached values and can show an API balance alone', async () => {
  const view = await tray(false)
  assert.match(view.show({quota:{...quota,cached:true,checked:now-3600}}), /ChatGPT Plus.*上次读取.*14%/)
  assert.match(view.show({quota:{},balances:[{name:'Single',remaining:0,unit:'USD'}]}),/Single.*0USD/)
  assert.match(view.show({quota:{},balances:[],agentPlans:[local]}), /API · OpenAI.*配置额度或金额/)
})

test('reopening defaults to quota unless only usage is enabled', async () => {
  const view = await tray(false)
  view.show({ quota })
  assert.match(view.expand(), /ChatGPT Plus/)
  view.open('usage')
  view.collapse()
  assert.match(view.expand(), /ChatGPT Plus/)
  view.collapse()
  view.show({}, { usageAllowed: true })
  assert.match(view.expand(), /正在读取本机用量/)
})

test('fresh desktop tray starts in English and follows language changes for quota and usage', async () => {
  const view = await tray()
  assert.equal(view.elements.quota.textContent, 'Quota')
  assert.match(view.show({ quota, lang: 'en' }), /Weekly/)
  assert.match(view.show({ quota, lang: 'zh' }), /周额度/)
  assert.equal(view.elements.quota.textContent, '额度')
  view.open('usage')
  assert.match(view.show({ quota, lang: 'en' }), /Reading local usage/)
  assert.match(view.show({ quota, lang: 'zh' }), /正在读取本机用量/)
})

const accountPair = (id, plan) => [1, 2].map(number => ({
  id, plan, number, checked: now, current: number === 1, windows: quota.windows,
  multiple: true, maskedName: number === 1 ? 'abc***' : 'sam***',
}))
const mini = { id: 'minimax', name: 'MiniMax Code', plan: 'Build', windows: quota.windows }

test('only channels with multiple visible accounts have headers, and a lone account stays visible after collapse', async () => {
  const view = await tray()
  const accounts = accountPair('codex', 'ChatGPT Pro 200')
  const limit = { ...quota, installed: [codex, mini], accounts }
  const first = view.show({ quota: limit })
  assert.deepEqual(view.groups.map(g => g.open), [true])
  assert.match(first, /<summary>GPT<small>· 2 个账号<.*abc\*{3}.*sam\*{3}.*<\/details>.*MiniMax Build/)
  view.groups[0].open = false
  view.groups[0].ontoggle()
  const expired = { ...accounts[1], windows: [{ minutes: 300, remaining: 0, reset: now }] }
  const single = view.show({ quota: { ...limit, accounts: [accounts[0], accounts[0], expired] } })
  assert.doesNotMatch(single, /quota-channel|sam\*{3}/)
  assert.match(single, /ChatGPT Pro 200<.*14%.*MiniMax Build/)
  const pill = await tray(false)
  const lone = { ...limit, accounts: [accounts[0], expired] }
  assert.doesNotMatch(pill.show({ quota: lone }), /abc\*{3}|号/)
  assert.doesNotMatch(view.show({ quota: lone, lang: 'en' }), /abc\*{3}|#1/)
  const hint = { ...expired, current: true, windows: [] }
  const mixed = { quota: { ...limit, accounts: [{ ...accounts[0], current: false }, hint] } }
  assert.match(view.show(mixed), /abc\*{3}.*sam\*{3}/)
  assert.doesNotMatch(pill.show(mixed), /abc\*{3}|sam\*{3}/)
  assert.equal(cards(single).length, 2)
  assert.match(view.show({ quota: limit, lang: 'en' }), /<summary>GPT<small>· 2 accounts</)
})

test('quota channels default open and keep separate collapse state across refreshes and reordering', async () => {
  const view = await tray()
  const claude = { id: 'claude', name: 'Claude', plan: 'Max', windows: quota.windows }
  const accounts = [...accountPair('codex', 'ChatGPT Plus'), ...accountPair('minimax', 'Build')]
  const limit = { ...quota, installed: [claude, codex, mini], accounts }
  const first = view.show({ quota: limit })
  assert.deepEqual(view.groups.map(g => g.open), [true, true])
  assert.match(first, /Max.*<summary>GPT.*ChatGPT Plus.*<summary>MiniMax.*MiniMax Build/)
  view.groups[0].open = false
  view.groups[0].ontoggle()
  view.show({ quota: { ...limit, installed: [mini, claude, codex] } })
  assert.deepEqual(view.groups.map(g => g.open), [true, false])
  view.open('usage')
  view.open('quota')
  assert.deepEqual(view.groups.map(g => g.open), [true, false])
  view.groups[1].open = true
  view.groups[1].ontoggle()
  view.show({ quota: limit })
  assert.deepEqual(view.groups.map(g => g.open), [true, true])
})

test('multiple quota windows or repeated API sources do not create account groups', async () => {
  const view = await tray()
  const frame = { quota: { ...quota, windows: [...quota.windows, { minutes: 300, remaining: 60 }] },
    agentPlans: [local, local], balances: [{ name: 'A', remaining: 2 }, { name: 'B', remaining: 4 }] }
  assert.doesNotMatch(view.show({ quota: frame.quota }), /quota-channel/)
  assert.doesNotMatch(view.show(frame), /quota-channel/)
})

test('masked prefixes are display-only and duplicate or invalid prefixes keep stable numbers', async () => {
  const view = await tray()
  const load = (...masks) => ({ quota: { ...quota, accounts: masks.map((maskedName, i) => ({
    id: 'codex', plan: 'ChatGPT Pro 200', current: i === 0, checked: now,
    windows: quota.windows, multiple: true, number: i + 1, maskedName
  })) } })
  const unique = load('abc***', 'sam***')
  assert.match(view.show(unique), /200（abc\*\*\*）.*200（sam\*\*\*）/)
  assert.match((await tray(false)).show(unique), /200（abc\*\*\*）/)
  const same = view.show(load('abc***', 'abc***', 'full@example.com', '<b>***'))
  assert.match(same, /abc\*\*\*.*1号.*abc\*\*\*.*2号.*3号.*4号/)
  assert.doesNotMatch(same, /full@example.com|<b>\*\*\*/)
  assert.match(view.show({ ...unique, lang: 'en' }), /200 \(abc\*\*\*\)/)
})


test('tray notice is text only, survives refresh and opening, and clears on expiry or reset', async () => {
  const view = await tray()
  const send = payload => view.events['island-notification']({ payload })
  const notice = view.elements['tray-notice']
  send({ title: 'Test', body: '<img onerror="alert(1)">' })
  view.events['tray-open']()
  view.show({ quota })
  assert.equal(notice.hidden, false)
  assert.equal(view.elements['notice-body'].textContent, '<img onerror="alert(1)">')
  assert.ok(!view.calls.length)
  send({ title: 'New alert', body: 'Second' })
  assert.equal(view.elements['notice-title'].textContent, 'New alert')
  send(null)
  assert.equal(notice.hidden, true)
  assert.equal(view.elements['notice-body'].textContent, '')
  send({ title: 'New alert', body: 'Third' })
  view.reset()
  assert.equal(notice.hidden, true)
})

test('only confirmed key credits appear with expanded quota access', async () => {
  const view = await tray()
  const frame = { quota: { checked: now, installed: [codex] },
    balances: [{ name: 'Relay', unit: 'USD', remaining: 1.25, limit: 3, usedCredits: 7345 }],
    agentPlans: [{ ...local, manual: true, balance: { name: 'Manual', remaining: 12, limit: 20, unit: 'credits', usedCredits: 8 } }] }
  const open = view.show(frame)
  assert.match(open, /剩余 1.25 USD/)
  assert.match(open, /已用 7,345 积分/)
  assert.doesNotMatch(open, /已用 8 积分/)
  assert.doesNotMatch((await tray(false)).show(frame), /已用/)
  assert.doesNotMatch(view.show(frame, { quotaAllowed: false }), /已用|7,345|1.25 USD/)
  const row = { name:'Relay', remaining:5, limit:12, unit:'credits' }
  for (const usedCredits of [undefined, null, -9, Infinity, '7']) {
    assert.doesNotMatch(view.show({quota:{checked:now}, balances:[{...row, usedCredits}]}), /已用/)
  }
  assert.match(view.show({quota:{checked:now}, balances:[{...row, usedCredits:0}]}), /已用 0 积分/)
})

const week = {daily:[12,10,30,40,20,68,20], estimated:false}

test('the tray shows a week of credit use only after recorded consumption', async () => {
  const view = await tray()
  const show = usage => view.show({quota:{checked:now, creditUsage:usage}})
  for (const missing of [undefined, {...week,estimated:true}, {...week,daily:[0,0,0,0,0,0,0]}, {...week,daily:[2]},
    {...week,estimated:'yes'}, {...week,daily:[0,0,0,0,0,0,-1]}, {...week,daily:[5,0,0,0,0,0,true]}]) {
    const quiet = show({balance:800,week:missing})
    assert.match(quiet, /积分余额 800/)
    assert.doesNotMatch(quiet, /近 7 天消耗|credit-week|已用/)
  }
  assert.match(show({used:100,limit:200}), /已用 100 \/ 200 积分/)
  const active = show({balance:800,week})
  assert.match(active, /近 7 天消耗.*200 积分.*20%.*width:20%/)
  assert.match(active, /过去 0–24 小时   20 积分.*过去 144–168 小时   12 积分/)
  assert.match(show({balance:0,week}), /width:100%/)
  assert.doesNotMatch(show({week}), /class="track"|积分余额/)
  const capped = show({used:500,limit:700,week:{...week,estimated:false}})
  assert.match(capped, /width:50%/)
  assert.doesNotMatch(capped, /估算|到期/)
})

test('historical subscriptions show only the weekly total alongside a valid window', async () => {
  const view = await tray()
  const entry = {id:'codex',number:2,current:false,cached:true,checked:now-600,windows:quota.windows,
    creditUsage:{week,balance:800,used:50,limit:100}}
  const show = patch => view.show({quota:{checked:now,accounts:[entry],...patch}})
  assert.match(show({}), /近 7 天消耗.*200 积分/)
  assert.doesNotMatch(show({}), /积分余额|已用 50|width:20%/)
  assert.doesNotMatch(show({signedOut:true}), /积分/)
  assert.doesNotMatch(show({accounts:[{...entry,windows:[]}]}), /积分/)
  assert.match(show({accounts:[{...entry,plan:'ChatGPT Pro 200',windows:[]}]}), /ChatGPT Pro 200.*200 积分/)
})

test('Codex credits attach once to the fresh active subscription, never a cached or alternate account', async () => {
  const view = await tray()
  const windows = [{minutes:300,remaining:32}, {minutes:10080,remaining:51}]
  const current = {id:'codex', number:1, current:true, checked:now, windows, creditUsage:{week,used:123.5,resetsAt:now+60}}
  const other = {...current, number:2, current:false, creditUsage:{week,used:555}}
  const legacy = {...quota, windows, creditUsage:{week,used:99}}
  const render = item => view.show({quota:{...legacy,accounts:[other, item, {...current,id:'mmx'}]}})
  assert.equal(view.show({quota:legacy}).match(/已用 99 积分/g).length, 1)
  const valid = render(current)
  assert.deepEqual(valid.match(/已用 [\d.]+ 积分/g), ['已用 123.5 积分'])
  for (const patch of [{cached:true}, {checked:now-241}, {creditUsage:undefined}, {creditUsage:{week,used:1,resetsAt:now}}, {creditUsage:{week,used:-5}}]) {
    assert.doesNotMatch(render({...current,...patch}), /已用/)
  }
  assert.doesNotMatch(view.show({quota:legacy,agentPlans:[local]}), /已用/)
})

test('credit-only readings keep balances unknown and leave compact amounts untouched', async () => {
  const frame = { quota: { checked:now, creditUsage:{week,used:35} },
    balances:[{name:'Relay', unit:'USD', usedCredits:4}] }
  const open = (await tray()).show(frame)
  assert.match(open, /已用 35 积分/)
  assert.match(open, /Relay.*已用 4 积分/)
  assert.doesNotMatch(open, /剩余|undefined|NaN|暂未获取额度/)
  assert.doesNotMatch((await tray(false)).show(frame), /已用|Relay|剩余/)
})

test('credit balances and spend limits belong to individual providers, separate from quota windows', async () => {
  const view = await tray()
  const installed = [{id:'minimax',name:'MiniMax Code',plan:'M Plan · Build',creditUsage:{week,balance:4.5, used:8, limit:15}}]
  const legacy = {checked:now,plan:'ChatGPT Pro 200', creditUsage:{week,balance:0},installed}
  const html = view.show({quota:legacy})
  assert.match(html, /ChatGPT Pro 200.*积分余额 0/)
  assert.match(html, /MiniMax Build.*积分余额 4.5.*已用 8 \/ 15 积分/)
  assert.doesNotMatch(html, /暂未获取|NaN|剩余 [\d.]+%/)
  const compact = (await tray(false)).show({quota:legacy})
  assert.match(compact, /ChatGPT Pro 200.*剩 0 积分/)
  assert.match(compact, /MiniMax Build.*剩 4.5 积分/)
  const current = {id:'minimax',number:2,current:true,checked:now,creditUsage:{week,balance:12,used:0,limit:5}}
  const show = patch => view.show({quota:{...legacy,accounts:[{...current,...patch},{...current,current:false,number:1,creditUsage:{week,balance:99}}]}})
  assert.match(show({}), /积分余额 12.*已用 0 \/ 5 积分/)
  assert.doesNotMatch(show({}), /积分余额 (4.5|99)/)
  assert.doesNotMatch(show({creditUsage:{week,balance:12,used:2,limit:8,resetsAt:now}}), /已用|上限/)
  assert.match(show({creditUsage:{week,balance:12,used:2,limit:8,resetsAt:now}}), /积分余额 12/)
  const partial = checkedAt => show({cached:true,checked:now-600,creditUsage:{week,balance:800,checkedAt}})
  assert.match(partial(now), /积分余额 800/)
  assert.doesNotMatch(partial(now-241), /积分余额 800/)
  for (const patch of [{cached:true},{checked:now-241},{creditUsage:{week,balance:-3,used:true,limit:Infinity}}]) {
    assert.doesNotMatch(show(patch), /积分余额 (12|99)|已用|上限/)
  }
})

test('active MiniMax grant usage needs a live balance and never counts as weekly spending', async () => {
  const view = await tray()
  const render = (patch, age = 0) => view.show({quota:{checked:now-age,installed:[{id:'minimax',name:'MiniMax Code',plan:'M Plan · Build',
    creditUsage:{balance:800,activeGrantUsed:0,grantExpiresAt:now+60,used:7,...patch}}]}})
  assert.match(render({}), /积分余额 800.*有效批次已用 0 积分.*已用 7 积分/)
  assert.match(render({activeGrantUsed:2.25}), /有效批次已用 2.25 积分/)
  assert.match(render({activeGrantUsed:2.25}), /近 7 天消耗 · 暂无已确认扣费/)
  assert.doesNotMatch(render({week:{estimated:false,daily:[0,0,0,0,0,0,2]}}), /暂无已确认扣费/)
  assert.doesNotMatch(render({}, 241), /有效批次/)
  for (const patch of [{balance:null}, {activeGrantUsed:-1}, {activeGrantUsed:true}, {grantExpiresAt:now},
    {grantExpiresAt:now+0.5}, {grantExpiresAt:null}]) {
    assert.doesNotMatch(render(patch), /有效批次/)
    assert.match(render(patch), /已用 7 积分/)
  }
})

test('a wallet change alone shows only the balance', async () => {
  const view = await tray()
  const render = patch => view.show({quota:{checked:now,installed:[{id:'minimax',name:'MiniMax Code',plan:'M Plan · Build',
    creditUsage:{balance:800,balanceChange:-20,changedAt:now-60,...patch}}]}})
  const result = render({})
  assert.match(result, /积分余额 800/)
  assert.doesNotMatch(result, /已用|上限|−20|近 7 天消耗/)
  assert.doesNotMatch(render({balanceChange:35}), /\+35/)
})

test('Claude Code accounts retain their own status-line readings in the tray and compact pill', async () => {
  const accounts = [1, 2].map(number => ({ id:'claude', number, current:number === 2, checked:now,
    plan:'Claude Pro', windows:[{ minutes:300, remaining:10 * number, reset:now + 1800 }] }))
  for (const view of [await tray(), await tray(false)]) {
    const html = view.show({ quota:{ checked:now, accounts } })
    assert.match(html, /Claude Pro（2号）.*20%.*Claude Pro（1号）.*上次读取.*10%/s)
  }
})
