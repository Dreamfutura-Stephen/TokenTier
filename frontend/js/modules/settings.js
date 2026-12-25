// ============================================================
// Confirm Dialog — reusable confirmation modal
// ============================================================

// ============================================================
// Settings HTML Loader — injects views/settings.html into body
// ============================================================

async function loadSettingsView() {
  if (document.getElementById('settingsOverlay')) return; // already loaded
  try {
    const res = await fetch('views/settings.html');
    if (!res.ok) throw new Error('Failed to load settings.html');
    const html = await res.text();
    const host = document.createElement('div');
    host.innerHTML = html;
    while (host.firstChild) document.body.appendChild(host.firstChild);
  } catch (e) {
    console.error('[Settings] Failed to load settings view:', e);
  }
}

// ============================================================
// Confirm Dialog — reusable confirmation modal
// ============================================================

const ConfirmDialog = {
  _onOk: null,

  show({ title = '确认操作', body = '此操作不可撤销，确认继续？', okText = '确认', onOk } = {}) {
    const dialog = document.getElementById('confirmDialog');
    if (!dialog) return;
    document.getElementById('confirmTitle').textContent = title;
    document.getElementById('confirmBody').textContent = body;
    document.getElementById('confirmOk').textContent = okText;
    this._onOk = onOk || null;
    dialog.classList.add('active');
  },

  close() {
    const dialog = document.getElementById('confirmDialog');
    if (dialog) dialog.classList.remove('active');
    this._onOk = null;
  },

  init() {
    document.getElementById('confirmCancel')?.addEventListener('click', () => this.close());
    document.getElementById('confirmOk')?.addEventListener('click', () => {
      if (this._onOk) this._onOk();
      this.close();
    });
    // Click backdrop to cancel
    document.getElementById('confirmDialog')?.addEventListener('click', e => {
      if (e.target === e.currentTarget) this.close();
    });
  },
};

window.ConfirmDialog = ConfirmDialog;


  
  
  
// ============================================================
// Unified Island Configuration — 统一灵动岛配置
// ============================================================

function initUnifiedIslandSettings() {
  const enabledEl = document.getElementById('floatingIslandEnabled');
  const showAgentsEl = document.getElementById('islandShowAgents');
  const showQuotaEl = document.getElementById('islandShowQuota');
  const showNetworkEl = document.getElementById('islandShowNetwork');
  const positionEl = document.getElementById('islandPosition');

  if (!enabledEl) return;

  // 加载当前配置
  loadUnifiedIslandConfig();

  // 绑定事件
  enabledEl.addEventListener('change', (e) => {
    updateUnifiedIslandConfig('enabled', e.target.checked);
  });

  if (showAgentsEl) {
    showAgentsEl.addEventListener('change', (e) => {
      updateUnifiedIslandConfig('showAgents', e.target.checked);
    });
  }

  if (showQuotaEl) {
    showQuotaEl.addEventListener('change', (e) => {
      updateUnifiedIslandConfig('showQuota', e.target.checked);
    });
  }

  if (showNetworkEl) {
    showNetworkEl.addEventListener('change', (e) => {
      updateUnifiedIslandConfig('showNetwork', e.target.checked);
    });
  }

  if (positionEl) {
    positionEl.addEventListener('change', (e) => {
      updateUnifiedIslandConfig('position', e.target.value);
    });
  }
  
  // 立即应用当前配置
  applyCurrentIslandConfig();
}

function updateFloatingPositionVisibility(displayMode) {
  const positionRowEl = document.getElementById('floatingPositionRow');
  if (positionRowEl) {
    positionRowEl.style.display = displayMode === 'floating' ? 'flex' : 'none';
  }
}

function applyCurrentIslandConfig() {
  const saved = localStorage.getItem('unifiedIsland_config');
  const config = saved ? JSON.parse(saved) : {
    displayMode: 'floating',
    showAgents: true,
    showQuota: true,
    showNetwork: true,
    position: 'center'
  };

  console.log('[UnifiedIsland] Applying config:', config);

  // 根据显示模式更新相应的模块
  const isSystemTrayEnabled = config.displayMode === 'system-tray';
  const isFloatingEnabled = config.displayMode === 'floating';

  // 更新系统菜单栏配置
  if (window.systemMenuBar) {
    const systemMenuBarConfig = {
      enabled: isSystemTrayEnabled,
      showAgents: config.showAgents,
      showQuota: config.showQuota,
      showNetwork: config.showNetwork
    };
    console.log('[UnifiedIsland] Updating system menu bar:', systemMenuBarConfig);
    window.systemMenuBar.updateConfig(systemMenuBarConfig);
  } else {
    console.log('[UnifiedIsland] System menu bar not available');
  }

  // 也尝试在window加载后初始化
  window.addEventListener('load', () => {
    console.log('[SystemMenuBar] Window loaded, checking if systemMenuBar exists...');
    if (!window.systemMenuBar) {
      console.log('[SystemMenuBar] Creating systemMenuBar after window load...');
      window.systemMenuBar = new SystemMenuBar();
    }
  });

  // 手动测试函数
  window.testIslandConfig = function(mode = 'floating') {
    console.log('[Test] Testing island config with mode:', mode);
    
    const config = {
      displayMode: mode,
      showAgents: true,
      showQuota: true,
      showNetwork: true,
      position: 'center'
    };
    
    localStorage.setItem('unifiedIsland_config', JSON.stringify(config));
    
    // 重新应用配置
    if (typeof applyCurrentIslandConfig === 'function') {
      applyCurrentIslandConfig();
    }
    
    if (mode === 'floating') {
      console.log('[Test] Floating window mode enabled. Check for floating island on desktop top.');
    } else {
      console.log('[Test] System tray mode enabled. Check for system tray icon in menu bar.');
    }
  };

  // 更新浮动灵动岛配置
  if (window.floatingDynamicIsland) {
    const floatingIslandConfig = {
      enabled: isFloatingEnabled,
      showAgents: config.showAgents,
      showQuota: config.showQuota,
      showNetwork: config.showNetwork,
      position: config.position
    };
    console.log('[UnifiedIsland] Updating floating dynamic island:', floatingIslandConfig);
    window.floatingDynamicIsland.updateConfig(floatingIslandConfig);
  } else {
    console.log('[UnifiedIsland] Floating dynamic island not available');
  }
}

function loadUnifiedIslandConfig() {
  const saved = localStorage.getItem('unifiedIsland_config');
  const config = saved ? JSON.parse(saved) : {
    enabled: true, // 默认启用浮动弹窗
    showAgents: true,
    showQuota: true,
    showNetwork: true,
    position: 'center'
  };

  const enabledEl = document.getElementById('floatingIslandEnabled');
  const showAgentsEl = document.getElementById('islandShowAgents');
  const showQuotaEl = document.getElementById('islandShowQuota');
  const showNetworkEl = document.getElementById('islandShowNetwork');
  const positionEl = document.getElementById('islandPosition');

  if (enabledEl) enabledEl.checked = config.enabled;
  if (showAgentsEl) showAgentsEl.checked = config.showAgents;
  if (showQuotaEl) showQuotaEl.checked = config.showQuota;
  if (showNetworkEl) showNetworkEl.checked = config.showNetwork;
  if (positionEl) positionEl.value = config.position;
}

function updateUnifiedIslandConfig(key, value) {
  const saved = localStorage.getItem('unifiedIsland_config');
  const config = saved ? JSON.parse(saved) : {
    enabled: true,
    showAgents: true,
    showQuota: true,
    showNetwork: true,
    position: 'center'
  };

  config[key] = value;
  localStorage.setItem('unifiedIsland_config', JSON.stringify(config));

  // 更新浮动灵动岛配置
  if (window.floatingDynamicIsland) {
    const floatingIslandConfig = {
      enabled: config.enabled,
      showAgents: config.showAgents,
      showQuota: config.showQuota,
      showNetwork: config.showNetwork,
      position: config.position
    };
    console.log('[UnifiedIsland] Updating floating dynamic island:', floatingIslandConfig);
    window.floatingDynamicIsland.updateConfig(floatingIslandConfig);
  } else {
    console.log('[UnifiedIsland] Floating dynamic island not available');
  }
}
// ============================================================
// System Menu Bar Configuration — 系统菜单栏配置
// ============================================================

function initSystemMenuBarSettings() {
  const enabledEl = document.getElementById('systemMenuBarEnabled');
  const showAgentsEl = document.getElementById('systemMenuBarShowAgents');
  const showQuotaEl = document.getElementById('systemMenuBarShowQuota');
  const showNetworkEl = document.getElementById('systemMenuBarShowNetwork');

  if (!enabledEl) return;

  // 加载当前配置
  loadSystemMenuBarConfig();

  // 绑定事件
  enabledEl.addEventListener('change', (e) => {
    updateSystemMenuBarConfig('enabled', e.target.checked);
  });

  if (showAgentsEl) {
    showAgentsEl.addEventListener('change', (e) => {
      updateSystemMenuBarConfig('showAgents', e.target.checked);
    });
  }

  if (showQuotaEl) {
    showQuotaEl.addEventListener('change', (e) => {
      updateSystemMenuBarConfig('showQuota', e.target.checked);
    });
  }

  if (showNetworkEl) {
    showNetworkEl.addEventListener('change', (e) => {
      updateSystemMenuBarConfig('showNetwork', e.target.checked);
    });
  }
}

function loadSystemMenuBarConfig() {
  const saved = localStorage.getItem('systemMenuBar_config');
  const config = saved ? JSON.parse(saved) : {
    enabled: false,
    showAgents: true,
    showQuota: true,
    showNetwork: true,
    compactMode: false
  };

  const enabledEl = document.getElementById('systemMenuBarEnabled');
  const showAgentsEl = document.getElementById('systemMenuBarShowAgents');
  const showQuotaEl = document.getElementById('systemMenuBarShowQuota');
  const showNetworkEl = document.getElementById('systemMenuBarShowNetwork');

  if (enabledEl) enabledEl.checked = config.enabled;
  if (showAgentsEl) showAgentsEl.checked = config.showAgents;
  if (showQuotaEl) showQuotaEl.checked = config.showQuota;
  if (showNetworkEl) showNetworkEl.checked = config.showNetwork;
}

function updateSystemMenuBarConfig(key, value) {
  const saved = localStorage.getItem('systemMenuBar_config');
  const config = saved ? JSON.parse(saved) : {
    enabled: false,
    showAgents: true,
    showQuota: true,
    showNetwork: true,
    compactMode: false
  };

  config[key] = value;
  localStorage.setItem('systemMenuBar_config', JSON.stringify(config));

  // 通知系统菜单栏模块更新配置
  if (window.systemMenuBar) {
    window.systemMenuBar.updateConfig(config);
  }
}

// ============================================================
// Floating Dynamic Island Configuration — 浮动灵动岛配置
// ============================================================

function initFloatingDynamicIslandSettings() {
  const enabledEl = document.getElementById('floatingDynamicIslandEnabled');
  const showAgentsEl = document.getElementById('floatingDynamicIslandShowAgents');
  const showQuotaEl = document.getElementById('floatingDynamicIslandShowQuota');
  const showNetworkEl = document.getElementById('floatingDynamicIslandShowNetwork');
  const positionEl = document.getElementById('floatingDynamicIslandPosition');

  if (!enabledEl) return;

  // 加载当前配置
  loadFloatingDynamicIslandConfig();

  // 绑定事件
  enabledEl.addEventListener('change', (e) => {
    updateFloatingDynamicIslandConfig('enabled', e.target.checked);
  });

  if (showAgentsEl) {
    showAgentsEl.addEventListener('change', (e) => {
      updateFloatingDynamicIslandConfig('showAgents', e.target.checked);
    });
  }

  if (showQuotaEl) {
    showQuotaEl.addEventListener('change', (e) => {
      updateFloatingDynamicIslandConfig('showQuota', e.target.checked);
    });
  }

  if (showNetworkEl) {
    showNetworkEl.addEventListener('change', (e) => {
      updateFloatingDynamicIslandConfig('showNetwork', e.target.checked);
    });
  }

  if (positionEl) {
    positionEl.addEventListener('change', (e) => {
      updateFloatingDynamicIslandConfig('position', e.target.value);
    });
  }
}

function loadFloatingDynamicIslandConfig() {
  const saved = localStorage.getItem('floatingDynamicIsland_config');
  const config = saved ? JSON.parse(saved) : {
    enabled: false,
    showAgents: true,
    showQuota: true,
    showNetwork: true,
    position: 'center'
  };

  const enabledEl = document.getElementById('floatingDynamicIslandEnabled');
  const showAgentsEl = document.getElementById('floatingDynamicIslandShowAgents');
  const showQuotaEl = document.getElementById('floatingDynamicIslandShowQuota');
  const showNetworkEl = document.getElementById('floatingDynamicIslandShowNetwork');
  const positionEl = document.getElementById('floatingDynamicIslandPosition');

  if (enabledEl) enabledEl.checked = config.enabled;
  if (showAgentsEl) showAgentsEl.checked = config.showAgents;
  if (showQuotaEl) showQuotaEl.checked = config.showQuota;
  if (showNetworkEl) showNetworkEl.checked = config.showNetwork;
  if (positionEl) positionEl.value = config.position;
}

function updateFloatingDynamicIslandConfig(key, value) {
  const saved = localStorage.getItem('floatingDynamicIsland_config');
  const config = saved ? JSON.parse(saved) : {
    enabled: false,
    showAgents: true,
    showQuota: true,
    showNetwork: true,
    position: 'center'
  };

  config[key] = value;
  localStorage.setItem('floatingDynamicIsland_config', JSON.stringify(config));

  // 通知浮动灵动岛模块更新配置
  if (window.floatingDynamicIsland) {
    window.floatingDynamicIsland.updateConfig(config);
  }
}

// Update Badge — topbar update notification with download animation
// ============================================================

const UpdateBadge = {
  CURRENT_VERSION: '1.0.0',

  init() {
    const btn = document.getElementById('btnUpdateBadge');
    if (!btn) return;
    btn.addEventListener('click', () => this.startDownload());

    // Hook into settings "check update" button
    document.getElementById('btn-check-update')?.addEventListener('click', async () => {
      await this._checkUpdate();
    });

    // Auto-check on startup — only if user preference allows
    setTimeout(() => {
      const prefs = JSON.parse(localStorage.getItem('tokennet_settings') || '{}');
      const autoUpdate = prefs.autoUpdate !== false; // default true
      if (autoUpdate) this._checkUpdate({ silent: true });
    }, 2000);
  },

  // Call this to show the badge when an update is available
  showAvailable(version) {
    const btn = document.getElementById('btnUpdateBadge');
    if (!btn) return;
    this._availableVersion = version;
    btn.querySelector('.upd-badge-text').textContent = `有可用更新 v${version}`;
    btn.style.display = 'inline-flex';
    btn.classList.remove('upd-downloading', 'upd-done');
    document.getElementById('updBadgeStatus').textContent = '';
    document.getElementById('updProgressFill').style.width = '0%';
  },

  hide() {
    const btn = document.getElementById('btnUpdateBadge');
    if (btn) btn.style.display = 'none';
  },

  // Simulate download + install flow
  startDownload() {
    const btn = document.getElementById('btnUpdateBadge');
    const fill = document.getElementById('updProgressFill');
    const status = document.getElementById('updBadgeStatus');
    const icon = btn.querySelector('.material-symbols-outlined');
    if (!btn || btn.classList.contains('upd-downloading')) return;

    btn.classList.add('upd-downloading');
    icon.textContent = 'downloading';
    status.textContent = '下载中…';

    // Animate progress
    let pct = 0;
    const interval = setInterval(() => {
      // Simulate variable download speed
      pct += Math.random() * 12 + 3;
      if (pct >= 100) {
        pct = 100;
        clearInterval(interval);
        fill.style.width = '100%';
        status.textContent = '安装中…';
        icon.textContent = 'install_desktop';

        setTimeout(() => {
          btn.classList.remove('upd-downloading');
          btn.classList.add('upd-done');
          icon.textContent = 'check_circle';
          status.textContent = '安装完成，重启后生效';
          // Auto-hide after 4s
          setTimeout(() => this.hide(), 4000);
        }, 1500);
      } else {
        fill.style.width = pct + '%';
      }
    }, 200);
  },

  // Check for updates
  // silent=true → startup auto-check, no toast on "already up-to-date"
  async _checkUpdate({ silent = false } = {}) {
    const checkBtn = document.getElementById('btn-check-update');
    if (!silent && checkBtn) { checkBtn.textContent = '检查中…'; checkBtn.disabled = true; }

    // ── Replace fetch below with real version API ──────────────
    // Example:
    //   const res = await fetch('https://api.tokennet.io/version/latest');
    //   const { version: latestVersion } = await res.json();
    // ──────────────────────────────────────────────────────────
    await new Promise(r => setTimeout(r, silent ? 800 : 1200));
    const latestVersion = '1.0.0'; // no update (change to '1.1.0' to test)
    // const latestVersion = '1.1.0';
    // ──────────────────────────────────────────────────────────

    if (!silent && checkBtn) { checkBtn.textContent = '检查'; checkBtn.disabled = false; }

    if (this._isNewer(latestVersion, this.CURRENT_VERSION)) {
      this.showAvailable(latestVersion);
      if (!silent) {
        UIModule.showToast(`发现新版本 v${latestVersion}，点击顶部徽章开始更新`, 'success');
      }
    } else if (!silent) {
      UIModule.showToast('当前已是最新版本 v' + this.CURRENT_VERSION, 'success');
    }
  },

  _isNewer(a, b) {
    const pa = a.split('.').map(Number);
    const pb = b.split('.').map(Number);
    for (let i = 0; i < 3; i++) {
      if ((pa[i] || 0) > (pb[i] || 0)) return true;
      if ((pa[i] || 0) < (pb[i] || 0)) return false;
    }
    return false;
  },
};

window.UpdateBadge = UpdateBadge;

// ============================================================
// Shortcuts Module — keybinding config, recording, persistence
// ============================================================

const ShortcutsModule = {
  STORAGE_KEY: 'tokennet_shortcuts',

  // Default bindings  { id, keys: string[], enabled, action }
  DEFAULTS: [
    { id: 'zoom-in',       keys: ['Meta','Equal'],      enabled: true,  action: () => {} },
    { id: 'zoom-out',      keys: ['Meta','Minus'],       enabled: true,  action: () => {} },
    { id: 'open-settings', keys: ['Meta','Comma'],       enabled: true,  action: () => { if (window.SettingsModule) SettingsModule.open(); } },
    { id: 'toggle-window', keys: [],                     enabled: true,  action: () => {} },
    { id: 'new-chat',      keys: ['Meta','KeyN'],        enabled: true,  action: () => {} },
    { id: 'open-gateway',  keys: ['Meta','Digit1'],      enabled: true,  action: () => { document.querySelector('.nav-item[data-target="gateway"]')?.click(); } },
    { id: 'open-models',   keys: ['Meta','Digit2'],      enabled: true,  action: () => { document.querySelector('.nav-item[data-target="models"]')?.click(); } },
    { id: 'open-agents',   keys: ['Meta','Digit3'],      enabled: true,  action: () => { document.querySelector('.nav-item[data-target="agents"]')?.click(); } },
  ],

  _bindings: [],    // active bindings (merged defaults + user overrides)
  _recording: null, // id currently being recorded

  load() {
    try {
      const saved = JSON.parse(localStorage.getItem(this.STORAGE_KEY) || '{}');
      this._bindings = this.DEFAULTS.map(d => ({
        ...d,
        keys:    saved[d.id]?.keys    ?? d.keys,
        enabled: saved[d.id]?.enabled ?? d.enabled,
      }));
    } catch {
      this._bindings = this.DEFAULTS.map(d => ({ ...d }));
    }
  },

  save() {
    const out = {};
    this._bindings.forEach(b => { out[b.id] = { keys: b.keys, enabled: b.enabled }; });
    localStorage.setItem(this.STORAGE_KEY, JSON.stringify(out));
  },

  getBinding(id) {
    return this._bindings.find(b => b.id === id);
  },

  // ── Format keys for display ──────────────────────────────
  _formatKeys(keys) {
    if (!keys || keys.length === 0) return '按下快捷键';
    const isMac = navigator.platform.toUpperCase().includes('MAC');
    const map = {
      Meta: isMac ? '⌘' : 'Win',
      Control: isMac ? '⌃' : 'Ctrl',
      Alt:  isMac ? '⌥' : 'Alt',
      Shift: isMac ? '⇧' : 'Shift',
      Equal: '=', Minus: '-', Comma: ',',
      Digit0: '0', Digit1: '1', Digit2: '2', Digit3: '3',
      Digit4: '4', Digit5: '5', Digit6: '6', Digit7: '7',
      Digit8: '8', Digit9: '9',
      Escape: 'Esc', Backspace: '⌫', Tab: '⇥',
      Space: 'Space', Enter: '↩',
      ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
    };
    return keys.map(k => {
      if (map[k]) return map[k];
      if (k.startsWith('Key')) return k.slice(3);
      if (k.startsWith('F') && !isNaN(k.slice(1))) return k;
      return k;
    }).join(' + ');
  },

  // ── Render all binding labels ────────────────────────────
  renderAll(overlay) {
    this._bindings.forEach(b => {
      const bindingEl = overlay.querySelector(`.sc-binding[data-sc-id="${b.id}"]`);
      if (bindingEl) bindingEl.textContent = this._formatKeys(b.keys);

      const toggle = overlay.querySelector(`.sc-toggle input[data-sc-id="${b.id}"]`);
      if (toggle) toggle.checked = b.enabled;

      const row = overlay.querySelector(`.sc-row[data-sc-id="${b.id}"]`);
      if (row) row.classList.toggle('sc-row--disabled', !b.enabled);
    });
  },

  // ── Bind UI events ───────────────────────────────────────
  bindUI(overlay) {
    // Record button
    overlay.querySelectorAll('.sc-btn-record').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-sc-id');
        this._startRecording(id, overlay);
      });
    });

    // Reset button
    overlay.querySelectorAll('.sc-btn-reset').forEach(btn => {
      btn.addEventListener('click', () => {
        const id = btn.getAttribute('data-sc-id');
        const def = this.DEFAULTS.find(d => d.id === id);
        if (!def) return;
        const b = this.getBinding(id);
        if (b) { b.keys = [...def.keys]; this.save(); this.renderAll(overlay); }
        UIModule.showToast('已恢复默认快捷键', 'success');
      });
    });

    // Toggle enable
    overlay.querySelectorAll('.sc-toggle input').forEach(chk => {
      chk.addEventListener('change', () => {
        const id = chk.getAttribute('data-sc-id');
        const b = this.getBinding(id);
        if (b) { b.enabled = chk.checked; this.save(); this.renderAll(overlay); }
      });
    });

    // Cancel recording
    overlay.querySelector('#scRecordingCancel')?.addEventListener('click', () => {
      this._stopRecording(overlay);
    });
  },

  // ── Recording flow ───────────────────────────────────────
  _startRecording(id, overlay) {
    this._recording = id;
    const hint = overlay.querySelector('#scRecordingHint');
    const hintText = overlay.querySelector('#scRecordingHintText');
    if (hint) { hint.style.display = 'flex'; }
    if (hintText) hintText.textContent = '请按下快捷键组合…';

    // Highlight the row
    overlay.querySelectorAll('.sc-row').forEach(r => r.classList.remove('sc-row--recording'));
    overlay.querySelector(`.sc-row[data-sc-id="${id}"]`)?.classList.add('sc-row--recording');

    this._onKeyDown = (e) => {
      e.preventDefault();
      e.stopPropagation();
      const ignore = ['Meta','Control','Alt','Shift'];
      if (ignore.includes(e.key)) return; // wait for non-modifier

      const keys = [];
      if (e.metaKey)    keys.push('Meta');
      if (e.ctrlKey)    keys.push('Control');
      if (e.altKey)     keys.push('Alt');
      if (e.shiftKey)   keys.push('Shift');
      keys.push(e.code);

      const b = this.getBinding(id);
      if (b) { b.keys = keys; this.save(); this.renderAll(overlay); }
      if (hintText) hintText.textContent = `已设置: ${this._formatKeys(keys)}`;
      setTimeout(() => this._stopRecording(overlay), 600);
    };

    document.addEventListener('keydown', this._onKeyDown, { capture: true });
  },

  _stopRecording(overlay) {
    this._recording = null;
    if (this._onKeyDown) {
      document.removeEventListener('keydown', this._onKeyDown, { capture: true });
      this._onKeyDown = null;
    }
    overlay.querySelectorAll('.sc-row').forEach(r => r.classList.remove('sc-row--recording'));
    const hint = overlay.querySelector('#scRecordingHint');
    if (hint) setTimeout(() => { hint.style.display = 'none'; }, 400);
  },

  // ── Global keydown listener — fires registered actions ───
  listenGlobal() {
    document.addEventListener('keydown', (e) => {
      if (this._recording) return; // skip while recording
      // Skip if focus is in an input/textarea
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || document.activeElement?.isContentEditable) return;

      this._bindings.forEach(b => {
        if (!b.enabled || !b.keys.length || !b.action) return;
        const needMeta  = b.keys.includes('Meta');
        const needCtrl  = b.keys.includes('Control');
        const needAlt   = b.keys.includes('Alt');
        const needShift = b.keys.includes('Shift');
        const code      = b.keys.find(k => !['Meta','Control','Alt','Shift'].includes(k));
        if (
          e.metaKey  === needMeta  &&
          e.ctrlKey  === needCtrl  &&
          e.altKey   === needAlt   &&
          e.shiftKey === needShift &&
          e.code     === code
        ) {
          e.preventDefault();
          b.action();
        }
      });
    });
  },

  init(overlay) {
    this.load();
    this.renderAll(overlay);
    this.bindUI(overlay);
    this.listenGlobal();
  },
};

window.ShortcutsModule = ShortcutsModule;

// ============================================================
// Settings Module — independent full-screen overlay
// ============================================================

const SettingsModule = {

  STORAGE_KEY: 'tokennet_settings',

  // Load persisted prefs from localStorage
  loadPrefs() {
    try {
      return JSON.parse(localStorage.getItem(this.STORAGE_KEY) || '{}');
    } catch { return {}; }
  },

  savePrefs(patch) {
    const prefs = { ...this.loadPrefs(), ...patch };
    localStorage.setItem(this.STORAGE_KEY, JSON.stringify(prefs));
  },

  init() {
    const overlay = document.getElementById('settingsOverlay');
    if (!overlay) return;

    // ── Sub-nav switching ──────────────────────────────────────
    overlay.querySelectorAll('.stg-nav-item').forEach(item => {
      item.addEventListener('click', () => {
        const stg = item.getAttribute('data-stg');
        overlay.querySelectorAll('.stg-nav-item').forEach(i => i.classList.remove('stg-nav-active'));
        item.classList.add('stg-nav-active');
        overlay.querySelectorAll('.stg-panel').forEach(p => p.style.display = 'none');
        const panel = overlay.querySelector('#stg-' + stg);
        if (panel) panel.style.display = 'block';
      });
    });

    // ── Restore saved prefs to UI ──────────────────────────────
    this._bindAppearance(overlay);
    this._restorePrefs(overlay);
    this._bindGeneral(overlay);
    this._bindShortcuts(overlay);
    this._bindAgents(overlay);
    this._bindStartup(overlay);
    this._bindTray(overlay);
    this._bindCleanup(overlay);
    this._bindUpdate(overlay);

    // 初始化合并后的灵动岛设置
    initUnifiedIslandSettings();

    if (window.ShortcutsModule) ShortcutsModule.init(overlay);
    
    console.log('[Settings] Module initialized');
  },

  // ── Restore UI state from localStorage ──────────────────────
  _restorePrefs(overlay) {
    const prefs = this.loadPrefs();

    // Autostart
    const autostart = overlay.querySelector('#toggle-autostart');
    if (autostart) autostart.checked = prefs.autostart ?? false;

    // Minimize to tray
    const tray = overlay.querySelector('#toggle-tray');
    if (tray) tray.checked = prefs.tray ?? false;

    // Auto clean logs
    const autoClean = overlay.querySelector('#toggle-autoclean');
    if (autoClean) autoClean.checked = prefs.autoClean ?? true;

    // Auto update
    const autoUpdate = overlay.querySelector('#toggle-autoupdate');
    if (autoUpdate) autoUpdate.checked = prefs.autoUpdate ?? true;

    // Language select
    const langSelect = overlay.querySelector('#select-language');
    if (langSelect) {
      langSelect.value = localStorage.getItem('tokennet_language') || 'en';
    }

    // Theme
    const savedTheme = prefs.theme || 'dark';
    this._applyTheme(savedTheme, overlay);

    // Compact mode
    const compact = overlay.querySelector('#toggle-compact');
    const isCompact = prefs.compact ?? false;
    if (compact) compact.checked = isCompact;
    document.body.classList.toggle('compact-mode', isCompact);
  },

  // ── General panel bindings ───────────────────────────────────
  _bindGeneral(overlay) {
    // Autostart toggle
    overlay.querySelector('#toggle-autostart')?.addEventListener('change', e => {
      const val = e.target.checked;
      this.savePrefs({ autostart: val });
      if (AppState.isTauri && AppState.invoke) {
        AppState.invoke('plugin:autostart|enable').catch(() => {});
      }
      UIModule.showToast(val ? '已启用开机自启动' : '已关闭开机自启动', 'success');
    });

    // Tray toggle
    overlay.querySelector('#toggle-tray')?.addEventListener('change', e => {
      this.savePrefs({ tray: e.target.checked });
      UIModule.showToast(e.target.checked ? '下次启动将最小化到托盘' : '已关闭最小化到托盘', 'success');
    });

    // Auto clean logs toggle
    overlay.querySelector('#toggle-autoclean')?.addEventListener('change', e => {
      this.savePrefs({ autoClean: e.target.checked });
      UIModule.showToast(e.target.checked ? '已启用自动清理日志' : '已关闭自动清理日志', 'success');
    });

    // Clear cache button — show confirm dialog first
    overlay.querySelector('#btn-clear-cache')?.addEventListener('click', () => {
      ConfirmDialog.show({
        title: '清除所有缓存',
        body: '本地缓存数据将被删除，不影响渠道配置。此操作不可撤销，确认继续？',
        okText: '立即清除',
        onOk: () => {
          const keep = ['tokennet_session', 'tokennet_email', 'tokennet_language', 'tokennet_settings'];
          Object.keys(localStorage)
            .filter(k => k.startsWith('tokennet_') && !keep.includes(k))
            .forEach(k => localStorage.removeItem(k));
          UIModule.showToast('缓存已清除', 'success');
        },
      });
    });

    // Language select
    overlay.querySelector('#select-language')?.addEventListener('change', e => {
      const lang = e.target.value;
      localStorage.setItem('tokennet_language', lang);
      if (window.LanguageModule) LanguageModule.switchLanguage(lang);
      UIModule.showToast('语言已切换，部分文字需刷新后生效', 'success');
    });

    // Auto update toggle
    overlay.querySelector('#toggle-autoupdate')?.addEventListener('change', e => {
      const enabled = e.target.checked;
      this.savePrefs({ autoUpdate: enabled });
      // If just enabled, run a check immediately
      if (enabled && window.UpdateBadge) UpdateBadge._checkUpdate({ silent: true });
      // If disabled, hide the badge if it's in idle state
      if (!enabled && window.UpdateBadge) UpdateBadge.hide();
      UIModule.showToast(enabled ? '已启用自动更新' : '已关闭自动更新', 'success');
    });

    // Check update button — handled by UpdateBadge.init()
  },

  // ── Agents visibility panel bindings ────────────────────────
  _bindAgents(overlay) {
    const VIS_KEY   = 'tokennet_agents_visibility';
    const ORDER_KEY = 'tokennet_agents_order';
    const DEFAULT_ORDER = ['claudecode','codex','opencode','openclaw','hermes','grokbuild','windsurf'];

    let visibility = {};
    try { visibility = JSON.parse(localStorage.getItem(VIS_KEY) || '{}'); } catch {}

    // ── Restore saved order: re-sort rows in the DOM ─────────
    const group = overlay.querySelector('#agentOrderGroup');
    const savedOrder = (() => {
      try { return JSON.parse(localStorage.getItem(ORDER_KEY) || 'null'); } catch { return null; }
    })() || DEFAULT_ORDER;

    if (group) {
      savedOrder.forEach(id => {
        const row = group.querySelector(`[data-agent-id="${id}"]`);
        if (row) group.appendChild(row); // move to end in order
      });
    }

    // ── Restore visibility toggles ───────────────────────────
    savedOrder.forEach(id => {
      const isVisible = visibility[id] !== false;
      const toggle = overlay.querySelector(`#agent-visible-${id}`);
      if (toggle) toggle.checked = isVisible;
      this._applyAgentVisibility(id, isVisible);

      toggle?.addEventListener('change', (e) => {
        visibility[id] = e.target.checked;
        localStorage.setItem(VIS_KEY, JSON.stringify(visibility));
        this._applyAgentVisibility(id, e.target.checked);
      });
    });

    // ── Drag-and-drop sort ───────────────────────────────────
    if (!group) return;
    let dragging = null;

    group.querySelectorAll('.agent-sortable-row').forEach(row => {
      row.addEventListener('dragstart', (e) => {
        dragging = row;
        row.classList.add('agent-row--dragging');
        e.dataTransfer.effectAllowed = 'move';
      });
      row.addEventListener('dragend', () => {
        row.classList.remove('agent-row--dragging');
        group.querySelectorAll('.agent-sortable-row').forEach(r => r.classList.remove('agent-row--over'));
        dragging = null;
        // Save new order
        const order = [...group.querySelectorAll('.agent-sortable-row')].map(r => r.dataset.agentId);
        localStorage.setItem(ORDER_KEY, JSON.stringify(order));
        this._applyAgentOrder(order);
      });
      row.addEventListener('dragover', (e) => {
        e.preventDefault();
        if (!dragging || dragging === row) return;
        group.querySelectorAll('.agent-sortable-row').forEach(r => r.classList.remove('agent-row--over'));
        row.classList.add('agent-row--over');
        const rect = row.getBoundingClientRect();
        const after = e.clientY > rect.top + rect.height / 2;
        if (after) row.after(dragging);
        else row.before(dragging);
      });
      row.addEventListener('dragleave', () => {
        row.classList.remove('agent-row--over');
      });
    });
  },

  _applyAgentOrder(order) {
    const container = document.getElementById('engineScrollContainer');
    if (!container) return;
    order.forEach(id => {
      const card = container.querySelector(`.engine-card-item[data-engine="${id}"]`);
      if (card) container.appendChild(card);
    });
  },

  _applyAgentVisibility(engineId, visible) {
    const card = document.querySelector(`.engine-card-item[data-engine="${engineId}"]`);
    if (!card) return;
    card.style.display = visible ? '' : 'none';
    if (!visible && card.classList.contains('active')) {
      const container = card.closest('#engineScrollContainer');
      const first = container?.querySelector('.engine-card-item:not([style*="display: none"]):not([style*="display:none"])');
      if (first) {
        card.classList.remove('active');
        first.classList.add('active');
        const engineKey = first.dataset.engine;
        if (engineKey && window.AgentsModule) AgentsModule.renderModelPool(engineKey);
      }
    }
    if (window.AgentsModule) AgentsModule._updateScrollButtons();
  },

  // ── Appearance panel bindings ────────────────────────────────
  _bindAppearance(overlay) {
    overlay.querySelectorAll('.stg-theme-card').forEach(card => {
      card.addEventListener('click', () => {
        const theme = card.getAttribute('data-theme');
        this.savePrefs({ theme });
        this._applyTheme(theme, overlay);
        UIModule.showToast(`已切换到${theme === 'dark' ? '深色' : theme === 'light' ? '浅色' : '跟随系统'}主题`, 'success');
      });
    });

    // Compact mode toggle
    overlay.querySelector('#toggle-compact')?.addEventListener('change', e => {
      document.body.classList.toggle('compact-mode', e.target.checked);
      this.savePrefs({ compact: e.target.checked });
    });
  },

  _applyTheme(theme, overlay) {
    const root = document.documentElement;
    // Update theme cards UI
    if (overlay) {
      overlay.querySelectorAll('.stg-theme-card').forEach(c => {
        c.classList.toggle('stg-theme-active', c.getAttribute('data-theme') === theme);
      });
    }
    // Remove previous theme classes
    root.classList.remove('theme-light', 'theme-dark');

    if (theme === 'light') {
      root.classList.add('theme-light');
    } else if (theme === 'system') {
      const mq = window.matchMedia('(prefers-color-scheme: dark)');
      const apply = (dark) => {
        root.classList.remove('theme-light', 'theme-dark');
        if (!dark) root.classList.add('theme-light');
      };
      apply(mq.matches);
      // Remove old listener if any, then re-attach
      if (this._systemThemeListener) mq.removeEventListener('change', this._systemThemeListener);
      this._systemThemeListener = (e) => apply(e.matches);
      mq.addEventListener('change', this._systemThemeListener);
    } else {
      // dark — default, no class needed; remove system listener
      if (this._systemThemeListener) {
        window.matchMedia('(prefers-color-scheme: dark)').removeEventListener('change', this._systemThemeListener);
        this._systemThemeListener = null;
      }
    }
  },

  open() {
    const overlay = document.getElementById('settingsOverlay');
    if (!overlay) return;
    // Close any full-screen overlays that may be stacked on top
    if (window.GatewayModule) GatewayModule.closeChannelConfig();
    const chOverlay = document.getElementById('channelConfigOverlay');
    if (chOverlay) chOverlay.style.display = 'none';
    const panels = overlay.querySelectorAll('.stg-panel');
    const navItems = overlay.querySelectorAll('.stg-nav-item');
    panels.forEach((p, i) => p.style.display = i === 0 ? 'block' : 'none');
    navItems.forEach((n, i) => n.classList.toggle('stg-nav-active', i === 0));
    overlay.classList.add('stg-overlay--visible');
  },

  close() {
    const overlay = document.getElementById('settingsOverlay');
    if (overlay) overlay.classList.remove('stg-overlay--visible');
  },
};

window.SettingsModule = SettingsModule;
