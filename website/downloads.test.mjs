import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { installerName, renderDownloads } from './downloads.mjs';

const template = readFileSync(new URL('index.html', import.meta.url), 'utf8');
const script = readFileSync(new URL('app.js', import.meta.url), 'utf8');
const mirror = 'https://cdn.example.com/releases/';
const github = 'https://github.com/Dreamfutura-Stephen/TokenTier/releases/download/';
const region = { TOKENTIER_UAS_REGION: 'cn' };
const source = { TOKENTIER_CN_MIRROR: mirror, GITHUB_TOKEN: 'only-for-github' };
const release = {
  tag_name: 'v2.0.1', draft: false, prerelease: false,
  assets: ['macos', 'windows'].map(os => {
    const name = installerName('2.0.1', os);
    return {
      name, state: 'uploaded', size: os.length,
      digest: 'sha256:' + createHash('sha256').update(os).digest('hex'),
      browser_download_url: github + 'v2.0.1/' + name
    };
  })
};

test('build pins both sources to one verified release and keeps credentials out of public files and mirror requests', async () => {
  const calls = [];
  const html = await renderDownloads(template, source, async (url, options) => {
    calls.push({ url, options });
    if (url.startsWith('https://api.github.com/')) return Response.json(release);
    return new Response(url.endsWith('.dmg') ? 'macos' : 'windows');
  });
  assert.equal(calls.length, 3);
  assert.equal(calls[0].options.headers.Authorization, 'Bearer only-for-github');
  for (const [i, asset] of release.assets.entries()) {
    const { url, options } = calls[i + 1];
    assert.equal(url, mirror + 'v2.0.1/' + asset.name);
    assert.equal(options.headers.Authorization, undefined);
    assert.equal(options.headers['User-Agent'], 'TokenTier-Mirror-Check');
    assert.equal(options.redirect, 'error');
    assert.ok(html.includes(`data-source="cn" href="${url}"`));
    assert.ok(html.includes(`data-source="github" href="${asset.browser_download_url}"`));
  }
  assert.ok(html.includes('data-version="2.0.1"'));
  assert.ok(html.includes('releases/tag/v2.0.1"'));
  assert.ok(html.includes('<span>v2.0.1</span>'));
  assert.doesNotMatch(html, /only-for-github|class="mirror" hidden|data-uas=/);
});

test('CNB validates one anonymous redirect to its asset host but publishes only stable release links', async () => {
  const base = 'https://cnb.cool/our-org/tokentier/-/releases/download';
  const env = { ...source, TOKENTIER_CNB_REPO: 'our-org/tokentier' };
  const signed = 'https://asset.cnb.cool/file?tmp=temporary';
  const html = await renderDownloads(template, env, async (url, options) => {
    if (url.startsWith('https://api.github.com/')) return Response.json(release);
    assert.equal(options.headers.Authorization, undefined);
    if (url.startsWith(base)) {
      assert.equal(options.redirect, 'manual');
      return Response.redirect(signed + (url.endsWith('.dmg') ? 'macos' : 'windows'), 302);
    }
    assert.equal(options.redirect, 'error');
    assert.ok(url.startsWith(signed));
    return new Response(url.slice(signed.length));
  });
  for (const asset of release.assets) {
    assert.ok(html.includes(`data-source="cn" href="${base}/v2.0.1/${asset.name}"`));
  }
  assert.doesNotMatch(html, /asset\.cnb\.cool|tmp=temporary|only-for-github/);

  for (const target of ['http://asset.cnb.cool/file', 'https://asset.cnb.cool.example.com/file',
    'https://user@asset.cnb.cool/file', 'https://asset.cnb.cool:8080/file', 'https://127.0.0.1/']) {
    let requests = 0;
    const denied = await renderDownloads(template, env, async url => {
      requests++;
      return url.startsWith('https://api.github.com/') ? Response.json(release) : Response.redirect(target, 302);
    });
    assert.equal(requests, 3);
    assert.doesNotMatch(denied, /data-source="cn"/);
    assert.equal(denied.match(/data-source="github"/g).length, 2);
  }
});

test('rejects untrusted mirror settings before making a request', async () => {
  for (const value of ['http://cdn.test', 'https://user:pass@cdn.test', 'https://cdn.test/?token=secret',
    'https://cdn.test/"', 'https://127.0.0.1', 'https://localhost']) {
    await assert.rejects(renderDownloads(template, { TOKENTIER_CN_MIRROR: value }, assert.fail), /TOKENTIER_CN_MIRROR/);
  }
});

test('a bad mirror cannot replace the GitHub link or remove a verified sibling', async () => {
  for (const bad of [() => new Response('wrong'), () => new Response('macos-extra'),
    () => new Response('macos', { status: 206 }), () => { throw new Error('timeout'); }]) {
    const html = await renderDownloads(template, source, async url => {
      if (url.startsWith('https://api.github.com/')) return Response.json(release);
      return url.endsWith('.dmg') ? bad() : new Response('windows');
    });
    assert.equal(html.match(/data-source="github"/g).length, 2);
    assert.doesNotMatch(html, /data-os="macos" data-source="cn"/);
    assert.match(html, /data-os="windows" data-source="cn"/);
  }
});

test('invalid releases, missing installers and unverified assets never become tracked downloads', async () => {
  for (const response of [new Response(null, { status: 503 }), Response.json({ ...release, draft: true }),
    Response.json({ ...release, prerelease: true }), Response.json({ ...release, tag_name: 'v1.0.0/other' })]) {
    const html = await renderDownloads(template, source, async () => response);
    assert.doesNotMatch(html, /data-source=/);
    assert.doesNotMatch(html, /releases\/tag\//);
    assert.match(html, /data-os="macos" href="[^"]+\/releases\/latest"/);
  }
  const html = await renderDownloads(template, source, async () => Response.json({
    ...release, assets: [{ ...release.assets[0], digest: null }, { ...release.assets[1], browser_download_url: 'https://other.example/' }]
  }));
  assert.equal(html.match(/data-source=/g).length, 1);
  assert.match(html, /data-os="macos" data-source="github"/);
  assert.match(html, /class="mirror" hidden/);
});

test('enables the UAS notice and endpoint only after an anonymous preflight succeeds', async () => {
  const calls = [];
  const html = await renderDownloads(template, region, async (url, options) => {
    calls.push({ url, options });
    return new Response(null, { status: 204, headers: {
      'Access-Control-Allow-Origin': 'https://tokentier.app',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Accept'
    } });
  });
  assert.equal(calls.length, 3);
  assert.deepEqual(calls.slice(1).map(call => call.url), [
    'https://auth.dreamfutura.com/api/v1/app-analytics/events',
    'https://gl-auth.dreamfutura.com/api/v1/app-analytics/events'
  ]);
  assert.match(html, /data-reports="cn global"/);
  assert.equal(calls[0].url, 'https://auth.dreamfutura.com/api/v1/analytics/track');
  assert.equal(calls[0].options.method, 'OPTIONS');
  assert.equal(calls[0].options.headers.Origin, 'https://tokentier.app');
  assert.match(html, /data-uas="https:\/\/auth.dreamfutura.com"/);
  assert.doesNotMatch(html, /hidden data-i18n="downloadPrivacy"/);
  const disabled = await renderDownloads(template, region, async () => new Response(null, { status: 403 }));
  assert.doesNotMatch(disabled, /data-uas=/);
  assert.equal(disabled.match(/data-source="github"/g).length, 2);
});

function bind({ reports = '', storage = new Map(), origin = 'https://tokentier.app', navigator = {}, uas = 'https://auth.dreamfutura.com' } = {}) {
  const calls = [], handlers = {};
  const link = { dataset: { os: 'windows', source: 'cn' }, addEventListener: (type, fn) => { handlers[type] = fn; } };
  const container = {
    dataset: { version: '1.6.3.1', uas, reports },
    querySelectorAll: selector => selector === 'a[data-source]' ? [link] : []
  };
  const picker = { parentElement: {}, options: ['clicks', 'cn', 'global', 'off'].map(value => ({ value })),
    addEventListener: (type, fn) => { handlers[type] = fn; } };
  const localStorage = { getItem: key => storage.get(key), setItem: (key, value) => storage.set(key, value),
    removeItem: key => storage.delete(key) };
  runInNewContext(script.slice(script.indexOf('function bindDownloads'), script.indexOf('function setMenu')), {
    navigator, crypto: { randomUUID }, location: { origin }, document: { getElementById: id => id === 'measurement' ? picker : container },
    window: { addEventListener: (type, fn) => { handlers[type] = fn; } }, localStorage,
    fetch: async (url, options) => { calls.push({ url, options }); throw new Error('offline'); }
  });
  const click = (type, button, overrides) => handlers[type]?.({ type, button, currentTarget: link, isTrusted: true, ...overrides });
  const choose = (value, isTrusted = true) => { picker.value = value; handlers.change?.({ isTrusted }); };
  return { calls, click, choose, handlers, picker };
}

test('one anonymous event per activation, with no retries, credentials, page URL or user record', async () => {
  const { calls, click } = bind();
  await click('click', 0, { isTrusted: false });
  await click('click', 0, { defaultPrevented: true });
  await click('auxclick', 2);
  assert.equal(calls.length, 0);
  await click('click', 0);
  await click('auxclick', 1);
  assert.equal(calls.length, 2);
  const { url, options } = calls[0];
  assert.equal(url, 'https://auth.dreamfutura.com/api/v1/analytics/track');
  assert.equal(options.method, 'POST');
  assert.equal(options.credentials, 'omit');
  assert.equal(options.referrerPolicy, 'no-referrer');
  assert.equal(options.keepalive, true);
  assert.equal(options.redirect, 'error');
  const { events } = JSON.parse(options.body);
  assert.equal(events.length, 1);
  const { timestamp, deviceId, sessionId, ...event } = events[0];
  assert.ok(Number.isInteger(timestamp) && deviceId && sessionId);
  assert.deepEqual(event, { type: 'event', appId: 'tokentier', platform: 'web',
    data: { event: 'download_click', version: '1.6.3.1', os: 'windows', source: 'cn', arch: 'x64' } });
  const other = bind();
  await other.click('click', 0);
  assert.notEqual(JSON.parse(other.calls[0].options.body).events[0].deviceId, deviceId);
});

test('local previews, disabled UAS, Do Not Track and Global Privacy Control never report', async () => {
  for (const settings of [{ origin: 'http://localhost:4000' }, { uas: '' },
    { navigator: { doNotTrack: '1' } }, { navigator: { globalPrivacyControl: true } }]) {
    const { calls, click } = bind(settings);
    await click('click', 0);
    assert.equal(calls.length, 0);
  }
});

test('visit IDs are scoped to a consented region, reused until revoked and never sent to the legacy route', async () => {
  const storage = new Map();
  const settings = { reports: 'cn global', storage };
  const { calls, click, choose, handlers } = bind(settings);
  choose('global', false);
  assert.equal(storage.size, 0);
  assert.equal(calls.length, 0);
  choose('cn');
  await click('click', 0);
  assert.equal(calls.length, 2);
  const [{ visitorId, eventId, ...view }, second] = calls.map(c => JSON.parse(c.options.body));
  assert.deepEqual(view, { appId: 'tokentier', platform: 'web', version: '1.6.3.1', channel: 'direct',
    event: 'page_view', page: 'home' });
  assert.equal(second.visitorId, visitorId);
  assert.notEqual(second.eventId, eventId);
  assert.equal(second.os, 'windows');
  assert.equal(second.source, 'mirror');
  assert.equal(second.event, 'download_click');
  assert.ok(calls.every(c => c.url === 'https://auth.dreamfutura.com/api/v1/app-analytics/events'
    && c.options.credentials === 'omit' && c.options.referrerPolicy === 'no-referrer'));
  const another = bind(settings);
  assert.equal(JSON.parse(another.calls[0].options.body).visitorId, visitorId);
  another.choose('global');
  assert.equal(another.calls[1].url, 'https://gl-auth.dreamfutura.com/api/v1/app-analytics/events');
  assert.notEqual(JSON.parse(another.calls[1].options.body).visitorId, visitorId);
  assert.equal(bind({ ...settings, reports: 'cn' }).calls.length, 0);
  another.choose('off');
  handlers.storage({ key: 'tokentier-analytics-v1' });
  await click('auxclick', 1);
  assert.equal(calls.length, 2);
  assert.deepEqual(JSON.parse([...storage.values()][0]), { mode: 'off' });
  choose('clicks');
  assert.equal(storage.size, 0);
  await click('click', 0);
  assert.equal(calls.length, 3);
  assert.equal(calls[2].url, 'https://auth.dreamfutura.com/api/v1/analytics/track');
});

test('privacy signals take priority over existing visit consent', async () => {
  for (const navigator of [{ doNotTrack: '1' }, { globalPrivacyControl: true }]) {
    const settings = { reports: 'cn global', storage: new Map() };
    bind(settings).choose('global');
    const { calls, click } = bind({ ...settings, navigator });
    await click('click', 0);
    assert.equal(calls.length, 0);
    assert.equal(settings.storage.size, 0);
  }
});
