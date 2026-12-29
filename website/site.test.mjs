import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { runInNewContext } from 'node:vm';
import assert from 'node:assert/strict';
import { buildSite } from './build.mjs';

const root = pathToFileURL(mkdtempSync(join(tmpdir(), 'tokentier-site-')) + '/');
after(() => rmSync(root, { recursive: true, force: true }));
await buildSite(root);
const html = readFileSync(new URL('index.html', root), 'utf8');
const css = readFileSync(new URL('index.css', root), 'utf8');

test('offline build links to the advertised GitHub installers without enabling analytics or an unverified mirror', () => {
  const version = html.match(/releases\/tag\/v([\d.]+)"/)[1];
  const base = `https://github.com/Dreamfutura-Stephen/TokenTier/releases/download/v${version}/TokenTier-${version}-`;
  assert.ok(html.includes(`data-os="macos" data-source="github" href="${base}macOS-Universal.dmg"`));
  assert.ok(html.includes(`data-os="windows" data-source="github" href="${base}Windows-x64-Setup.exe"`));
  assert.equal(html.match(/data-source=/g).length, 2);
  assert.ok(html.includes('class="mirror" hidden'));
  assert.ok(html.includes('class="primary button" href="#downloads"'));
  assert.doesNotMatch(html, /data-uas=/);
});

test('only Simplified Chinese shows the mirror row when a verified installer is available', () => {
  assert.match(css, /^\.mirror\s*\{\s*display:\s*none\b/m);
  assert.match(css, /^html\[lang="zh-CN"\] \.mirror:not\(\[hidden\]\)\s*\{\s*display:\s*flex\b/m);
});

test('all fragments, tab panels and SVG symbols have unique targets', () => {
  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map(match => match[1]);
  assert.equal(ids.length, new Set(ids).size);
  for (const [, id] of html.matchAll(/(?:href="#|aria-controls="|aria-labelledby=")([^"]+)"/g)) {
    assert.ok(ids.includes(id), id);
  }
});

test('the static package contains all screenshots and no mock server data', () => {
  assert.deepEqual(readdirSync(root).sort(), ['app.js', 'assets', 'index.css', 'index.html', 'locales.js']);
  const files = new Set([...readdirSync(new URL('assets/', root))]);
  for (const [, name] of (html + css).matchAll(/assets\/([\w-]+\.png)/g)) assert.ok(files.has(name), name);
  for (const [, id] of html.matchAll(/role="tab"[^>]* id="([^"]+)"/g)) assert.ok(files.has(id + '.png'), id);
});

test('the public site identifies its domain and links to the official repository and docs', () => {
  assert.equal(html.match(/rel="canonical"/g)?.length, 1);
  assert.equal(html.match(/property="og:url"/g)?.length, 1);
  assert.ok(html.includes('rel="canonical" href="https://tokentier.app/"'));
  assert.ok(html.includes('property="og:url" content="https://tokentier.app/"'));
  const repository = 'https://github.com/Dreamfutura-Stephen/TokenTier';
  for (const path of ['', '/blob/main/docs/features.en.md', '/releases', '/issues']) {
    assert.ok(html.includes('href="' + repository + path + '"'), path);
  }
});

test('English is the static default, including for Chinese browsers, unless a language was chosen', () => {
  assert.match(html, /<html lang="en">/);
  assert.match(html, /<title [^>]*>TokenTier · AI agent usage and quota dashboard<\/title>/);
  const script = html.match(/<script>([\s\S]+?)<\/script>/)[1];
  function language(saved, search = '') {
    const documentElement = { lang: 'en', dataset: {} };
    const localStorage = {
      getItem(key) {
        if (saved instanceof Error) throw saved;
        return key === 'tokentier-lang' ? saved : null;
      }
    };
    runInNewContext(script, {
      document: { documentElement }, navigator: { languages: ['zh-CN'], language: 'zh-CN' },
      localStorage, location: { search }, URLSearchParams
    });
    return documentElement.lang;
  }
  assert.equal(language(), 'en');
  assert.equal(language('zh-CN'), 'zh-CN');
  assert.equal(language('en'), 'en');
  assert.equal(language('invalid'), 'en');
  assert.equal(language(new Error('Storage blocked')), 'en');
  assert.equal(language('en', '?lang=zh-CN'), 'zh-CN');
  assert.equal(language('zh-CN', '?lang=en'), 'en');
  assert.equal(language('zh-CN', '?lang=invalid'), 'zh-CN');
});

test('all screenshots, platform tips and page metadata have translation keys', () => {
  for (const [tag] of html.matchAll(/<button role="tab"[^>]+>/g)) {
    assert.match(tag, /data-i18n-data-alt="[^"]+"/);
    if (tag.includes('aria-controls="desk-view"')) assert.match(tag, /data-i18n-data-tip="[^"]+"/);
  }
  assert.match(html, /<title data-i18n="title"/);
  assert.match(html, /<img src="assets\/dashboard.png"[^>]+data-i18n-alt="/);
  for (const [tag] of html.matchAll(/<meta (?:name="description"|property="og:(?:title|description)")[^>]+>/g)) {
    assert.match(tag, /data-i18n-content="[^"]+"/);
  }
});

test('desktop tabs keep the preview, description and language in sync', () => {
  const js = readFileSync(new URL('app.js', root), 'utf8');
  const sync = js.match(/function syncPreview\(tab\) \{[\s\S]*?\n\}/)[0];
  const image = {};
  const tip = {};
  const panel = { id: 'desk-view', querySelector: () => image };
  const content = [...html.matchAll(/data-platform="([^"]+)"/g)].map(([, platform]) => ({ dataset: { platform } }));
  const document = {
    getElementById: id => id === 'desk-tip' ? tip : panel,
    querySelectorAll: selector => selector === '[data-platform]' ? content : []
  };
  const files = readdirSync(new URL('assets/', root));
  for (const lang of ['zh-CN', 'en']) {
    for (const id of ['macos-island', 'windows-tray', 'macos-island']) {
      const tab = { id, getAttribute: () => 'desk-view', dataset: { tip: id, alt: lang + id } };
      runInNewContext(sync + '\nsyncPreview(tab)', { document, tab, root: { lang } });
      const name = id + (lang === 'en' ? '-en' : '') + '.png';
      assert.ok(files.includes(name), name);
      assert.equal(image.src, 'assets/' + name);
      assert.equal(image.alt, lang + id);
      assert.equal(tip.textContent, id);
      assert.deepEqual(content.filter(node => !node.hidden).map(node => node.dataset.platform), [id, id]);
    }
  }
});

test('all six translations cover the static English page and restore the original labels', () => {
  const languages = [...html.matchAll(/<option lang="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(languages, ['en', 'zh-CN', 'zh-TW', 'ja', 'ko', 'es', 'fr']);
  const messages = runInNewContext(readFileSync(new URL('locales.js', root), 'utf8') + '\nsiteTranslations');
  assert.deepEqual(Object.keys(messages).sort(), languages.slice(1).sort());
  const keys = new Set(['light', 'dark', ...Array.from(html.matchAll(/ data-i18n[\w-]*="([^"]+)"/g), m => m[1])]);
  for (const [locale, labels] of Object.entries(messages)) {
    assert.deepEqual(new Set(Object.keys(labels)), keys, locale);
    for (const key of keys) assert.equal(typeof labels[key], 'string', locale + ':' + key);
  }

  const js = readFileSync(new URL('app.js', root), 'utf8');
  const heading = { textContent: 'Features', getAttribute: () => 'features' };
  const mirror = { textContent: 'China mirror', getAttribute: () => 'mirror' };
  const guide = { href: 'docs/features.en.md' };
  const language = { selectedOptions: [{ dataset: { code: 'EN' } }] };
  const context = {
    root: {}, siteTranslations: messages, language, syncTheme() {},
    document: {
      getElementById: id => id === 'guide' ? guide : {},
      querySelectorAll: selector => selector === '[data-i18n]' ? [heading, mirror] : []
    }
  };
  runInNewContext(js.slice(js.indexOf('const translations'), js.indexOf("language.addEventListener")), context);
  for (const lang of [...languages, 'en']) {
    context.root.lang = lang;
    context.syncLanguage();
    assert.equal(heading.textContent, messages[lang]?.features ?? 'Features');
    assert.equal(mirror.textContent, messages[lang]?.mirror ?? 'China mirror');
    if (lang === 'zh-CN') assert.match(mirror.textContent, /GitHub.*国内镜像/);
    assert.equal(guide.href, lang.startsWith('zh') ? 'docs/features.md' : 'docs/features.en.md');
  }
});
