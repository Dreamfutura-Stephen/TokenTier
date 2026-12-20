import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';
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
