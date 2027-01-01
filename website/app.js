const root = document.documentElement;
const theme = document.querySelector('#theme');
const nav = document.querySelector('nav');
const menu = document.getElementById('menu');
const links = [...nav.querySelectorAll('a')];
const sections = links.map(link => document.querySelector(link.hash));

// Keep the English content from the static page, including the original tab labels.
const language = /** @type {HTMLSelectElement} */ (document.getElementById('language'));
const translations = [];
for (const attribute of ['', 'aria-label', 'title', 'alt', 'content', 'data-alt', 'data-tip']) {
  const key = attribute ? 'data-i18n-' + attribute : 'data-i18n';
  for (const node of document.querySelectorAll('[' + key + ']')) {
    const en = attribute ? node.getAttribute(attribute) : node.textContent;
    translations.push({ node, attribute, en, key: node.getAttribute(key) });
  }
}

function syncPreview(tab) {
  const panel = document.getElementById(tab.getAttribute('aria-controls'));
  const image = panel.querySelector('img');
  const desktop = panel.id === 'desk-view';
  const suffix = desktop && !root.lang.startsWith('zh') ? '-en' : '';
  image.src = 'assets/' + tab.id + suffix + '.png';
  image.alt = tab.dataset.alt;
  if (desktop) {
    const parts = /** @type {NodeListOf<HTMLElement>} */ (document.querySelectorAll('[data-platform]'));
    for (const part of parts) {
      part.hidden = part.dataset.platform !== tab.id;
    }
    document.getElementById('desk-tip').textContent = tab.dataset.tip;
  }
}

function syncLanguage() {
  language.value = root.lang;
  document.getElementById('language-code').textContent = language.selectedOptions[0].dataset.code;
  const guide = /** @type {HTMLAnchorElement} */ (document.getElementById('guide'));
  guide.href = guide.href.replace(/features(\.en)?\.md$/, root.lang.startsWith('zh') ? 'features.md' : 'features.en.md');
  for (const { node, attribute, key, en } of translations) {
    const value = siteTranslations[root.lang]?.[key] ?? en;
    if (attribute) node.setAttribute(attribute, value);
    else node.textContent = value;
  }
  document.querySelectorAll('[role=tab][aria-selected=true]').forEach(syncPreview);
  syncTheme();
}

language.addEventListener('change', () => {
  root.lang = language.value;
  try { localStorage.setItem('tokentier-lang', root.lang); } catch {}
  const url = new URL(location.href);
  if (url.searchParams.has('lang')) {
    url.searchParams.set('lang', root.lang);
    history.replaceState(history.state, '', url);
  }
  syncLanguage();
  highlightSection();
});

function syncTheme() {
  const light = root.dataset.theme === 'light';
  const label = siteTranslations[root.lang]?.[light ? 'dark' : 'light']
    ?? (light ? 'Switch to dark mode' : 'Switch to light mode');
  theme.setAttribute('aria-label', label);
  document.querySelector('meta[name="theme-color"]').setAttribute('content', getComputedStyle(root).getPropertyValue('--bg').trim());
}

theme.addEventListener('click', () => {
  root.dataset.theme = root.dataset.theme === 'light' ? 'dark' : 'light';
  try { localStorage.setItem('tokentier-theme', root.dataset.theme); } catch {}
  syncTheme();
  paintWaves();
});
syncLanguage();

// Legacy download counters use page-local IDs. Persistent measurement only
// starts after the visitor explicitly selects one available collection region.
function bindDownloads(container) {
  const { uas, version, reports } = container.dataset;
  if ((!uas && !reports) || location.origin !== 'https://tokentier.app' || !globalThis.crypto?.randomUUID) return;
  const key = 'tokentier-analytics-v1';
  const blocked = () => navigator.doNotTrack === '1' ||
    ('globalPrivacyControl' in navigator && navigator.globalPrivacyControl);
  if (blocked()) {
    try { localStorage.removeItem(key); } catch {}
    return;
  }

  const sessionId = crypto.randomUUID();
  const deviceId = crypto.randomUUID();
  const endpoints = { cn: 'https://auth.dreamfutura.com', global: 'https://gl-auth.dreamfutura.com' };
  const available = (reports || '').split(' ').filter(id => Object.hasOwn(endpoints, id));
  const fallback = { mode: uas ? 'clicks' : 'off' };
  function read() {
    try {
      const saved = JSON.parse(localStorage.getItem(key) || 'null');
      if (!saved) return fallback;
      if (saved.mode === 'off') return { mode: 'off' };
      if (Object.hasOwn(endpoints, saved.mode) && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(saved.id)) return saved;
    } catch { /* Storage may be disabled. */ }
    return fallback;
  }
  let choice = read();
  async function post(url, body) {
    if (blocked()) return;
    await fetch(url, {
      method: 'POST', keepalive: true, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
    });
  }
  function measure(fields) {
    if (!available.includes(choice.mode)) return;
    void post(endpoints[choice.mode] + '/api/v1/app-analytics/events', {
      appId: 'tokentier', platform: 'web', version, channel: fields.source || 'direct',
      eventId: crypto.randomUUID(), visitorId: choice.id, ...fields
    }).catch(() => {});
  }
  if (reports) {
    const picker = document.getElementById('measurement');
    function sync() {
      for (const option of picker.options) {
        option.disabled = option.value === 'clicks' ? !uas : option.value !== 'off' && !available.includes(option.value);
      }
      picker.value = choice.mode;
    }
    sync();
    picker.parentElement.hidden = false;
    picker.addEventListener('change', event => {
      if (!event.isTrusted) { sync(); return; }
      const mode = picker.value;
      choice = available.includes(mode) ? { mode, id: crypto.randomUUID() } :
        mode === 'clicks' && uas ? fallback : { mode: 'off' };
      try {
        localStorage.removeItem(key);
        if (choice.mode !== 'clicks') localStorage.setItem(key, JSON.stringify(choice));
      } catch { /* Only this page uses the choice if storage is blocked. */ }
      measure({ event: 'page_view', page: 'home' });
    });
    window.addEventListener('storage', event => {
      if (event.key === key || event.key === null) { choice = read(); sync(); }
    });
    window.addEventListener('pageshow', event => {
      if (event.persisted) { choice = read(); sync(); }
    });
    measure({ event: 'page_view', page: 'home' });
  }
  async function report(event) {
    if (event.defaultPrevented || !event.isTrusted ||
        event.button !== (event.type === 'auxclick' ? 1 : 0)) return;
    const { os, source } = event.currentTarget.dataset;
    if (choice.mode !== 'clicks') {
      measure({ event: 'download_click', os, source: source === 'cn' ? 'mirror' : source });
      return;
    }
    await post(uas + '/api/v1/analytics/track', { events: [{
      type: 'event', timestamp: Date.now(), appId: 'tokentier', platform: 'web', sessionId, deviceId,
      data: { event: 'download_click', version, os, source, arch: os === 'macos' ? 'universal' : 'x64' }
    }] });
  }
  // Keep navigation entirely in the browser. Never retry a failed beacon.
  for (const link of container.querySelectorAll('a[data-source]')) {
    for (const type of ['click', 'auxclick']) {
      link.addEventListener(type, event => report(event).catch(() => {}), { passive: true });
    }
  }
}
bindDownloads(document.getElementById('downloads'));

function setMenu(open) {
  nav.classList.toggle('open', open);
  menu.setAttribute('aria-expanded', open);
}
menu.addEventListener('click', event => {
  setMenu(!nav.classList.contains('open'));
  if (!event.detail && nav.classList.contains('open')) links[0].focus();
});
document.addEventListener('click', event => {
  if (event.target instanceof Node && !menu.contains(event.target)) setMenu(false);
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && nav.classList.contains('open')) {
    setMenu(false);
    menu.focus();
  }
});

function highlightSection() {
  const current = sections.filter(section => section.getBoundingClientRect().top <= innerHeight * .33).pop();
  links.forEach(link => {
    if (link.hash === '#' + current?.id) link.setAttribute('aria-current', 'location');
    else link.removeAttribute('aria-current');
  });
}
window.addEventListener('scroll', highlightSection, { passive: true });
highlightSection();

for (const list of document.querySelectorAll('[role=tablist]')) {
  const tabs = [...list.querySelectorAll('button')];
  const panel = document.getElementById(tabs[0].getAttribute('aria-controls'));
  const vertical = list.getAttribute('aria-orientation') === 'vertical';
  function select(tab) {
    tabs.forEach(item => {
      item.setAttribute('aria-selected', String(item === tab));
      item.tabIndex = item === tab ? 0 : -1;
    });
    panel.setAttribute('aria-labelledby', tab.id);
    syncPreview(tab);
  }
  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => select(tab));
    tab.addEventListener('keydown', event => {
      const keys = vertical ? ['ArrowUp', 'ArrowDown'] : ['ArrowLeft', 'ArrowRight'];
      let next;
      if (keys.includes(event.key)) next = (index + (event.key === keys[0] ? -1 : 1) + tabs.length) % tabs.length;
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = tabs.length - 1;
      else return;
      event.preventDefault();
      tabs[next].focus();
      select(tabs[next]);
    });
  });
}

const dialog = document.querySelector('dialog');
for (const button of document.querySelectorAll('.preview')) {
  button.addEventListener('click', () => {
    const image = button.querySelector('img');
    const enlarged = dialog.querySelector('img');
    enlarged.alt = image.alt;
    enlarged.src = image.src;
    dialog.classList.toggle('compact', Boolean(button.closest('.desk-view')));
    dialog.showModal();
    enlarged.parentElement.scrollTo(0, 0);
  });
}
dialog.addEventListener('click', event => {
  if (event.target === dialog || (event.target instanceof Element && event.target.closest('button'))) dialog.close();
});

// Render the particle field only when its size or palette changes.
const canvas = document.querySelector('canvas');
function paintWaves() {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const width = canvas.clientWidth;
  const height = canvas.clientHeight;
  const scale = Math.min(devicePixelRatio, 2);
  canvas.width = width * scale;
  canvas.height = height * scale;
  ctx.scale(scale, scale);
  const light = root.dataset.theme === 'light';
  const mobile = width < 680;
  const base = canvas.parentElement.offsetHeight;
  const amplitude = mobile ? 92 : Math.min(width * .157, 240);
  const color = light ? '88,136,0' : '181,248,48';
  let seed = 301;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  for (const reverse of [false, true]) {
    ctx.save();
    if (reverse) {
      ctx.translate(width, 0);
      ctx.scale(-1, 1);
    }
    const glow = ctx.createRadialGradient(width * .075, base - 32, 0, width * .075, base - 32, amplitude * 1.65);
    glow.addColorStop(0, 'rgba(' + color + ',.14)');
    glow.addColorStop(1, 'rgba(' + color + ',0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, width, height);
    ctx.fillStyle = 'rgb(' + color + ')';
    for (let i = 0; i < width * .65; i++) {
      const x = random() * width * .48;
      const y = random() * (base + 140);
      const size = .5 + random() ** 4 * 1.6;
      ctx.globalAlpha = random() * .7 * (1 - x / (width * .48)) * Math.min(1, y / 160);
      ctx.fillRect(x, y, size, size);
    }
    for (let row = 0; row < 64; row++) {
      const t = row / 63;
      const length = width * .48;
      const points = Math.round(length / (mobile ? 3 : 4));
      const ridge = Math.pow(1 - t, 3);
      const phase = reverse ? .38 : 0;
      ctx.beginPath();
      for (let point = 0; point <= points; point++) {
        const u = point / points;
        const x = u * length;
        const y = base + amplitude * (
          -.44 + t * .88 + .65 * u
          - (.39 + .08 * Math.cos(t * 7)) * Math.sin(u * 6.4 + .13 + t * 4.1 + phase)
          + .12 * Math.cos(u * 11 - t * 5 + phase)
        );
        const opacity = Math.pow(1 - u, 1.6);
        ctx.globalAlpha = opacity * (.45 + ridge * .55) * (.55 + .45 * random());
        const r = (.77 + ridge * .26) * (mobile ? .73 : 1);
        ctx.fillRect(x - r, y - r, r * 2, r * 2);
        ctx.lineTo(x, y);
      }
      if (row % 3 === 0) {
        const stroke = ctx.createLinearGradient(0, 0, length, 0);
        stroke.addColorStop(0, 'rgba(' + color + ',.55)');
        stroke.addColorStop(.84, 'rgba(' + color + ',0)');
        ctx.strokeStyle = stroke;
        ctx.globalAlpha = .27 + .65 * ridge;
        ctx.lineWidth = .7;
        ctx.stroke();
      }
    }
    ctx.restore();
  }
}
new ResizeObserver(paintWaves).observe(canvas);
