// MiniMax Code's /usage client. Unlike mmx, it uses the desktop's shared login.
// Run in an isolated process. No credential, full name or raw response goes to TokenTier.
import { readFileSync, readdirSync, realpathSync, statSync } from 'node:fs'
import { dirname, join, basename } from 'node:path'
import { pathToFileURL } from 'node:url'
import { homedir } from 'node:os'
import { createHash } from 'node:crypto'

// Mask in the child process. Never export the domain, numeric ID or full name.
function mask(value) {
  if (typeof value !== 'string' || value.length > 256) return
  const match = /^([\p{L}\p{N}._-]+)(?:\+[\p{L}\p{N}._-]+)?(?:@[\p{L}\p{N}.-]+)?$/u.exec(value.trim())
  if (!match || match[1].includes('..')) return
  const chars = [...match[1]]
  const prefix = chars.slice(0, 3).join('')
  if (chars.length > 3 && /\p{L}/u.test(prefix)) return prefix + '***'
}

// mcode 0.8 ships its client as hashed ESM chunks, without a JSON /usage command.
// Look for its three interfaces instead of relying on build-specific export names.
// Missing or ambiguous interfaces must fall back to the in-app usage guide.
async function loadClient(entry) {
  const cli = realpathSync(entry)
  const root = dirname(cli)
  if (basename(cli) !== 'cli.js' || JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).name !== '@minimax-ai/code') return
  const dir = join(root, 'chunks')
  const parts = {}
  for (const file of readdirSync(dir, { withFileTypes: true })) {
    if (!file.isFile() || !/^chunk-[\w-]+\.js$/.test(file.name)) continue
    const path = join(dir, file.name)
    if (statSync(path).size > 1024 * 1024) continue
    const source = readFileSync(path, 'utf8')
    const key = source.includes('async getTokenPlanAccountStatus(') ? 'account'
      : source.includes('Shared MCode OAuth requires explicit') ? 'session'
      : source.includes('startupBuildEnvironment') && source.includes('MAVIS_REGION') ? 'environment'
      : null
    if (!key) continue
    if (parts[key]) return
    parts[key] = pathToFileURL(path).href
  }
  if (!parts.account || !parts.session || !parts.environment) return
  const [accounts, sessions, environment] = await Promise.all(
    [parts.account, parts.session, parts.environment].map(url => import(url))
  )
  const Account = Object.values(accounts).find(x => typeof x?.prototype?.getTokenPlanAccountStatus === 'function')
  const factory = (module, marker) => Object.values(module).find(x =>
    typeof x === 'function' && Function.prototype.toString.call(x).includes(marker))
  const createSession = factory(sessions, 'credentialStore:')
  const configure = factory(environment, 'startupBuildEnvironment')
  if (Account && createSession && configure) return { Account, createSession, configure }
}

// The desktop client's credit details are per grant, not a transaction ledger.
// Never turn grant expiry or a change of balance into a spending event.
async function activeCredits(agent, token, balance, deadline) {
  const signal = AbortSignal.any([deadline, AbortSignal.timeout(15_000)])
  const now = Date.now()
  const seen = new Set()
  const grants = []
  let total, expires = Infinity, spent = 0, remaining = 0
  const amount = value => typeof value === 'string' && /^\d{1,15}(?:\.\d{1,8})?$/.test(value)
    ? Number(value) : NaN
  const matches = (a, b) => Math.abs(a - b) < 0.000000005
  for (let page = 1; page <= 5; page++) {
    const url = new URL('/minimax-cloud/api/v1/credit/details', agent)
    url.search = new URLSearchParams({ page_number: page, page_size: 20, include_expired: true })
    const response = await fetch(url, {
      headers: { Accept: 'application/json', Authorization: 'Bearer ' + token },
      signal, redirect: 'error',
    })
    if (!response.ok) return
    const { base_resp, details, total_count } = await response.json()
    total ??= total_count
    if (base_resp?.status_code !== 0 || !Number.isSafeInteger(total) || total < 1 || total > 100 ||
        total !== total_count || !Array.isArray(details) || details.length !== Math.min(20, total - seen.size)) return
    for (const row of details) {
      const { granted_at_ms: start, expire_at_ms: end, credit_type: type } = row
      const key = [start, end, type].join('/')
      if (seen.has(key) || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) ||
          start <= 0 || end <= start || end > 253402300799000 || !Number.isInteger(type)) return
      seen.add(key)
      if (start > now || end <= now) continue
      const used = amount(row.consumed_amount)
      const left = amount(row.remaining_amount)
      if (!matches(used + left, amount(row.granted_amount))) return
      grants.push(key + "/" + row.granted_amount)
      spent += used
      remaining += left
      expires = Math.min(expires, end)
    }
    if (seen.size === total) {
      if (Number.isFinite(expires) && expires > Date.now() && matches(remaining, balance)) {
        const grantSet = createHash('sha256').update(grants.sort().join('|')).digest('hex').slice(0, 16)
        return { grantSet, activeGrantUsed: Number(spent.toFixed(8)), grantExpiresAt: Math.floor(expires / 1000) }
      }
      return
    }
  }
}

async function query() {
  const client = await loadClient(process.argv[1])
  if (!client) return 3
  const dataDir = join(homedir(), '.minimax')
  const { region, buildEnv } = client.configure({ dataDir, target: {} })
  if (buildEnv !== 'prod' || !['cn', 'en'].includes(region)) return 3
  // Reuse an existing session only. Never start a login or rotate credentials.
  const session = client.createSession({ dataDir, region, buildEnv, oauthClient: {} })
  const lease = await session.readValidLease({ requiredScopes: ['agent.default'], minValidityMs: 60_000 })
  // An idle client may not renew its lease. Only an explicit rejection
  // from the provider invalidates a previously observed quota.
  if (!lease) return 6
  const [agent, platform] = region === 'cn'
    ? ['https://agent.minimaxi.com', 'https://www.minimaxi.com']
    : ['https://agent.minimax.io', 'https://platform.minimax.io']
  const queries = new Set([
    agent + '/v1/api/user/info',
    agent + '/matrix/api/v1/user/get_user_extra_info',
    agent + '/matrix/api/v1/commerce/get_membership_info',
    platform + '/v1/api/openplatform/coding_plan/remains',
  ])
  // The client makes up to four sequential lookups. Keep a shared deadline
  // and allow one retry across the entire read, only for transient failures.
  const deadline = AbortSignal.timeout(55_000)
  let retried = false, network = false, unauthorized = false
  const service = new client.Account({
    region, buildEnv, authContextGetter: () => lease, timeoutMs: 32_000,
    async fetchImpl(url, options) {
      const { origin, pathname } = new URL(url)
      if (!queries.has(origin + pathname)) throw new Error('Unexpected account endpoint')
      const parent = options.signal ? AbortSignal.any([deadline, options.signal]) : deadline
      for (;;) {
        const signal = AbortSignal.any([parent, AbortSignal.timeout(20_000)])
        try {
          const response = await fetch(url, { ...options, signal, redirect: 'error' })
          if (response.status === 401) unauthorized = true
          if (![408, 502, 503, 504].includes(response.status)) return response
          if (retried || parent.aborted) {
            network = true
            return response
          }
          await response.body?.cancel()
        } catch (error) {
          if (retried || parent.aborted) {
            network = true
            throw error
          }
        }
        retried = true
        await new Promise(resolve => setTimeout(resolve, 250))
      }
    },
  })
  const status = await service.getTokenPlanAccountStatus()
  if (unauthorized && !status.quota) return 2
  if (status.hasTokenPlan === false || status.quotaState === 'not-subscribed') return 4
  const { tier: name, expiresAtMs } = status.summary ?? {}
  if (Number.isFinite(expiresAtMs) && expiresAtMs > 0 && expiresAtMs <= Date.now()) return 4
  // The /usage client can resolve membership even when its separate limits request fails.
  const quota = status.quotaState === 'available' ? status.quota : undefined
  const tiers = ['Go', 'Explore', 'Build', 'Scale', 'Starter', 'Plus', 'Max', 'Ultra']
  const tier = typeof name === 'string' && (status.hasTokenPlan === true || quota)
    ? tiers.find(t => t.toLowerCase() === name.trim().toLowerCase()) : undefined
  const interrupted = !quota && (network || deadline.aborted)
  // The authenticated client exposes wallet credits separately from M Plan.
  // Preserve a reported zero. A missing or malformed amount is not zero.
  const raw = status.summary?.creditBalance
  const text = typeof raw === 'string' || typeof raw === 'number' ? String(raw).trim() : ''
  const value = text.length <= 48 && /^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/.test(text)
    ? Number(text.replaceAll(',', '')) : NaN
  const balance = value <= Number.MAX_SAFE_INTEGER ? value : undefined
  if (!quota && !tier && balance == null) return interrupted ? 5 : 1
  const window = value => value && typeof value.unlimited === 'boolean' ? {
    unlimited: value.unlimited,
    remainingPercent: Number.isSafeInteger(value.remainingPercent) ? value.remainingPercent : undefined,
    resetAtMs: Number.isSafeInteger(value.resetAtMs) ? value.resetAtMs : undefined,
  } : undefined
  // The official client uses realUserID for the plan billing context.
  // Never use the access token: it rotates independently of the subscription.
  // Some leases omit the account. The same quota call then resolves it in
  // memory. Use only that result, never make a second profile request.
  const id = value => typeof value === 'string' && value.trim() !== '0' ? value.trim() : ''
  const resolved = service.resolvedIdentity
  const resolvedID = id(resolved?.realUserID)
  const user = id(lease.realUserID) || resolvedID
  const owner = resolvedID === user ? resolved : lease
  const profile = user
    ? createHash('sha256').update(region + '/' + user).digest('hex').slice(0, 16) : undefined
  const maskedName = profile ? mask(owner.userName) ?? mask(owner.userEmail) : undefined
  const expiresAt = Number.isSafeInteger(expiresAtMs) && expiresAtMs > Date.now() ? Math.floor(expiresAtMs / 1000) : undefined
  // Optional, read-only, on the same regional host and existing account only.
  const grants = balance != null && profile && lease.accessToken && !unauthorized && (!resolvedID || resolvedID === user)
    ? await activeCredits(agent, lease.accessToken, balance, deadline).catch(() => undefined) : undefined
  const result = { tier, region, balance, ...grants, profile, maskedName, expiresAt, network: interrupted || undefined, fiveHour: window(quota?.fiveHour), weekly: window(quota?.weekly) }
  await new Promise(resolve => process.stdout.write(JSON.stringify(result), resolve))
  return 0
}

// Exit codes identify the next action without exposing client errors or login metadata.
// Do not wait for idle sockets or the client's timers after flushing the result.
query().then(code => process.exit(code), () => process.exit(1))
