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
      return {credentialStore: {}, readValidLease: async () => process.env.EXPIRED ? null : {}}
    }
  `)
  write('chunks/chunk-plan.js', `
    export class Account {
      constructor(options) { this.options = options }
      async getTokenPlanAccountStatus() {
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
          summary: { tier: process.env.TIER, creditBalance: 'private', expiresAtMs: process.env.LAPSED ? 1 : Date.now()+60000 },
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
  assert.deepEqual(run({ EXPIRED: '1' }), [2, ''])
  write('chunks/chunk-plan.js', 'export class Account {}')
  assert.deepEqual(run(), [3, ''])
})

test('MiniMax keeps enough time for the final quota check after three slow membership lookups', t => {
  const [status, response] = client(t).run({ SLOW: 'yes', TIER: 'Build' })
  assert.equal(status, 0)
  assert.equal(JSON.parse(response).fiveHour.remainingPercent, 0)
})
