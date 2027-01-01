import { createHash } from 'node:crypto';

const repository = 'Dreamfutura-Stephen/TokenTier';
export const releases = `https://github.com/${repository}/releases`;
const platforms = { macos: 'macOS', windows: 'Windows' };

export function isReleaseTag(tag) {
  return typeof tag === 'string' && /^v\d+(?:\.\d+){2,3}$/.test(tag);
}

export function installerName(version, os) {
  const suffix = os === 'macos' ? 'macOS-Universal.dmg' : 'Windows-x64-Setup.exe';
  return `TokenTier-${version}-${suffix}`;
}

export function uasOrigin(region) {
  if (!region) return '';
  if (region === 'cn') return 'https://auth.dreamfutura.com';
  if (region === 'global') return 'https://gl-auth.dreamfutura.com';
  throw new Error('TOKENTIER_UAS_REGION must be cn, global or empty');
}

function mirrorBase(value) {
  if (!value) return '';
  // Only a public HTTPS host and a static directory. Never embed credentials or signed queries.
  if (!/^https:\/\/[a-z0-9.-]+(?:\/[a-z0-9._-]+)*\/?$/i.test(value)) {
    throw new Error('TOKENTIER_CN_MIRROR must be a public HTTPS directory');
  }
  const url = new URL(value);
  if (!url.hostname.includes('.') || url.hostname.endsWith('.localhost') ||
      /^\d+\.\d+\.\d+\.\d+$/.test(url.hostname)) {
    throw new Error('TOKENTIER_CN_MIRROR requires a public domain');
  }
  return url.href.replace(/\/$/, '');
}

async function canReport(uas, request, path = '/api/v1/analytics/track') {
  const origin = 'https://tokentier.app';
  const response = await request(uas + path, {
    method: 'OPTIONS', redirect: 'error', signal: AbortSignal.timeout(8000),
    headers: { Origin: origin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type' }
  });
  await response.body?.cancel();
  const allows = (header, value) => response.headers.get(header)?.toLowerCase().split(/,\s*/).includes(value);
  return response.ok && response.headers.get('access-control-allow-origin') === origin &&
    allows('access-control-allow-methods', 'post') && allows('access-control-allow-headers', 'content-type');
}

export function cnbBase(repo) {
  if (!/^[a-z0-9_][a-z0-9._-]*(?:\/[a-z0-9_][a-z0-9._-]*)+$/i.test(repo)) {
    throw new Error('TOKENTIER_CNB_REPO must be an organization/repository path');
  }
  return `https://cnb.cool/${repo}/-/releases/download`;
}

export async function githubRelease(request, token, tag = 'latest') {
  if (tag !== 'latest' && !isReleaseTag(tag)) throw new Error('Invalid release tag');
  const ref = tag === 'latest' ? tag : 'tags/' + tag;
  const headers = { Accept: 'application/vnd.github+json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  const response = await request(`https://api.github.com/repos/${repository}/releases/${ref}`, {
    headers, redirect: 'error', signal: AbortSignal.timeout(15000)
  });
  if (!response.ok) throw new Error('GitHub HTTP ' + response.status);
  const release = await response.json();
  if (release.draft !== false || release.prerelease !== false || (tag !== 'latest' && release.tag_name !== tag) ||
      !isReleaseTag(release.tag_name) || !Array.isArray(release.assets)) {
    throw new Error('Invalid stable release');
  }
  return release;
}

// Check the actual mirrored bytes against GitHub, not a checksum served by the mirror.
export async function verifyMirror(url, asset, request) {
  if (!/^sha256:[a-f0-9]{64}$/.test(asset.digest) || !Number.isSafeInteger(asset.size) ||
      asset.size < 1 || asset.size > 512 * 1024 * 1024) return false;
  const options = { headers: { 'User-Agent': 'TokenTier-Mirror-Check' }, signal: AbortSignal.timeout(90000) };
  const cnb = url.startsWith('https://cnb.cool/') && url.includes('/-/releases/download/');
  let response = await request(url, { ...options, redirect: cnb ? 'manual' : 'error' });
  if (cnb && response.status === 302) {
    await response.body?.cancel();
    // Keep the stable CNB URL on the site. Follow one CDN hop only for the build-time hash check.
    const assetUrl = new URL(response.headers.get('location'));
    if (assetUrl.origin !== 'https://asset.cnb.cool' || assetUrl.username || assetUrl.password) return false;
    response = await request(assetUrl.href, { ...options, redirect: 'error' });
  }
  if (response.status !== 200) {
    await response.body?.cancel();
    return false;
  }
  const hash = createHash('sha256');
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > asset.size) return false;
    hash.update(chunk);
  }
  return size === asset.size && 'sha256:' + hash.digest('hex') === asset.digest;
}

export async function renderDownloads(html, env, request = fetch) {
  const mirror = env.TOKENTIER_CNB_REPO ? cnbBase(env.TOKENTIER_CNB_REPO) : mirrorBase(env.TOKENTIER_CN_MIRROR);
  const uas = uasOrigin(env.TOKENTIER_UAS_REGION);
  const pinned = html.match(/releases\/tag\/([^"]+)"/)?.[1];
  if (!isReleaseTag(pinned)) throw new Error('Invalid website release tag');
  let release;
  if (mirror || env.TOKENTIER_RELEASE === 'latest') {
    try {
      release = await githubRelease(request, env.GITHUB_TOKEN);
    } catch {
      // The raw HTML still links to GitHub's latest page. Do not count those as installer clicks.
      console.warn('Cannot verify the latest release. Keeping GitHub release page links.');
      // A push to main can precede publication of the version in the template.
      return html.replace(/<a class="release" [^>]*>[\s\S]*?<\/a>/, '');
    }
  }
  const tag = release?.tag_name ?? pinned;
  const version = tag.slice(1);
  html = html.replace('/releases/tag/' + pinned, '/releases/tag/' + tag)
    .replace('>' + pinned + '</span>', '>' + tag + '</span>')
    .replace('id="downloads"', `id="downloads" data-version="${version}"`);
  if (uas && await canReport(uas, request).catch(() => false)) {
    html = html.replace('id="downloads"', `id="downloads" data-uas="${uas}"`)
      .replace('hidden data-i18n="downloadPrivacy"', 'data-i18n="downloadPrivacy"');
  } else if (uas) {
    console.warn('UAS preflight failed for https://tokentier.app. Click reporting is off. Check CORS and rebuild.');
  }

  if (uas) {
    // Never infer region from language. Each destination needs its own preflight.
    const available = await Promise.all(['cn', 'global'].map(async region =>
      await canReport(uasOrigin(region), request, '/api/v1/app-analytics/events').catch(() => false) ? region : null
    ));
    const reports = available.filter(Boolean).join(' ');
    if (reports) html = html.replace('id="downloads"', `id="downloads" data-reports="${reports}"`);
  }

  const links = await Promise.all(Object.entries(platforms).map(async ([os, label]) => {
    const name = installerName(version, os);
    const path = `/${tag}/${name}`;
    const url = releases + '/download' + path;
    const asset = release?.assets.find(a => a.name === name && a.state === 'uploaded' && a.browser_download_url === url);
    if (release && !asset) {
      console.warn(`No official ${os} installer for ${tag}. Keeping the release page link.`);
      return '';
    }
    html = html.replace(`data-os="${os}" href="${releases}/latest"`,
      `data-os="${os}" data-source="github" href="${url}"`);
    if (!mirror) return '';
    const cnUrl = mirror + path;
    if (!await verifyMirror(cnUrl, asset, request).catch(() => false)) {
      console.warn(`Mirror verification failed for ${name}. Keeping GitHub only.`);
      return '';
    }
    return `<a data-os="${os}" data-source="cn" href="${cnUrl}" target="_blank" rel="noopener noreferrer">${label}<svg class="small"><use href="#external"/></svg></a>`;
  }));
  if (links.some(Boolean)) {
    html = html.replace('class="mirror" hidden', 'class="mirror"')
      .replace('<!-- mirror-links -->', links.join(''));
  }
  return html;
}
