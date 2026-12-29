import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mirrorDownloads, reportDownloads } from './download-stats.mjs';

const asset = (name, download_count) => ({ name, download_count, state: 'uploaded' });
const mac = asset('TokenTier-1.6.2-macOS-Universal.dmg', 8);
const win = asset('TokenTier-1.6.2-Windows-x64-Setup.exe', 7);
const release = { tag_name: 'v1.6.2', draft: false, prerelease: false, assets: [mac, win] };

test('counts only full mirror responses without CI probes, ranges or unrelated files', async () => {
  const file = '/releases/v1.6.2/' + mac.name;
  const counts = await mirrorDownloads([
    'GET 200 42 42 0 ' + file, 'GET 200 72 72 0 /v1.6.2/' + win.name,
    'GET 200 42 42 1 ' + file, 'GET 206 42 42 0 ' + file,
    'GET 200 1 42 0 ' + file, 'GET 404 42 42 0 ' + file, 'HEAD 200 42 42 0 ' + file,
    'GET 200 42 42 0 /v1.6.2/SHA256SUMS.txt', 'GET 200 42 42 0 /v1.6.1/' + mac.name,
    'GET 200 0 0 0 ' + file, 'GET 200 42 - 0 ' + file
  ]);
  assert.deepEqual(counts, { macOS: 1, Windows: 1, total: 2 });
  await assert.rejects(mirrorDownloads(['unrecognized format']), /log format/);
});

async function run(env, ...responses) {
  const calls = [], messages = [], errors = [];
  let rows;
  const ok = await reportDownloads(env, async (url, options) => {
    calls.push({ url, options });
    return responses.shift();
  }, {
    log: (...args) => messages.push(args),
    error: (...args) => errors.push(args),
    table: data => { rows = data; }
  });
  return { ok, rows, calls, messages, errors };
}

test('four-part releases keep separate GitHub totals and require matching mirror filenames', async () => {
  const name = 'TokenTier-1.6.3.1-Windows-x64-Setup.exe';
  const patch = { ...release, tag_name: 'v1.6.3.1', assets: [asset(name, 2)] };
  const { rows } = await run({}, Response.json([release, patch]));
  assert.deepEqual(rows['v1.6.3.1'], { macOS: '—', Windows: 2, total: 2 });
  assert.equal(rows.total.total, 17);
  const counts = await mirrorDownloads(['GET 200 42 42 0 /v1.6.3.1/' + name, 'GET 200 42 42 0 /v1.6.3/' + name]);
  assert.deepEqual(counts, { macOS: 0, Windows: 1, total: 1 });
});

test('counts only uploaded official installers across stable releases and pages', async () => {
  const other = [asset('SHA256SUMS.txt', 90), asset('Source.zip', 50), asset('other.exe', 11)];
  const first = Response.json([
    { ...release, assets: [...release.assets, ...other] },
    { ...release, tag_name: 'v1.2.0', assets: [] },
    { ...release, tag_name: 'v1.6.1' } // Names must match the version.
  ], { headers: { link: '<https://untrusted.invalid>; rel="next"' } });
  const second = Response.json([release, {
    ...release, tag_name: 'v1.2.2',
    assets: [asset('TokenTier-1.2.2-macOS-Universal.dmg', 2),
      { ...asset('TokenTier-1.2.2-Windows-x64-Setup.exe', 99), state: 'starter' }]
  }]);
  const { ok, rows, calls } = await run({ GITHUB_TOKEN: 'github-only' }, first, second);
  assert.equal(ok, true);
  assert.deepEqual(rows, {
    'v1.6.2': { macOS: 8, Windows: 7, total: 15 },
    'v1.2.2': { macOS: 2, Windows: '—', total: 2 },
    total: { macOS: 10, Windows: 7, total: 17 }
  });
  assert.equal(calls.length, 2);
  for (const [index, { url, options }] of calls.entries()) {
    assert.equal(url, 'https://api.github.com/repos/Dreamfutura-Stephen/TokenTier/releases?per_page=100&page=' + (index + 1));
    assert.equal(options.headers.Authorization, 'Bearer github-only');
    assert.equal(options.redirect, 'error');
  }
});

test('excludes drafts and prereleases and distinguishes unavailable data from zero', async () => {
  const excluded = await run({}, Response.json([{ ...release, draft: true }, { ...release, prerelease: true }]));
  assert.deepEqual(excluded.rows, { total: { macOS: 0, Windows: 0, total: 0 } });
  const invalid = await run({}, Response.json([{ ...release, assets: [{ ...mac, download_count: null }] }]));
  assert.equal(invalid.ok, false);
  assert.equal(invalid.rows, undefined);
});

test('queries only the configured UAS region without mixing clicks into GitHub totals', async () => {
  for (const [region, host] of [['cn', 'auth.dreamfutura.com'], ['global', 'gl-auth.dreamfutura.com']]) {
    const result = await run({ TOKENTIER_UAS_REGION: region, GITHUB_TOKEN: 'github-only' },
      Response.json([release]), Response.json({ success: true, data: { totalEvents: 123 } }));
    assert.equal(result.ok, true);
    assert.equal(result.calls.length, 2);
    const { url, options } = result.calls[1];
    assert.equal(url, 'https://' + host + '/api/v1/analytics/stats?appId=tokentier&eventType=event&eventName=download_click&platform=web');
    assert.equal(options.headers, undefined);
    assert.equal(options.redirect, 'error');
    assert.equal(result.messages.at(-1)[1], 123);
    assert.equal(result.rows.total.total, 15);
  }
});

test('reports an unavailable service separately, without treating it as zero', async () => {
  const env = { TOKENTIER_UAS_REGION: 'cn' };
  const uasDown = await run(env, Response.json([release]), new Response(null, { status: 503 }));
  assert.equal(uasDown.ok, false);
  assert.equal(uasDown.rows.total.total, 15);
  assert.match(uasDown.errors[0][0], /UAS/);
  const githubDown = await run(env, new Response(null, { status: 403 }), Response.json({ success: true, data: { totalEvents: 0 } }));
  assert.equal(githubDown.ok, false);
  assert.equal(githubDown.messages.at(-1)[1], 0);
  assert.match(githubDown.errors[0][0], /GitHub/);
});
