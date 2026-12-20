import { copyFileSync, mkdirSync } from 'node:fs';

// Publish only the public page and its artwork. Keep the mock database and tooling private.
const destination = new URL('./dist/', import.meta.url);
mkdirSync(new URL('assets/', destination), { recursive: true });
const images = [
  'favicon', 'tokentier-logo-horizontal', 'tokentier-logo-horizontal-light',
  'dashboard', 'quotas', 'costs', 'forecast', 'insights', 'projects', 'macos-island', 'macos-island-en', 'windows-tray', 'windows-tray-en'
];
for (const file of ['index.html', 'index.css', 'app.js', 'locales.js', ...images.map(name => 'assets/' + name + '.png')]) {
  copyFileSync(new URL(file, import.meta.url), new URL(file, destination));
}
