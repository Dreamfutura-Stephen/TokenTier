import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { cnbBase, githubRelease, installerName, releases, verifyMirror } from './downloads.mjs';

function packages(release) {
  const tag = release.tag_name;
  const names = ['macos', 'windows'].map(os => installerName(tag.slice(1), os));
  return [...names, 'SHA256SUMS.txt'].map(name => {
    const file = release.assets.find(item => item.name === name && item.state === 'uploaded');
    if (file?.browser_download_url !== releases + '/download/' + tag + '/' + name ||
        !Number.isSafeInteger(file.size) || file.size < 1 || file.size > 512 * 1024 * 1024 ||
        !/^sha256:[a-f0-9]{64}$/.test(file.digest)) throw new Error('Missing or invalid GitHub asset: ' + name);
    return file;
  });
}

async function verifiedBytes(file, request) {
  // Public GitHub assets redirect to temporary storage. Never send the API token here.
  const response = await request(file.browser_download_url, { signal: AbortSignal.timeout(180000) });
  if (response.status !== 200) throw new Error('GitHub download failed: ' + file.name);
  const bytes = Buffer.alloc(file.size);
  let offset = 0;
  for await (const chunk of response.body) {
    if (offset + chunk.length > file.size) throw new Error('Oversized download: ' + file.name);
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  if (offset !== file.size || 'sha256:' + createHash('sha256').update(bytes).digest('hex') !== file.digest) {
    throw new Error('GitHub checksum mismatch: ' + file.name);
  }
  return bytes;
}

export async function syncRelease(env, request = fetch) {
  const mirror = cnbBase(env.TOKENTIER_CNB_REPO);
  const token = env.TOKENTIER_CNB_TOKEN;
  if (!token) throw new Error('Missing TOKENTIER_CNB_TOKEN');
  const api = 'https://api.cnb.cool/' + env.TOKENTIER_CNB_REPO + '/-/releases';
  const release = await githubRelease(request, env.GITHUB_TOKEN, env.TOKENTIER_RELEASE || 'latest');
  const tag = release.tag_name;
  const files = packages(release);

  async function cnb(path, method = 'GET', data) {
    const response = await request(api + path, {
      method,
      headers: {
        Accept: 'application/vnd.cnb.api+json',
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(data), redirect: 'error', signal: AbortSignal.timeout(30000)
    });
    if (method === 'GET' && path.startsWith('/tags/') && response.status === 404) return null;
    const confirming = path.includes('/asset-upload-confirmation/');
    if (!response.ok) {
      // Never log request URLs or response bodies, which can contain signed upload credentials.
      const code = (await response.json().catch(() => null))?.errcode;
      const stage = confirming ? 'upload confirmation' : path.endsWith('/asset-upload-url') ? 'upload URL' : 'release';
      const detail = Number.isInteger(code) ? ', code ' + code : '';
      throw new Error('CNB ' + stage + ' ' + method + ' failed: HTTP ' + response.status + detail);
    }
    // CNB can acknowledge both writes with an empty HTTP 200.
    if (confirming || method === 'PATCH') return;
    return response.json();
  }

  let target = await cnb('/tags/' + tag);
  const body = 'TokenTier ' + tag + ' · [GitHub Release](' + releases + '/tag/' + tag + ')';
  if (!target) {
    target = await cnb('', 'POST', {
      tag_name: tag, target_commitish: 'main', name: 'TokenTier ' + tag, body,
      draft: true, prerelease: false
    });
  }
  if (!/^[a-zA-Z0-9_-]+$/.test(target.id || '') || target.tag_name !== tag || target.prerelease ||
      (target.draft && target.body !== body)) throw new Error('Refusing to change an unrelated CNB release');
  const id = '/' + target.id;
  const uploaded = new Set();

  async function matches(releaseInfo, file) {
    const current = releaseInfo.assets?.find(asset => asset.name === file.name);
    if (!current) return false;
    const sha256 = /^sha-?256$/i.test(current.hash_algo);
    const valid = sha256 ? 'sha256:' + current.hash_value.toLowerCase() === file.digest
      : uploaded.has(file.name) || (!releaseInfo.draft && await verifyMirror(mirror + '/' + tag + '/' + file.name, file, request));
    if (current.size !== file.size || !valid) throw new Error('CNB asset conflict: ' + file.name);
    return true;
  }

  // Check all existing assets before writing anything. Never replace or delete a release.
  const missing = [];
  for (const file of files) {
    if (!await matches(target, file)) missing.push(file);
  }
  for (const file of missing) {
    const bytes = await verifiedBytes(file, request);
    if (file.name === 'SHA256SUMS.txt') {
      const lines = bytes.toString().split(/\r?\n/);
      for (const pkg of files.slice(0, 2)) {
        if (!lines.includes(pkg.digest.slice(7) + '  ' + pkg.name)) throw new Error('Invalid SHA256SUMS.txt');
      }
    }
    const signed = await cnb(id + '/asset-upload-url', 'POST', {
      asset_name: file.name, size: file.size, overwrite: false, ttl: 0
    });
    const upload = new URL(signed.upload_url);
    const verify = new URL(signed.verify_url, api);
    if (upload.protocol !== 'https:' || upload.username || upload.password || upload.port ||
        !/\.(myqcloud\.com|cnb\.cool)$/.test(upload.hostname) ||
        !verify.href.startsWith(api + id + '/asset-upload-confirmation/')) {
      throw new Error('Invalid CNB transfer endpoint');
    }
    const put = await request(upload.href, {
      method: 'PUT', body: bytes, redirect: 'error', signal: AbortSignal.timeout(180000)
    });
    if (!put.ok) throw new Error('CNB upload failed: HTTP ' + put.status);
    await cnb(verify.href.slice(api.length), 'POST');
    uploaded.add(file.name);
  }
  if (missing.length) target = await cnb(id);
  for (const file of files) {
    if (!await matches(target, file)) throw new Error('CNB upload not confirmed: ' + file.name);
  }
  if (target.draft) {
    if (target.body !== body || target.assets.length !== files.length) throw new Error('Unexpected CNB draft');
    await cnb(id, 'PATCH', { draft: false, make_latest: 'legacy' });
    if ((await cnb(id)).draft !== false) throw new Error('CNB release is still a draft');
  }
  return { tag, uploaded: uploaded.size };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const result = await syncRelease(process.env);
    console.log('CNB', result.tag, 'verified, new files:', result.uploaded);
  } catch (error) {
    console.error(error.message.replace(/https?:\/\/\S+/g, '[URL]'));
    process.exitCode = 1;
  }
}
