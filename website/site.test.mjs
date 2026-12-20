import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import assert from 'node:assert/strict';
import './build.mjs';

const root = new URL('./dist/', import.meta.url);
const html = readFileSync(new URL('index.html', root), 'utf8');
const css = readFileSync(new URL('index.css', root), 'utf8');

test('both installers and the final download button use the latest official release', () => {
  const buttons = [...html.matchAll(/<a class="[^"]*\bbutton\b[^"]*" href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g)];
  assert.equal(buttons.length, 3);
  for (const [, url] of buttons) assert.equal(url, 'https://github.com/Dreamfutura-Stephen/TokenTier/releases/latest');
  assert.match(buttons[0][2], /macOS/);
  assert.match(buttons[1][2], /Windows/);
});

test('all fragments, tab panels and SVG symbols have unique targets', () => {
  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map(match => match[1]);
  assert.equal(ids.length, new Set(ids).size);
  for (const [, id] of html.matchAll(/(?:href="#|aria-controls="|aria-labelledby=")([^"]+)"/g)) {
    assert.ok(ids.includes(id), id);
  }
});

test('the static package contains all screenshots and no mock server data', () => {
  assert.deepEqual(readdirSync(root).sort(), ['app.js', 'assets', 'index.css', 'index.html']);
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
  for (const path of ['', '/blob/main/docs/features.md', '/releases', '/issues']) {
    assert.ok(html.includes('href="' + repository + path + '"'), path);
  }
});

test('language follows the first supported browser choice unless the visitor saved a preference', () => {
  const script = html.match(/<script>([\s\S]+?)<\/script>/)[1];
  function language(languages, saved, language) {
    const documentElement = { dataset: {} };
    const localStorage = {
      getItem(key) {
        if (saved instanceof Error) throw saved;
        return key === 'tokentier-lang' ? saved : null;
      }
    };
    runInNewContext(script, { document: { documentElement }, navigator: { languages, language }, localStorage });
    return documentElement.lang;
  }
  assert.equal(language(['fr', 'zh-Hant', 'en']), 'zh-CN');
  assert.equal(language(['en-US', 'zh-CN']), 'en');
  assert.equal(language([], undefined, 'zh_TW'), 'zh-CN');
  assert.equal(language(['zh-CN'], 'en'), 'en');
  assert.equal(language(['en'], 'zh-CN'), 'zh-CN');
  assert.equal(language(['zh'], 'invalid'), 'zh-CN');
  assert.equal(language(['zh'], new Error('Storage blocked')), 'zh-CN');
  assert.equal(language(['de-DE']), 'en');
  assert.equal(language(), 'en');
});

test('all screenshots, platform tips and page metadata have English alternatives', () => {
  for (const [tag] of html.matchAll(/<button role="tab"[^>]+>/g)) {
    assert.match(tag, /data-en-data-alt="[^"]+"/);
    if (tag.includes('aria-controls="desk-view"')) assert.match(tag, /data-en-data-tip="[^"]+"/);
  }
  assert.match(html, /<title data-en="TokenTier/);
  assert.match(html, /<img src="assets\/dashboard.png"[^>]+data-en-alt="/);
  for (const [tag] of html.matchAll(/<meta (?:name="description"|property="og:(?:title|description)")[^>]+>/g)) {
    assert.match(tag, /data-en-content="[^"]+"/);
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
