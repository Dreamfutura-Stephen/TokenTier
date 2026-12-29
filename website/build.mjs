import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { renderDownloads } from './downloads.mjs';

// Publish only the public page and its artwork. Keep the mock database and tooling private.
const images = [
  'favicon', 'tokentier-logo-horizontal', 'tokentier-logo-horizontal-light',
  'dashboard', 'quotas', 'costs', 'forecast', 'insights', 'projects', 'macos-island', 'macos-island-en', 'windows-tray', 'windows-tray-en'
];

export async function buildSite(destination, env = {}) {
  const template = readFileSync(new URL('index.html', import.meta.url), 'utf8');
  const html = await renderDownloads(template, env);
  mkdirSync(new URL('assets/', destination), { recursive: true });
  for (const file of ['index.css', 'app.js', 'locales.js', ...images.map(name => 'assets/' + name + '.png')]) {
    copyFileSync(new URL(file, import.meta.url), new URL(file, destination));
  }
  writeFileSync(new URL('index.html', destination), html);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await buildSite(new URL('./dist/', import.meta.url), process.env);
}
