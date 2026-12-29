import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { syncRelease } from './cnb-sync.mjs';

const env = {
  TOKENTIER_CNB_REPO: 'our-org/tokentier', TOKENTIER_CNB_TOKEN: 'cnb-only',
  GITHUB_TOKEN: 'gh-only', TOKENTIER_RELEASE: 'v1.6.3.1'
};
const cnb = 'https://api.cnb.cool/our-org/tokentier/-/releases';
const github = 'Dreamfutura-Stephen/TokenTier/releases';
const tag = env.TOKENTIER_RELEASE;
const digest = data => createHash('sha256').update(data).digest('hex');
const files = {
  'TokenTier-1.6.3.1-macOS-Universal.dmg': 'macOS',
  'TokenTier-1.6.3.1-Windows-x64-Setup.exe': 'Windows'
};
files['SHA256SUMS.txt'] = Object.entries(files).map(([name, data]) => digest(data) + '  ' + name + '\n').join('');
const assets = Object.entries(files).map(([name, data]) => ({
  name, state: 'uploaded', size: data.length, digest: 'sha256:' + digest(data),
  browser_download_url: 'https://github.com/' + github + '/download/' + tag + '/' + name
}));

function fixture({ corrupt = false, unsafeVerify = false } = {}) {
  const state = { uploads: [], writes: [], downloads: [], unexpected: [] };
  const upload = 'https://repo-123.cos.ap-shanghai.myqcloud.com/file?name=';
  const confirm = cnb + '/123/asset-upload-confirmation/opaque/';
  const request = async (url, { method = 'GET', headers, body } = {}) => {
    const auth = new Headers(headers).get('authorization');
    if (method !== 'GET') state.writes.push(method);
    if (url === 'https://api.github.com/repos/' + github + '/tags/' + tag) {
      assert.equal(auth, 'Bearer gh-only');
      return Response.json({ tag_name: tag, draft: false, prerelease: false, assets });
    }
    const asset = assets.find(a => a.browser_download_url === url);
    if (asset) {
      assert.equal(auth, null);
      state.downloads.push(asset.name);
      return new Response(corrupt && asset.name.endsWith('.dmg') ? 'wrong' : files[asset.name]);
    }
    if (method === 'PUT' && url.startsWith(upload)) {
      assert.equal(auth, null);
      const name = url.slice(upload.length);
      assert.equal(await new Response(body).text(), files[name]);
      state.uploads.push(name);
      return new Response(null);
    }
    if (!url.startsWith(cnb)) state.unexpected.push(url);
    assert.equal(auth, 'Bearer cnb-only');
    assert.equal(new Headers(headers).get('accept'), 'application/vnd.cnb.api+json');
    if (method === 'GET' && [cnb + '/tags/' + tag, cnb + '/123'].includes(url)) {
      return state.release ? Response.json(state.release) : new Response(null, { status: 404 });
    }
    if (method === 'POST' && url === cnb) {
      const payload = JSON.parse(body);
      assert.equal(payload.tag_name, tag);
      assert.equal(payload.draft, true);
      state.release = { ...payload, id: '123', prerelease: false, assets: [] };
      return Response.json(state.release, { status: 201 });
    }
    if (method === 'POST' && url === cnb + '/123/asset-upload-url') {
      const { asset_name: name, size, overwrite } = JSON.parse(body);
      assert.equal(overwrite, false);
      assert.equal(size, files[name].length);
      return Response.json({
        upload_url: upload + name,
        verify_url: unsafeVerify ? 'https://api.cnb.cool.invalid/confirm' : confirm + name
      }, { status: 201 });
    }
    if (method === 'POST' && url.startsWith(confirm)) {
      const name = url.slice(confirm.length);
      assert.ok(state.uploads.includes(name));
      state.release.assets.push({ name, size: files[name].length, hash_algo: 'sha256', hash_value: digest(files[name]) });
      return new Response(null);
    }
    if (method === 'PATCH' && url === cnb + '/123') {
      assert.equal(JSON.parse(body).draft, false);
      assert.equal(state.release.assets.length, 3);
      state.release.draft = false;
      return new Response(null);
    }
    assert.fail(method + ' ' + url);
  };
  return { state, request };
}

test('publishes a verified draft once, keeping each API token on its own host', async () => {
  const { state, request } = fixture();
  await syncRelease(env, request);
  assert.equal(state.release.draft, false);
  assert.deepEqual([...state.uploads].sort(), Object.keys(files).sort());
  const writes = state.writes.length;
  const downloads = state.downloads.length;
  await syncRelease(env, request);
  assert.equal(state.writes.length, writes);
  assert.equal(state.downloads.length, downloads);
  assert.deepEqual(state.unexpected, []);
});

test('same-size GitHub content with a different SHA-256 cannot be published', async () => {
  const { state, request } = fixture({ corrupt: true });
  await assert.rejects(syncRelease(env, request));
  assert.ok(state.downloads.some(name => name.endsWith('.dmg')));
  assert.ok(!state.uploads.some(name => name.endsWith('.dmg')));
  assert.ok(!state.writes.includes('PATCH'));
});

test('rejects an off-domain upload confirmation without contacting it', async () => {
  const { state, request } = fixture({ unsafeVerify: true });
  await assert.rejects(syncRelease(env, request));
  assert.ok(state.release?.draft);
  assert.deepEqual(state.unexpected, []);
  assert.ok(!state.writes.includes('PATCH'));
});

test('refuses existing mismatched assets and invalid repository or release inputs without writing', async () => {
  const { state, request } = fixture();
  state.release = { id: '123', tag_name: tag, draft: false, assets: [{
    name: assets[1].name, size: assets[1].size, hash_algo: 'sha256', hash_value: digest('not the installer')
  }] };
  await assert.rejects(syncRelease(env, request), /conflict/);
  assert.deepEqual(state.writes, []);
  assert.deepEqual(state.downloads, []);
  for (const repo of ['https://cnb.cool/example', '../test', 'org/repo?key=a', 'org/../repo']) {
    await assert.rejects(syncRelease({ ...env, TOKENTIER_CNB_REPO: repo }, assert.fail), /TOKENTIER_CNB_REPO/);
  }
  for (const invalid of ['v1.6', 'v1.6.3/other', 'v1.6.3.1/other', 'v1.6.3.1.0', 'v1.6.3.1-beta', 'v1.6.3+1']) {
    await assert.rejects(syncRelease({ ...env, TOKENTIER_RELEASE: invalid }, assert.fail), /Invalid release tag/);
  }
});
