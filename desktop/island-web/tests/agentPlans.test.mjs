import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInNewContext } from 'node:vm'

const html = readFileSync(new URL('../floating-island.html', import.meta.url), 'utf8')
const script = html.match(/<script type="module">([\s\S]*?)<\/script>/)[1]
  .replace(/^import .*$/gm, '')
  .replace(/const \{ appWindow \} = await import\(.*\);/, '')

// Load the real HTML entrypoint with just the Tauri bridge and DOM used by the quota tab.
async function tray() {
  const calls = [], events = {}, elements = {}
  const getElementById = id => elements[id] ??= {
    before() {}, setAttribute() {}, querySelector() {}, style: {},
    addEventListener(type, handler) { this[type] = handler },
  }
  await runInNewContext('(async () => {' + script + '})()', {
    isWindowsPlatform: () => true,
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
      return elements.content.innerHTML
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

test('subscriptions keep their reset meters under the detected agent name', async () => {
  const view = await tray()
  const result = view.show({ quota, agentPlans: [{ ...codex, mode: 'subscription' }] })
  assert.match(result, /<strong>Codex CLI<\/strong>.*订阅套餐 · ChatGPT Plus.*周额度.*剩余 14%.*重置/)
  assert.doesNotMatch(result, /配置额度|指引/)
  const unknown = view.show({ quota: { checked: now, installed: [codex] }, agentPlans: [] })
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
  assert.equal(apiOnly.match(/Codex CLI/g).length, 2)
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
  assert.match(result, /订阅套餐 · Demo · Team.*剩余 34 积分/)
  assert.equal(result.match(/data-api-quota=/g).length, 1)
  assert.doesNotMatch(result, /ChatGPT Plus/)
})
