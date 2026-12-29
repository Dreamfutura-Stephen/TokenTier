import { createReadStream } from 'node:fs';
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';
import { installerName, isReleaseTag, uasOrigin } from './downloads.mjs';

const releases = 'https://api.github.com/repos/Dreamfutura-Stephen/TokenTier/releases?per_page=100';
const query = 'appId=tokentier&eventType=event&eventName=download_click&platform=web';

function count(value) {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('Invalid count');
  return value;
}

async function get(request, url, headers) {
  const response = await request(url, { headers, redirect: 'error', signal: AbortSignal.timeout(20000) })
    .catch(() => { throw new Error('Request failed'); });
  if (!response.ok) throw new Error('HTTP ' + response.status);
  return response;
}

async function githubDownloads(request, token) {
  const headers = { Accept: 'application/vnd.github+json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  const rows = {};
  const totals = { macOS: 0, Windows: 0, total: 0 };
  for (let page = 1; ; page++) {
    // Never follow a server-supplied URL with the GitHub token.
    const response = await get(request, releases + '&page=' + page, headers);
    const data = await response.json();
    if (!Array.isArray(data)) throw new Error('Invalid releases');
    for (const release of data) {
      const { tag_name: tag, assets } = release;
      if (release.draft || release.prerelease || !isReleaseTag(tag) || rows[tag]) continue;
      const downloads = os => {
        const name = installerName(tag.slice(1), os);
        const asset = assets.find(item => item.state === 'uploaded' && item.name === name);
        return asset ? count(asset.download_count) : null;
      };
      const macOS = downloads('macos');
      const Windows = downloads('windows');
      if (macOS === null && Windows === null) continue;
      const total = (macOS ?? 0) + (Windows ?? 0);
      rows[tag] = { macOS: macOS ?? '—', Windows: Windows ?? '—', total };
      totals.macOS += macOS ?? 0;
      totals.Windows += Windows ?? 0;
      totals.total += total;
    }
    if (!response.headers.get('link')?.includes('rel="next"')) break;
  }
  return { ...rows, total: totals };
}

// Read the minimal edge log documented in website/README.md, never raw visitor identities.
export async function mirrorDownloads(lines) {
  const totals = { macOS: 0, Windows: 0, total: 0 };
  for await (const line of lines) {
    if (!line.trim()) continue;
    const fields = line.split(' ');
    if (fields.length !== 6) throw new Error('Expected the TokenTier download log format');
    const [method, status, sent, length, check, uri] = fields;
    if (method !== 'GET' || status !== '200' || check !== '0' ||
        !/^[1-9]\d*$/.test(length) || sent !== length) continue;
    const match = uri.match(/\/([^/]+)\/([^/]+)$/);
    if (!match || !isReleaseTag(match[1])) continue;
    const version = match[1].slice(1), file = match[2];
    if (file === installerName(version, 'macos')) totals.macOS++;
    else if (file === installerName(version, 'windows')) totals.Windows++;
    else continue;
    totals.total++;
  }
  return totals;
}

export async function reportDownloads(env, request = fetch, output = console) {
  let ok = true;
  try {
    const downloads = await githubDownloads(request, env.GITHUB_TOKEN);
    output.log('GitHub · 正式版安装包下载次数');
    output.table(downloads);
  } catch (error) {
    output.error('GitHub · 无法统计下载次数', error.message);
    ok = false;
  }
  if (env.TOKENTIER_CN_LOG) {
    try {
      const input = createReadStream(env.TOKENTIER_CN_LOG, { encoding: 'utf8' });
      const totals = await mirrorDownloads(createInterface({ input, crlfDelay: Infinity }));
      output.log('国内镜像 · 日志内完整的安装包响应（不含分片）');
      output.table({ total: totals });
    } catch (error) {
      output.error('国内镜像 · 无法统计完整响应', error.message);
      ok = false;
    }
  }
  try {
    const origin = uasOrigin(env.TOKENTIER_UAS_REGION);
    if (origin) {
      const response = await get(request, origin + '/api/v1/analytics/stats?' + query);
      const result = await response.json();
      if (!result.success) throw new Error('Invalid analytics response');
      output.log('UAS · 官网安装包点击次数（独立统计）', count(result.data?.totalEvents));
    }
  } catch (error) {
    output.error('UAS · 无法统计官网点击次数', error.message);
    ok = false;
  }
  return ok;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!await reportDownloads(process.env)) process.exitCode = 1;
}
