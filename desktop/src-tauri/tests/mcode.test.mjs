import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

const probe = readFileSync(new URL('../src/island_quota/mcode.mjs', import.meta.url), 'utf8')

// Exercise the same ESM discovery as the packaged app without using a real installation.
function client(t) {
  const root = mkdtempSync(join(tmpdir(), 'tokentier-mcode-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  mkdirSync(join(root, 'chunks'))
  const write = (file, source) => writeFileSync(join(root, file), source)
  write('cli.js', 'throw new Error("CLI must not be started")')
  write('package.json', JSON.stringify({ name: '@minimax-ai/code', type: 'module' }))
  write('chunks/chunk-region.js', `
    // MAVIS_REGION
    export function startupBuildEnvironment() { return { region: process.env.REGION ?? 'cn', buildEnv: 'prod' } }
  `)
  write('chunks/chunk-login.js', `
    // Shared MCode OAuth requires explicit
    export function session() {
      return {credentialStore: {}, readValidLease: async () => process.env.EXPIRED ? null : { realUserID: process.env.PROFILE, accessToken: process.env.TEST_TOKEN }}
    }
  `)
  write('chunks/chunk-plan.js', `
    export class Account {
      constructor(options) { this.options = options }
      async getTokenPlanAccountStatus() {
        if (process.env.RESOLVED) this.resolvedIdentity = {
          realUserID: process.env.RESOLVED, userName: process.env.USER_NAME,
          userEmail: process.env.USER_EMAIL, accessToken: process.env.TEST_TOKEN,
        }
        if (process.env.UNEXPECTED) await this.options.fetchImpl('https://example.invalid/')
        if (process.env.SLOW) {
          for (const path of ['/v1/api/user/info', '/matrix/api/v1/user/get_user_extra_info',
              '/matrix/api/v1/commerce/get_membership_info', '/v1/api/openplatform/coding_plan/remains']) {
            const host = path.includes('remains') ? 'www.minimaxi.com' : 'agent.minimaxi.com'
            await this.options.fetchImpl('https://' + host + path, {signal: AbortSignal.timeout(this.options.timeoutMs)})
          }
        }
        if (process.env.NETWORK) {
          try {
            const result = await this.options.fetchImpl('https://www.minimaxi.com/v1/api/openplatform/coding_plan/remains',
              { signal: AbortSignal.timeout(this.options.timeoutMs) })
            if (!result.ok) throw new Error('unavailable')
          } catch {
            return { hasTokenPlan: true, summary: { tier: process.env.TIER }, quotaState: 'unavailable' }
          }
        }
        return { hasTokenPlan: !process.env.INACTIVE, quotaState: process.env.UNAVAILABLE ? 'unavailable' : 'available',
          summary: { tier: process.env.TIER, creditBalance: process.env.BALANCE ?? 'private', expiresAtMs: process.env.LAPSED ? 1 : Number(process.env.EXPIRES_MS) },
          quota: {
          account: 'private', fiveHour: { remainingPercent: 0, unlimited: false, resetAtMs: 1234, id: 'private', tier: 'private' }
        }}
      }
    }
  `)
  return { write, run(env = {}) {
    const result = spawnSync(process.execPath, ['--input-type=module', '--eval',
      `let attempts = 0
      let elapsed = 0
      const timers = []
      if (process.env.SLOW) {
        AbortSignal.timeout = ms => {
          const controller = new AbortController()
          timers.push({controller, until:elapsed+ms})
          return controller.signal
        }
      }
      globalThis.fetch = async (url, opts) => {
        if (process.env.GRANTS && url instanceof URL) {
          if (process.env.SLOW) {
            elapsed += 7305
            for (const t of timers) if (elapsed >= t.until) t.controller.abort()
            if (opts.signal.aborted) throw new Error('timeout')
          }
          if (url.origin !== 'https://agent.minimaxi.com' || url.pathname !== '/minimax-cloud/api/v1/credit/details' ||
              opts.redirect !== 'error' || opts.headers.Authorization !== 'Bearer private' || !opts.signal) process.exit(77)
          const page = Number(url.searchParams.get('page_number'))
          const rows = JSON.parse(process.env.GRANTS)
          return {ok:true, json:async () => ({base_resp:{status_code:0},total_count:rows.length,
            details:rows.slice((page-1)*20,page*20)})}
        }
        if (process.env.SLOW) {
          elapsed += 11500
          for (const t of timers) if (elapsed >= t.until) t.controller.abort()
          if (opts.signal.aborted) throw new Error('timeout')
          return {ok:true,status:200}
        }
        if (!process.env.NETWORK || opts.redirect !== 'error' || !opts.signal || ++attempts > 2) process.exit(77)
        if (process.env.NETWORK === 'login') return { ok: false, status: attempts === 1 ? 401 : 200 }
        if (process.env.NETWORK === 'offline' || attempts === 1) throw new TypeError('private')
        return { ok: true, status: 200 }
      }\n` + probe, join(root, 'cli.js')],
    { env: { HOME: root, ...env }, encoding: 'utf8', timeout: 5000 })
    assert.ifError(result.error)
    assert.equal(result.stderr, '')
    return [result.status, result.stdout]
  } }
}

test('MiniMax retries a temporary outage once, separates network and login issues and preserves known tiers', t => {
  const { run } = client(t)
  const [ok, response] = run({ NETWORK: 'recover' })
  assert.equal(ok, 0)
  assert.equal(JSON.parse(response).fiveHour.remainingPercent, 0)
  assert.deepEqual(run({ NETWORK: 'offline' }), [5, ''])
  assert.deepEqual(run({ NETWORK: 'login' }), [2, ''])
  const [code, partial] = run({ NETWORK: 'offline', TIER: 'Build' })
  assert.equal(code, 0)
  assert.deepEqual(JSON.parse(partial), { tier: 'Build', region: 'cn', network: true })
})

test('MiniMax profile markers separate accounts without exporting the login or rotating credentials', t => {
  const { run } = client(t)
  const read = (PROFILE, TEST_TOKEN) => {
    const [code, body] = run({ PROFILE, TEST_TOKEN })
    assert.equal(code, 0)
    assert.ok(!body.includes(PROFILE) && !body.includes(TEST_TOKEN))
    return JSON.parse(body).profile
  }
  const one = read('private-one', 'token-a')
  assert.match(one, /^[a-f0-9]{16}$/)
  assert.equal(read('private-one', 'token-b'), one)
  assert.notEqual(read('private-two', 'token-b'), one)
})

test('MiniMax uses an already resolved billing identity without disclosing names or credentials', t => {
  const { run } = client(t)
  const data = { RESOLVED: '5455321215442', TEST_TOKEN: 'private-token', USER_NAME: 'ExampleUser', USER_EMAIL: 'john@secret.example' }
  const result = changes => {
    const [code, body] = run({ ...data, ...changes })
    assert.equal(code, 0)
    assert.doesNotMatch(body, /5455321215442|private-token|ExampleUser|john|secret\.example|@/)
    return JSON.parse(body)
  }
  assert.equal(result().maskedName, 'Exa***')
  assert.equal(result().profile, result({ PROFILE: data.RESOLVED }).profile)
  assert.match(result().profile, /^[a-f0-9]{16}$/)
  assert.equal(result({ USER_NAME: '' }).maskedName, 'joh***')
  assert.equal(result({ USER_NAME: '测试名字' }).maskedName, '测试名***')
  for (const USER_NAME of ['abc', '1212334', 'foo***', 'foo…', 'foo bar', 'foo@bar@baz', 'abc+tag']) {
    assert.equal(result({ USER_NAME, USER_EMAIL: '' }).maskedName, undefined)
  }
  assert.equal(result({ PROFILE: 'another-account' }).maskedName, undefined)
})

test('only quota fields leave the client, including a real zero balance', t => {
  const { run } = client(t)
  const [status, response] = run()
  assert.equal(status, 0)
  assert.deepEqual(JSON.parse(response), { region: 'cn', fiveHour: { remainingPercent: 0, unlimited: false, resetAtMs: 1234 } })
  assert.deepEqual(run({ UNEXPECTED: '1' }), [1, ''])
})

test('active MiniMax tier survives missing windows without exposing membership details', t => {
  const { run } = client(t)
  const [ok, response] = run({ TIER: 'Build', REGION: 'en' })
  assert.equal(ok, 0)
  assert.deepEqual(JSON.parse(response), { tier: 'Build', region: 'en', fiveHour: { remainingPercent: 0, unlimited: false, resetAtMs: 1234 } })
  const [planOnly, partial] = run({ TIER: 'Explore', UNAVAILABLE: '1' })
  assert.equal(planOnly, 0)
  assert.deepEqual(JSON.parse(partial), { tier: 'Explore', region: 'cn' })
  assert.deepEqual(run({ TIER: 'Build', REGION: 'unknown' }), [3, ''])
  assert.deepEqual(run({ TIER: 'Build', INACTIVE: '1' }), [4, ''])
  assert.deepEqual(run({ TIER: 'Build', LAPSED: '1' }), [4, ''])
  assert.deepEqual(run({ TIER: 'private', UNAVAILABLE: '1' }), [1, ''])
})

test('no fabricated quota after logout or an incompatible MiniMax Code update', t => {
  const { run, write } = client(t)
  assert.deepEqual(run({ EXPIRED: '1' }), [6, ''])
  write('chunks/chunk-plan.js', 'export class Account {}')
  assert.deepEqual(run(), [3, ''])
})

test('MiniMax keeps enough time for the final quota check after three slow membership lookups', t => {
  const [status, response] = client(t).run({ SLOW: 'yes', TIER: 'Build' })
  assert.equal(status, 0)
  assert.equal(JSON.parse(response).fiveHour.remainingPercent, 0)
})

test('MiniMax exports only the actual plan expiry in seconds, even without limits', t => {
  const { run } = client(t)
  for (const UNAVAILABLE of ['1', '']) {
    const [code, response] = run({ TIER: 'Build', EXPIRES_MS: '4102444800250', UNAVAILABLE })
    assert.equal(code, 0)
    assert.equal(JSON.parse(response).expiresAt, 4102444800)
    assert.doesNotMatch(response, /private|creditBalance|expiresAtMs/)
  }
})

test('MiniMax exposes only validated credit balances, including zero without subscription windows', t => {
  const { run } = client(t)
  for (const [BALANCE, expected] of [['800', 800], ['0', 0], ['1,234.50', 1234.5], ['0.25', 0.25]]) {
    const [code, result] = run({ BALANCE, UNAVAILABLE: '1', TIER: 'Build' })
    assert.equal(code, 0)
    assert.deepEqual(JSON.parse(result), { region:'cn', tier:'Build', balance:expected })
  }
  for (const BALANCE of ['-1', ' ', '1e3', '1,2', 'NaN', '9007199254740992', '50 USD', '2/5', 'a@b']) {
    assert.equal(JSON.parse(run({ BALANCE })[1]).balance, undefined)
  }
  assert.deepEqual(run({ BALANCE:'800', INACTIVE:'1' }), [4,''])
})

test('only complete matching MiniMax grants contribute actual spending, including zero', t => {
  const { run } = client(t)
  const grant = { granted_at_ms: 1700000000000, expire_at_ms: 4102444800000, credit_type: 2,
    granted_amount: '400.00', remaining_amount: '400.00', consumed_amount: '0.00' }
  const read = (rows, BALANCE='400', SLOW='') => {
    const [code, body] = run({ PROFILE:'account', TEST_TOKEN:'private', BALANCE, SLOW, GRANTS:JSON.stringify(rows) })
    assert.equal(code, 0)
    assert.doesNotMatch(body, /private|granted_at_ms|consumed_amount/)
    const result = JSON.parse(body)
    assert.equal(result.balance, Number(BALANCE))
    assert.equal(result.week, undefined)
    return result.activeGrantUsed
  }
  const other = { ...grant, granted_at_ms: 1700000000001 }
  assert.equal(read([grant,other], '800'), 0)
  assert.equal(read([grant,other], '800', '1'), 0)
  const spent = { ...other, remaining_amount:'396.75', consumed_amount:'3.25' }
  assert.equal(read([grant,spent], '796.75'), 3.25)
  const expired = Array.from({length:20}, (_,i) => ({...spent, granted_at_ms:1600000000000+i, expire_at_ms:1700000000000}))
  assert.equal(read([...expired,spent], '396.75'), 3.25)
  assert.equal(read([grant,grant], '800'), undefined)
  assert.equal(read([grant], '0'), undefined)
  assert.equal(read([{...grant,consumed_amount:'bad'}]), undefined)
  assert.equal(read([{...grant,consumed_amount:'400'}]), undefined)
  assert.equal(read([]), undefined)
})
