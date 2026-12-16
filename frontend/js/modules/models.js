// ============================================================
// 本地模型管理模块
// ============================================================

const ModelsModule = {

  init() {
    console.log('[Models] Initializing...');
    this.loadData();
    this.bindEvents();
    this.render();
    console.log('[Models] Initialized successfully!');
  },

  loadData() {
    const saved = localStorage.getItem('tokennet_open_models');
    if (saved) {
      try { AppState.openModels = JSON.parse(saved); } catch(e) {}
    }
    // fallback demo data
    if (!AppState.openModels || AppState.openModels.length === 0) {
      AppState.openModels = [
        {
          id: 1, name: '本地 Qwen 节点', runtime: 'Ollama',
          endpoint: 'http://127.0.0.1:11434/v1/chat/completions',
          apiKey: '', modelName: 'qwen2.5-coder:7b', contextWindow: 32768,
          qpsLimit: 2, quotaLimit: 150000, quotaUsed: 20000,
          avgLatencyMs: 180, status: 'ACTIVE', isEnabled: true, isShared: true,
        },
      ];
    }
    console.log('[Models] Loaded', AppState.openModels.length, 'models');
  },

  bindEvents() {
    // ── Modal save / close ──
    const btnSave = document.getElementById('btnSaveOpenModel');
    if (btnSave) btnSave.addEventListener('click', () => this.saveModel());

    document.querySelectorAll('[data-close-modal="openModelModal"]').forEach(btn => {
      btn.addEventListener('click', () => {
        this.resetForm();
        const modal = document.getElementById('openModelModal');
        if (modal) modal.classList.remove('active');
      });
    });

    const btnAdd = document.getElementById('btnAddNewOpenModel');
    if (btnAdd) btnAdd.addEventListener('click', () => this.openModal(null));

    // ── Tab switching ──
    document.querySelectorAll('.mdl-tab').forEach(tab => {
      tab.addEventListener('click', () => {
        document.querySelectorAll('.mdl-tab').forEach(t => t.classList.remove('active'));
        tab.classList.add('active');
        const which = tab.dataset.mdlTab;
        const consolePanel   = document.getElementById('mdl-panel-console');
        const instancesPanel = document.getElementById('mdl-panel-instances');
        if (consolePanel)   consolePanel.style.display   = which === 'console'   ? '' : 'none';
        if (instancesPanel) instancesPanel.style.display = which === 'instances' ? '' : 'none';
        if (which === 'instances') this.render();
      });
    });

    // ── Mode card selection ──
    const modeMap = { performance: 'active-green', balance: 'active-blue', expert: 'active-white' };
    document.querySelectorAll('.mdl-mode-card').forEach(card => {
      card.addEventListener('click', () => {
        document.querySelectorAll('.mdl-mode-card').forEach(c =>
          c.classList.remove('active-green', 'active-blue', 'active-white'));
        card.classList.add(modeMap[card.dataset.mode] || 'active-green');
      });
    });

    // ── Launch button toggle ──
    let _running = false;
    let _metricsTimer = null;
    const launchBtn = document.getElementById('mdlLaunchBtn');
    if (launchBtn) {
      launchBtn.addEventListener('click', () => {
        _running = !_running;
        if (_running) {
          launchBtn.classList.add('running');
          launchBtn.innerHTML = '<span class="material-symbols-outlined" style="font-size:28px;font-variation-settings:\'FILL\' 1;">stop_circle</span> 停止运行';
          this._appendLog('success', '模型引擎已启动，正在监听推理请求...');
          _metricsTimer = this._startMetrics();
        } else {
          launchBtn.classList.remove('running');
          launchBtn.innerHTML = '<span class="material-symbols-outlined" style="font-size:28px;font-variation-settings:\'FILL\' 1;">play_arrow</span> 启动运行';
          this._appendLog('info', '模型引擎已停止。');
          if (_metricsTimer) { clearInterval(_metricsTimer); _metricsTimer = null; }
          this._resetMetrics();
        }
      });
    }

    // ── Switch model → jump to instances tab ──
    document.getElementById('btnSwitchModel')?.addEventListener('click', () => {
      document.querySelector('.mdl-tab[data-mdl-tab="instances"]')?.click();
    });
  },

  // ── Log helper ────────────────────────────────────────────
  _appendLog(level, msg) {
    const body = document.getElementById('mdlLogBody');
    if (!body) return;
    const now = new Date();
    const ts = `[${String(now.getHours()).padStart(2,'0')}:${String(now.getMinutes()).padStart(2,'0')}:${String(now.getSeconds()).padStart(2,'0')}]`;
    const labels = { info: '[INFO]', success: '[SUCCESS]', warn: '[WARN]' };
    const row = document.createElement('div');
    row.className = 'mdl-log-row';
    row.innerHTML = `<span class="mdl-log-ts">${ts}</span><span class="mdl-log-level ${level}">${labels[level]||'[INFO]'}</span><span class="mdl-log-msg ${level}">${msg}</span>`;
    body.appendChild(row);
    body.scrollTop = body.scrollHeight;
  },

  // ── Mock metrics ──────────────────────────────────────────
  _startMetrics() {
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    const bar = (id, pct) => { const el = document.getElementById(id); if (el) el.style.width = pct + '%'; };
    const tick = () => {
      const tps = (38 + Math.random() * 10).toFixed(1);
      const lat = Math.round(130 + Math.random() * 30);
      const total = (1.0 + Math.random() * 0.5).toFixed(1);
      const vramUsed = (11 + Math.random() * 3).toFixed(1);
      const vramPct = Math.round(vramUsed / 24 * 100);
      const gpuPct = Math.round(80 + Math.random() * 15);
      // Perf card
      const tpsEl = document.getElementById('mdlStatTps');
      if (tpsEl) tpsEl.innerHTML = tps + ' <span class="mdl-stat-unit">token/s</span>';
      const latEl = document.getElementById('mdlStatLatency');
      if (latEl) latEl.innerHTML = lat + ' <span style="font-size:10px;">ms</span>';
      const totEl = document.getElementById('mdlStatTotal');
      if (totEl) totEl.innerHTML = total + ' <span style="font-size:10px;">s</span>';
      // HW card
      set('mdlStatVram', vramUsed + ' / 24 GB');
      bar('mdlStatVramBar', vramPct);
      set('mdlStatGpuPct', gpuPct + '%');
      bar('mdlStatGpuBar', gpuPct);
    };
    tick();
    const logs = [
      [300,  'info',    '正在初始化模型引擎...'],
      [900,  'info',    '加载 GPU 权重分配计划 (Shard 0-128)...'],
      [1500, 'success', '模型载入完成，已就绪。'],
      [2100, 'info',    '正在建立 P2P 隧道连接至协调节点...'],
      [2800, 'success', '全局状态同步完成，节点运行稳定。'],
      [3400, 'info',    '正在监听入站推理请求...'],
    ];
    logs.forEach(([delay, level, msg]) => setTimeout(() => this._appendLog(level, msg), delay));
    return setInterval(tick, 1800);
  },

  _resetMetrics() {
    const tpsEl = document.getElementById('mdlStatTps');
    if (tpsEl) tpsEl.innerHTML = '-- <span class="mdl-stat-unit">token/s</span>';
    const latEl = document.getElementById('mdlStatLatency');
    if (latEl) latEl.innerHTML = '-- <span style="font-size:10px;">ms</span>';
    const totEl = document.getElementById('mdlStatTotal');
    if (totEl) totEl.innerHTML = '-- <span style="font-size:10px;">s</span>';
    const vEl = document.getElementById('mdlStatVram');
    if (vEl) vEl.textContent = '-- / 24 GB';
    const vBar = document.getElementById('mdlStatVramBar');
    if (vBar) vBar.style.width = '0%';
    const gEl = document.getElementById('mdlStatGpuPct');
    if (gEl) gEl.textContent = '--%';
    const gBar = document.getElementById('mdlStatGpuBar');
    if (gBar) gBar.style.width = '0%';
  },

  // ── Main render entry ──────────────────────────────────────
  render() {
    this._renderStats();
    this._renderInstanceTable();
    this._syncConsolePanel();
  },

  _renderStats() {
    const models = AppState.openModels || [];
    const activeCount = models.filter(m => m.isEnabled && m.status === 'ACTIVE').length;
    const sharedCount = models.filter(m => m.isEnabled && m.isShared).length;
    const totalQuota  = models.reduce((s, m) => s + (m.quotaUsed || 0), 0);

    const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    set('statOpenModelCount', activeCount);
    set('statOpenSharedCount', sharedCount);
    set('statOpenTotalQuota', totalQuota > 0 ? totalQuota.toLocaleString() : '--');
  },

  _renderInstanceTable() {
    const list = document.getElementById('openModelsList');
    if (!list) return;
    const models = AppState.openModels || [];

    list.innerHTML = models.map(item => {
      const usedPct = item.quotaLimit > 0 ? Math.min((item.quotaUsed / item.quotaLimit) * 100, 100) : 0;
      const statusTag = item.isEnabled && item.status === 'ACTIVE'
        ? '<span class="tag tag-success">运行中</span>'
        : '<span class="tag tag-danger">已停用</span>';
      const shareTag = item.isShared
        ? '<span class="tag tag-karma">共享中</span>'
        : '<span class="tag">仅自己</span>';
      return `
        <tr>
          <td>
            <div class="mdl-instance-name">${item.name}</div>
            <div class="mdl-instance-ctx">CTX ${(item.contextWindow||0).toLocaleString()}</div>
          </td>
          <td><code class="mdl-endpoint-code">${item.endpoint}</code></td>
          <td><span class="tag">${item.modelName || '--'}</span></td>
          <td style="color:var(--text-dim);font-size:12px;">${item.runtime}</td>
          <td>
            <div style="font-size:12px;">${(item.quotaUsed||0).toLocaleString()} / ${item.quotaLimit === 0 ? '无限' : (item.quotaLimit||0).toLocaleString()}</div>
            <div class="mdl-quota-bar"><div class="mdl-quota-fill" style="width:${usedPct}%"></div></div>
          </td>
          <td style="font-size:12px;color:var(--text-dim);">${item.avgLatencyMs||'--'}ms / ${item.qpsLimit||'--'} req/s</td>
          <td>${shareTag}</td>
          <td>${statusTag}</td>
          <td>
            <button class="btn-outline btn-sm" onclick="ModelsModule.selectActive(${item.id})">选为活跃</button>
            <button class="btn-outline btn-sm" onclick="ModelsModule.openModal(AppState.openModels.find(m=>m.id===${item.id}))">配置</button>
            <button class="btn-outline btn-sm btn-danger" onclick="ModelsModule.deleteModel(${item.id})">删除</button>
          </td>
        </tr>`;
    }).join('') || '<tr><td colspan="9"><div class="mdl-empty">还没有配置本地推理实例。</div></td></tr>';
  },

  _syncConsolePanel() {
    const models = AppState.openModels || [];
    const first = models.find(m => m.isEnabled && m.status === 'ACTIVE');
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    set('mdlActiveModelName', first ? first.modelName : '暂无运行中的模型');
    set('mdlActiveModelDesc', first
      ? `${first.runtime} · ${first.endpoint} · CTX ${(first.contextWindow||0).toLocaleString()}`
      : '从实例管理中选择一个本地模型实例并点击启动运行。');
  },

  // ── Select active model from instance tab ─────────────────
  selectActive(id) {
    const model = (AppState.openModels || []).find(m => m.id === id);
    if (!model) return;
    const set = (elId, v) => { const el = document.getElementById(elId); if (el) el.textContent = v; };
    set('mdlActiveModelName', model.modelName);
    set('mdlActiveModelDesc', `${model.runtime} · ${model.endpoint} · CTX ${(model.contextWindow||0).toLocaleString()}`);
    document.querySelector('.mdl-tab[data-mdl-tab="console"]')?.click();
  },

  // ── Modal open/edit ────────────────────────────────────────
  openModal(model) {
    AppState.currentEditingOpenModelId = model ? model.id : null;
    const val = (id, v) => { const el = document.getElementById(id); if (el) el.value = v ?? ''; };
    const chk = (id, v) => { const el = document.getElementById(id); if (el) el.checked = !!v; };

    if (model) {
      val('omName',          model.name);
      val('omRuntime',       model.runtime);
      val('omModelName',     model.modelName);
      val('omEndpoint',      model.endpoint);
      val('omApiKey',        model.apiKey);
      val('omContextWindow', model.contextWindow);
      val('omQps',           model.qpsLimit);
      val('omQuotaLimit',    model.quotaLimit);
      chk('omEnabledSwitch', model.isEnabled);
      chk('omSharedSwitch',  model.isShared);
      const titleEl = document.getElementById('openModelModalTitle');
      if (titleEl) titleEl.textContent = '编辑本地模型实例';
    } else {
      this.resetForm();
    }

    const modal = document.getElementById('openModelModal');
    if (modal) modal.classList.add('active');
  },

  // ── Save ──────────────────────────────────────────────────
  saveModel() {
    const get = id => { const el = document.getElementById(id); return el ? el.value.trim() : ''; };
    const chk = id => { const el = document.getElementById(id); return el ? el.checked : false; };

    const payload = {
      id: AppState.currentEditingOpenModelId || Date.now(),
      name:          get('omName')          || '未命名实例',
      runtime:       get('omRuntime')       || 'Ollama',
      modelName:     get('omModelName')     || '',
      endpoint:      get('omEndpoint')      || '',
      apiKey:        get('omApiKey')        || '',
      contextWindow: parseInt(get('omContextWindow')) || 8192,
      qpsLimit:      parseInt(get('omQps')) || 2,
      quotaLimit:    parseInt(get('omQuotaLimit')) || 100000,
      quotaUsed:     0,
      avgLatencyMs:  0,
      status:        'ACTIVE',
      isEnabled:     chk('omEnabledSwitch'),
      isShared:      chk('omSharedSwitch'),
    };

    if (AppState.currentEditingOpenModelId) {
      const existing = (AppState.openModels || []).find(m => m.id === AppState.currentEditingOpenModelId);
      if (existing) payload.quotaUsed = existing.quotaUsed || 0;
      AppState.openModels = AppState.openModels.map(m =>
        m.id === AppState.currentEditingOpenModelId ? payload : m
      );
    } else {
      AppState.openModels = [payload, ...(AppState.openModels || [])];
    }

    this.persist();
    this.render();

    const modal = document.getElementById('openModelModal');
    if (modal) modal.classList.remove('active');
    this.resetForm();
    console.log('[Models] Saved:', payload.name);
  },

  // ── Delete ────────────────────────────────────────────────
  deleteModel(id) {
    AppState.openModels = (AppState.openModels || []).filter(m => m.id !== id);
    this.persist();
    this.render();
  },

  resetForm() {
    AppState.currentEditingOpenModelId = null;
    ['omName','omModelName','omEndpoint','omApiKey'].forEach(id => {
      const el = document.getElementById(id); if (el) el.value = '';
    });
    const ctx = document.getElementById('omContextWindow'); if (ctx) ctx.value = '8192';
    const qps = document.getElementById('omQps');           if (qps) qps.value = '2';
    const ql  = document.getElementById('omQuotaLimit');    if (ql)  ql.value  = '100000';
    const en  = document.getElementById('omEnabledSwitch'); if (en)  en.checked = true;
    const sh  = document.getElementById('omSharedSwitch');  if (sh)  sh.checked = false;
    const titleEl = document.getElementById('openModelModalTitle');
    if (titleEl) titleEl.textContent = '新增开源模型实例';
  },

  persist() {
    localStorage.setItem('tokennet_open_models', JSON.stringify(AppState.openModels || []));
  },
};

window.ModelsModule = ModelsModule;

// ── Global shims expected by inline onclick handlers ────────
window.editOpenModel   = id => ModelsModule.openModal((AppState.openModels||[]).find(m=>m.id===id));
window.deleteOpenModel = id => ModelsModule.deleteModel(id);
window.selectActiveModel = id => ModelsModule.selectActive(id);
