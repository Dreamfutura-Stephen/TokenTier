// ============================================================
// UI 工具模块
// ============================================================

const UIModule = {
  // Tauri 窗口控制
  initTauriControls() {
    if (!AppState.isTauri || !window.__TAURI__.window) return;

    const appWindow = window.__TAURI__.window.appWindow;

    const btnClose = document.getElementById('btnClose');
    const btnMinimize = document.getElementById('btnMinimize');
    const btnMaximize = document.getElementById('btnMaximize');

    if (btnClose) {
      btnClose.addEventListener('click', () => appWindow.close());
    }
    if (btnMinimize) {
      btnMinimize.addEventListener('click', () => appWindow.minimize());
    }
    if (btnMaximize) {
      btnMaximize.addEventListener('click', () => appWindow.toggleMaximize());
    }

    console.log('[UI] Tauri window controls initialized');
  },

  // 初始化通知
  initNotifications() {
    const btnNotifications = document.getElementById('btnNotifications');
    if (btnNotifications) {
      btnNotifications.addEventListener('click', () => {
        console.log('[UI] Notifications clicked');
        // 显示通知面板
      });
    }
  },

  // 初始化设置快捷方式
  initSettings() {
    const btnSettings = document.getElementById('btnSettingsShortcut');
    if (btnSettings) {
      btnSettings.addEventListener('click', () => {
        console.log('[UI] Settings clicked');
        // 显示设置面板
      });
    }
  },

  // 全局事件委托
  initEventDelegation() {
    // 处理动态生成的元素点击
    document.addEventListener('click', (e) => {
      // 渠道卡片点击
      if (e.target.closest('.channel-card')) {
        const card = e.target.closest('.channel-card');
        const id = card.dataset.id;
        console.log('[UI] Channel card clicked:', id);
      }

      // 令牌卡片点击
      if (e.target.closest('.token-card')) {
        const card = e.target.closest('.token-card');
        const id = card.dataset.id;
        console.log('[UI] Token card clicked:', id);
      }

      // 模型卡片点击
      if (e.target.closest('.model-card')) {
        const card = e.target.closest('.model-card');
        const id = card.dataset.id;
        console.log('[UI] Model card clicked:', id);
        if (window.ModelsModule) {
          const model = AppState.openModels.find(m => m.id == id);
          window.ModelsModule.openModal(model);
        }
      }
    });
  },

  // 显示 Toast 通知
  showToast(message, type = 'info') {
    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;
    toast.textContent = message;
    document.body.appendChild(toast);

    setTimeout(() => toast.classList.add('show'), 10);
    setTimeout(() => {
      toast.classList.remove('show');
      setTimeout(() => toast.remove(), 300);
    }, 3000);
  },

  // 账号登录下拉框
  initAcctLogin() {
    const btn = document.getElementById('btnAcctLogin');
    const dropdown = document.getElementById('acctLoginDropdown');
    if (!btn || !dropdown) return;

    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      dropdown.classList.toggle('open');
    });

    document.addEventListener('click', (e) => {
      if (!e.target.closest('#acctLoginWrap')) {
        dropdown.classList.remove('open');
      }
    });
  },

  // 初始化所有 UI
  init() {
    console.log('[UI] Initializing UI module...');
    this.initTauriControls();
    this.initNotifications();
    this.initSettings();
    this.initEventDelegation();
    this.initAcctLogin();
    console.log('[UI] UI module initialized!');
  }
};

window.UIModule = UIModule;

// ============================================================
// 账号登录配置模块（多账号）
// ============================================================
const AccountModule = {
  currentProvider: 'openai',
  // view: 'list' | 'add' | 'edit'
  view: 'list',
  editingId: null,    // account id when editing
  addTab: 'account',  // always account login mode

  providers: [
    {
      key: 'openai', name: 'OpenAI', badge: 'GPT 系列',
      icon: 'cloud_sync', color: '#10a37f', bg: 'rgba(16,163,127,0.15)',
      desc: '高性能大型语言模型，支持 GPT-4o 等最新架构。可选择直接使用官方 API 或通过账号登录模式进行流量分发。',
      loginUrl: 'https://chat.openai.com',
      models: ['gpt-4o', 'gpt-4-turbo', 'gpt-3.5-turbo'],
    },
    {
      key: 'anthropic', name: 'Anthropic', badge: 'Claude 系列',
      icon: 'smart_toy', color: '#cd853f', bg: 'rgba(205,133,63,0.15)',
      desc: '专注于安全性的 Claude 系列模型，提供长上下文支持。支持 Session Token 或账号登录两种接入方式。',
      loginUrl: 'https://claude.ai',
      models: ['claude-3-5-sonnet', 'claude-3-opus', 'claude-3-haiku'],
    },
    {
      key: 'gemini', name: 'Gemini', badge: 'Google',
      icon: 'experiment', color: '#4285f4', bg: 'rgba(66,133,244,0.15)',
      desc: 'Google 多模态模型，支持超长上下文与代码深度理解。通过 Google 账号授权进行流量分发。',
      loginUrl: 'https://gemini.google.com',
      models: ['gemini-2.0-flash', 'gemini-1.5-pro', 'gemini-1.5-flash'],
    },
    {
      key: 'grokbuild', name: 'Grok Build', badge: 'CodingPlan',
      svg: `<svg viewBox="0 0 40 40" fill="none" xmlns="http://www.w3.org/2000/svg" style="width:18px;height:18px"><rect x="4" y="4" width="32" height="32" rx="4" fill="#111"/></svg>`,
      color: '#ffffff', bg: 'rgba(255,255,255,0.08)',
      desc: 'Grok Build 订阅账号（CodingPlan），通过 IDE 账号登录模式进行流量代理，适用于编码智能体场景。',
      loginUrl: 'https://grok.com',
      models: ['claude-3-5-sonnet', 'gpt-4o', 'claude-3-7-sonnet'],
    },
    {
      key: 'windsurf', name: 'Windsurf', badge: 'CodingPlan',
      svg: `<svg viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg" style="width:18px;height:18px"><path d="M8 36C16 36 32 28 40 12" stroke="#7C5CFC" stroke-width="4" stroke-linecap="round"/><path d="M8 28C14 28 28 22 34 10" stroke="#7C5CFC" stroke-width="4" stroke-linecap="round"/><path d="M8 20C12 20 22 16 26 8" stroke="#7C5CFC" stroke-width="4" stroke-linecap="round"/><circle cx="8" cy="40" r="4" fill="#7C5CFC"/></svg>`,
      color: '#7C5CFC', bg: 'rgba(124,92,252,0.15)',
      desc: 'Windsurf (Codeium) 订阅账号（CodingPlan），通过账号登录模式进行流量代理，适用于编码智能体场景。',
      loginUrl: 'https://windsurf.com',
      models: ['claude-3-5-sonnet', 'gpt-4o', 'claude-3-7-sonnet'],
    },
  ],

  openModal() { this.openPage(); },

  openPage() {
    this.view = 'list';
    this.editingId = null;
    const overlay = document.getElementById('acctConfigOverlay');
    if (overlay) {
      overlay.style.display = 'flex';
      this._renderPage();
    }
  },

  _renderPage() {
    const sidebar = document.getElementById('acctPageProviderList');
    const main = document.getElementById('acctPageMain');
    if (!sidebar || !main) return;

    const p = this.providers.find(x => x.key === this.currentProvider);
    const accounts = this._getAccounts(p.key);
    const active = pv => pv.key === this.currentProvider;

    sidebar.innerHTML = this.providers.map(pv => {
      const list = this._getAccounts(pv.key);
      const hasAny = list.length > 0;
      return `<button class="acct-sidebar-card${active(pv) ? ' acct-sidebar-active' : ''}"
          onclick="AccountModule.selectProvider('${pv.key}')">
          <div class="acct-sidebar-icon" style="background:${pv.bg}">
            ${pv.svg ? pv.svg : `<span class="material-symbols-outlined" style="color:${pv.color}">${pv.icon}</span>`}
          </div>
          <div class="acct-sidebar-info">
            <div class="acct-sidebar-name">${pv.name}</div>
            <div class="acct-sidebar-sub">${list.length} 个账号</div>
          </div>
          <div class="acct-sidebar-dot${hasAny ? ' acct-dot-on' : ''}"></div>
        </button>`;
    }).join('');

    let panelContent;
    if (this.view === 'list') {
      panelContent = this._renderList(p, accounts);
    } else {
      const editing = this.editingId ? accounts.find(a => a.id === this.editingId) : null;
      panelContent = this._renderForm(p, editing);
    }
    main.innerHTML = panelContent;
  },


  _getAccounts(providerKey) {
    if (!AppState.acctAccounts) AppState.acctAccounts = { openai: [], anthropic: [], gemini: [], grokbuild: [], windsurf: [] };
    if (!AppState.acctAccounts[providerKey]) AppState.acctAccounts[providerKey] = [];
    return AppState.acctAccounts[providerKey];
  },

  _render() { this._renderPage(); },


  agentCatalog: [
    { key: 'claudecode', name: 'ClaudeCode', icon: 'terminal',              desc: 'Anthropic 编码智能体' },
    { key: 'codex',      name: 'Codex',      icon: 'code',                  desc: 'OpenAI 编码工作流' },
    { key: 'opencode',   name: 'OpenCode',   icon: 'account_tree',          desc: '开放式代码代理' },
    { key: 'openclaw',   name: 'OpenClaw',   icon: 'precision_manufacturing',desc: '社区型多模型代理' },
    { key: 'hermes',     name: 'Hermes',     icon: 'psychology',            desc: 'Nous Research 自主智能体' },
    { key: 'grokbuild',  name: 'Grok Build', icon: 'auto_awesome',          desc: 'Grok Build 桌面 / CLI' },
    { key: 'windsurf',   name: 'Windsurf',   icon: 'cyclone',               desc: 'Visual Programming IDE' },
    { key: 'custom',     name: '自定义',     icon: 'settings_applications', desc: '任意自定义接入' },
  ],

  agentSvg: {
    claudecode: `<img src="assets/icons/claudecode.png" style="width:18px;height:18px;object-fit:contain" alt="ClaudeCode">`,
    codex:      `<svg viewBox="0 0 41 41" fill="none" xmlns="http://www.w3.org/2000/svg" style="width:16px;height:16px"><path d="M37.532 16.87a9.963 9.963 0 00-.856-8.184 10.078 10.078 0 00-10.855-4.835 9.974 9.974 0 00-7.508-3.346 10.079 10.079 0 00-9.614 6.977 9.967 9.967 0 00-6.664 4.834 10.08 10.08 0 001.24 11.817 9.965 9.965 0 00.856 8.185 10.079 10.079 0 0010.855 4.835 9.965 9.965 0 007.508 3.345 10.078 10.078 0 009.617-6.981 9.967 9.967 0 006.663-4.834 10.079 10.079 0 00-1.243-11.813zm-17.219 24.19a7.462 7.462 0 01-4.801-1.735c.061-.033.168-.091.237-.134l7.964-4.6a1.294 1.294 0 00.655-1.134V19.054l3.366 1.944a.12.12 0 01.066.092v9.299a7.505 7.505 0 01-7.487 7.671zM6.392 31.006a7.471 7.471 0 01-.894-5.023c.06.036.162.099.237.141l7.964 4.6a1.297 1.297 0 001.308 0l9.724-5.614v3.888a.12.12 0 01-.048.103L16.523 34.1a7.505 7.505 0 01-10.131-3.094zm-1.906-17.58a7.47 7.47 0 013.896-3.286c0 .068-.004.19-.004.274v9.201a1.294 1.294 0 00.654 1.132l9.723 5.614-3.366 1.944a.12.12 0 01-.114.012L7.044 23.86a7.504 7.504 0 01-2.557-10.434zm27.688 6.44l-9.724-5.615 3.367-1.943a.121.121 0 01.114-.012l8.048 4.648a7.498 7.498 0 01-1.158 13.528v-9.476a1.293 1.293 0 00-.647-1.13zm3.35-5.043a11.14 11.14 0 00-.236-.141l-7.965-4.6a1.298 1.298 0 00-1.308 0l-9.723 5.614v-3.888a.12.12 0 01.048-.103l8.161-4.713a7.505 7.505 0 0110.987 7.771l.036.06zm-21.063 6.929l-3.367-1.944a.12.12 0 01-.065-.092v-9.299a7.505 7.505 0 0112.293-5.756 6.94 6.94 0 00-.236.134l-7.965 4.6a1.294 1.294 0 00-.654 1.132l-.006 11.225zm1.829-3.943l4.33-2.501 4.332 2.5v4.999l-4.331 2.5-4.331-2.5V18.81z" fill="#ffffff"/></svg>`,
    opencode:   `<div style="background:#CFCECD;border-radius:4px;padding:2px;display:flex;align-items:center;justify-content:center"><svg viewBox="0 0 240 300" fill="none" xmlns="http://www.w3.org/2000/svg" style="width:12px;height:16px"><path d="M180 240H60V120H180V240Z" fill="#CFCECD"/><path d="M180 60H60V240H180V60ZM240 300H0V0H240V300Z" fill="#211E1E"/></svg></div>`,
    openclaw:   `<img src="assets/icons/openclaw.png" style="width:20px;height:20px;object-fit:contain" alt="OpenClaw">`,
    hermes:     `<img src="assets/icons/hermes.png" style="width:20px;height:20px;object-fit:contain;border-radius:4px" alt="Hermes">`,
    grokbuild:  `<img src="assets/icons/cursor.png" style="width:20px;height:20px;object-fit:contain" alt="Grok Build">`,
    windsurf:   `<img src="assets/icons/windsurf.png" style="width:20px;height:20px;object-fit:contain" alt="Windsurf">`,
  },

  strategyOptions: [
    { key: 'coding-plan-priority', label: '优先 CodingPlan', icon: 'star' },
    { key: 'coding-plan-rotation', label: 'CodingPlan 轮换', icon: 'sync' },
    { key: 'load-balance',         label: '均衡负载',         icon: 'balance' },
    { key: 'cost-first',           label: '成本优先',         icon: 'savings' },
    { key: 'speed-first',          label: '速度优先',         icon: 'bolt' },
  ],

  planTypes: [
    {
      key: 'codingplan',
      name: 'CodingPlan 套餐',
      icon: 'workspace_premium',
      desc: '订阅制套餐，自动检测额度余额与套餐刷新时间，余额不足时提前预警',
      note: '将自动监控额度余额、套餐到期与刷新时间，并在关键节点推送提醒',
    },
    {
      key: 'trial',
      name: '试用套餐',
      icon: 'experiment',
      desc: '免费试用配额，适合测试接入与功能验证，额度有限',
      note: null,
    },
  ],

  _getProviderConfig(providerKey) {
    if (!AppState.acctProviderConfig) AppState.acctProviderConfig = {};
    if (!AppState.acctProviderConfig[providerKey]) {
      AppState.acctProviderConfig[providerKey] = {
        agentTypes: this.agentCatalog.map(a => a.key),
        planType: 'codingplan',
        qps: 120,
        antiBan: true,
        stealth: true,
        strategy: 'load-balance',
      };
    }
    return AppState.acctProviderConfig[providerKey];
  },

  _renderList(p, accounts) {
    const emptyState = `
      <div class="acct-empty-state">
        <span class="material-symbols-outlined acct-empty-icon">person_add</span>
        <div class="acct-empty-title">暂无账号配置</div>
        <div class="acct-empty-sub">添加 ${p.name} 账号以启用模型调用</div>
      </div>`;

    const cards = accounts.map(a => {
      const modeLabel = '账号登录';
      const modeClass = 'acct-chip-session';
      const hasCredential = !!a.session;
      return `
        <div class="acct-account-card">
          <div class="acct-account-card-left">
            <div class="acct-account-avatar" style="background:${p.bg}">
              <span class="material-symbols-outlined" style="color:${p.color}">person</span>
            </div>
            <div class="acct-account-info">
              <div class="acct-account-label">${a.label || '未命名账号'}</div>
              <div class="acct-account-meta">
                <span class="acct-mode-chip ${modeClass}">${modeLabel}</span>
                <span class="acct-cred-status ${hasCredential ? 'acct-cred-ok' : 'acct-cred-missing'}">
                  <span class="material-symbols-outlined">${hasCredential ? 'check_circle' : 'error'}</span>
                  ${hasCredential ? '凭证有效' : '未配置凭证'}
                </span>
              </div>
            </div>
          </div>
          <div class="acct-account-card-actions">
            <button class="acct-action-btn" title="编辑" onclick="AccountModule.editAccount('${p.key}','${a.id}')">
              <span class="material-symbols-outlined">edit</span>
            </button>
            <button class="acct-action-btn acct-action-danger" title="删除" onclick="AccountModule.deleteAccount('${p.key}','${a.id}')">
              <span class="material-symbols-outlined">delete</span>
            </button>
          </div>
        </div>`;
    }).join('');

    return `
      <div class="acct-panel-list-header">
        <div>
          <div class="acct-panel-title-row">
            <span class="acct-panel-name">${p.name}</span>
            <span class="acct-status-badge ${accounts.length ? 'acct-badge-on' : 'acct-badge-off'}">
              ${accounts.length} 个账号
            </span>
          </div>
          <p class="acct-panel-desc">${p.desc}</p>
        </div>
        <button class="acct-add-btn" onclick="AccountModule.showAddForm()">
          <span class="material-symbols-outlined">add</span>
          添加账号
        </button>
      </div>

      <div class="acct-account-list">
        ${accounts.length ? cards : emptyState}
      </div>`;
  },

  _renderForm(p, editing) {
    const isEdit = !!editing;
    const isAccount = this.addTab === 'account';
    const label = editing?.label || '';
    const apiKey = editing?.apiKey || '';
    const session = editing?.session || '';

    const cfg = this._getProviderConfig(p.key);
    const agentCards = this.agentCatalog.map(a => {
      const checked = cfg.agentTypes.includes(a.key);
      return `
        <div class="acct-agent-card${checked ? ' acct-agent-checked' : ''}" onclick="AccountModule.toggleAgent('${p.key}','${a.key}',this)">
          <div class="acct-agent-icon">${this.agentSvg[a.key] || `<span class="material-symbols-outlined">${a.icon}</span>`}</div>
          <div class="acct-agent-info">
            <div class="acct-agent-name">${a.name}</div>
            <div class="acct-agent-desc">${a.desc}</div>
          </div>
          <span class="acct-agent-check material-symbols-outlined">${checked ? 'check_circle' : 'radio_button_unchecked'}</span>
        </div>`;
    }).join('');
    const stratChips = this.strategyOptions.map(s => `
      <button class="strat-chip${cfg.strategy === s.key ? ' strat-chip-active' : ''}"
        onclick="AccountModule.setStrategy('${p.key}','${s.key}',this)">
        <span class="material-symbols-outlined">${s.icon}</span>
        <span>${s.label}</span>
      </button>`).join('');

    return `
      <div class="acct-form-header">
        <button class="acct-back-btn" onclick="AccountModule.backToList()">
          <span class="material-symbols-outlined">arrow_back</span>
        </button>
        <span class="acct-form-title">${isEdit ? '编辑账号' : '添加 ' + p.name + ' 账号'}</span>
      </div>

      <div class="acct-field-row">
        <label class="acct-field-label">账号备注名称</label>
        <input id="acctFormLabel" class="acct-input" type="text"
          placeholder="例如：主账号、工作账号…"
          value="${label}">
      </div>

      <div class="acct-browser-card">
          <div class="acct-browser-icon-wrap">
            <div class="acct-browser-icon">
              <span class="material-symbols-outlined">fingerprint</span>
            </div>
            ${session ? '<span class="acct-check-badge"><span class="material-symbols-outlined">check_circle</span></span>' : ''}
          </div>
          <h3 class="acct-browser-title">指纹浏览器账号登录</h3>
          <p class="acct-browser-desc">
            应用内置隔离指纹浏览器，点击下方按钮将在软件内打开 ${p.name} 官方登录页，
            完成登录后系统自动提取独立 Session 凭证，各账号信息互不干扰。
          </p>
          ${session
            ? `<div class="acct-logged-in-row">
                <span class="material-symbols-outlined" style="color:var(--primary)">verified</span>
                <span style="color:var(--primary);font-size:0.82rem;font-weight:700;font-family:var(--font-headline)">已登录 · Session 有效</span>
                <button class="acct-relogin-btn" onclick="AccountModule.launchBrowserForm('${p.key}')">重新登录</button>
               </div>`
            : `<button class="acct-launch-btn" onclick="AccountModule.launchBrowserForm('${p.key}')">
                <span class="material-symbols-outlined">open_in_new</span>
                在应用内启动登录
               </button>`}
          <div class="acct-note-row">
            <span class="material-symbols-outlined">info</span>
            <span>此模式仅支持 OPENAI、ANTHROPIC、GEMINI 渠道</span>
          </div>
        </div>
        ${session ? `
          <div class="acct-field-row" style="margin-top:16px">
            <label class="acct-field-label">Session Token（自动填充 / 可手动覆盖）</label>
            <div class="acct-input-row">
              <input id="acctFormSession" class="acct-input" type="password"
                placeholder="Session Token / Cookie" value="${session}">
              <button class="acct-eye-btn"
                onclick="var i=document.getElementById('acctFormSession');i.type=i.type==='password'?'text':'password'">
                <span class="material-symbols-outlined">visibility</span>
              </button>
            </div>
          </div>` : `<input id="acctFormSession" type="hidden" value="">`}

      <div class="acct-section-divider" style="margin-top:20px">
        <span class="material-symbols-outlined">inventory_2</span>
        套餐类型
      </div>
      <div class="acct-plan-grid">
        ${this.planTypes.map(pt => {
          const active = cfg.planType === pt.key;
          return `
            <div class="acct-plan-card${active ? ' acct-plan-active' : ''}" onclick="AccountModule.setPlan('${p.key}','${pt.key}',this)">
              <div class="acct-plan-card-top">
                <div class="acct-plan-icon"><span class="material-symbols-outlined">${pt.icon}</span></div>
                <div class="acct-plan-radio">
                  <span class="material-symbols-outlined">${active ? 'radio_button_checked' : 'radio_button_unchecked'}</span>
                </div>
              </div>
              <div class="acct-plan-name">${pt.name}</div>
              <div class="acct-plan-desc">${pt.desc}</div>
              ${pt.note ? `<div class="acct-plan-note"><span class="material-symbols-outlined">info</span>${pt.note}</div>` : ''}
            </div>`;
        }).join('')}
      </div>

      <div class="acct-section-divider" style="margin-top:20px">
        <span class="material-symbols-outlined">smart_toy</span>
        适用智能体配置
        <button class="acct-select-all-btn" onclick="AccountModule.toggleAllAgents('${p.key}')">全选 / 取消</button>
      </div>
      <div class="acct-agent-grid">${agentCards}</div>

      <div class="acct-section-divider" style="margin-top:20px">
        <span class="material-symbols-outlined">security</span>
        执行策略
      </div>
      <div class="acct-strategy-body">
        <div class="acct-qps-row">
          <span class="acct-qps-label">QPS 限制（每秒请求数）</span>
          <span class="acct-qps-badge" id="acctQpsBadge_${p.key}">${cfg.qps} QPS</span>
        </div>
        <div class="acct-qps-slider-wrap">
          <span class="acct-qps-min">MIN: 1</span>
          <input type="range" min="1" max="500" value="${cfg.qps}" class="acct-qps-slider"
            oninput="document.getElementById('acctQpsBadge_${p.key}').textContent=this.value+' QPS';AccountModule.setQps('${p.key}',+this.value)">
          <span class="acct-qps-max">MAX: 500</span>
        </div>
        <div class="acct-toggle-cards">
          <div class="acct-toggle-card">
            <div>
              <div class="acct-toggle-name">反封禁频率抖动</div>
              <div class="acct-toggle-desc">模拟人类访问模式，降低封号风险</div>
            </div>
            <label class="toggle">
              <input type="checkbox" ${cfg.antiBan ? 'checked' : ''}
                onchange="AccountModule.setToggle('${p.key}','antiBan',this.checked)">
              <span class="toggle-slider"></span>
            </label>
          </div>
          <div class="acct-toggle-card">
            <div>
              <div class="acct-toggle-name">隐身模式</div>
              <div class="acct-toggle-desc">自动剥离所有元数据识别特征</div>
            </div>
            <label class="toggle">
              <input type="checkbox" ${cfg.stealth ? 'checked' : ''}
                onchange="AccountModule.setToggle('${p.key}','stealth',this.checked)">
              <span class="toggle-slider"></span>
            </label>
          </div>
        </div>
        <div class="acct-strat-chips">${stratChips}</div>
      </div>

      <div class="acct-foot-row" style="margin-top:24px">
        <button class="strat-btn-cancel" onclick="AccountModule.backToList()">取消</button>
        <button class="strat-btn-save" onclick="AccountModule.saveForm('${p.key}','${editing?.id || ''}')">
          ${isEdit ? '保存更改' : '添加账号'}
        </button>
      </div>
    `;
  },

  selectProvider(key) {
    this.currentProvider = key;
    this.view = 'list';
    this.editingId = null;
    this._rerender();
  },

  showAddForm() {
    this.view = 'add';
    this.editingId = null;
    this.addTab = 'account';
    this._rerender();
  },

  editAccount(providerKey, accountId) {
    this.currentProvider = providerKey;
    this.addTab = 'account';
    this.editingId = accountId;
    this.view = 'edit';
    this._rerender();
  },

  backToList() {
    this.view = 'list';
    this.editingId = null;
    this._rerender();
  },

  setAddTab(tab) {
    this.addTab = tab;
    this._rerender();
  },

  saveForm(providerKey, existingId) {
    const labelEl   = document.getElementById('acctFormLabel');
    const apiKeyEl  = document.getElementById('acctFormApiKey');
    const sessionEl = document.getElementById('acctFormSession');

    const label   = labelEl?.value.trim() || '未命名账号';
    const apiKey  = '';
    const session = sessionEl?.value.trim() || '';
    const mode    = 'account';

    const accounts = this._getAccounts(providerKey);

    if (existingId) {
      const idx = accounts.findIndex(a => a.id === existingId);
      if (idx !== -1) {
        accounts[idx] = { ...accounts[idx], label, mode, apiKey, session, updatedAt: new Date().toISOString() };
      }
    } else {
      accounts.push({
        id: 'acct_' + Date.now(),
        label, mode, apiKey, session,
        status: 'active',
        addedAt: new Date().toISOString(),
      });
    }

    this._persist();
    this.view = 'list';
    this.editingId = null;
    this._rerender();
    UIModule.showToast(existingId ? '账号已更新' : '账号已添加', 'info');
  },

  setPlan(providerKey, planKey, card) {
    const cfg = this._getProviderConfig(providerKey);
    cfg.planType = planKey;
    this._persistConfig();
    const grid = card.closest('.acct-plan-grid');
    if (grid) {
      grid.querySelectorAll('.acct-plan-card').forEach(c => {
        c.classList.remove('acct-plan-active');
        const radio = c.querySelector('.acct-plan-radio .material-symbols-outlined');
        if (radio) radio.textContent = 'radio_button_unchecked';
      });
    }
    card.classList.add('acct-plan-active');
    const radio = card.querySelector('.acct-plan-radio .material-symbols-outlined');
    if (radio) radio.textContent = 'radio_button_checked';
  },

  toggleAgent(providerKey, agentKey, card) {
    const cfg = this._getProviderConfig(providerKey);
    const idx = cfg.agentTypes.indexOf(agentKey);
    if (idx === -1) {
      cfg.agentTypes.push(agentKey);
      card.classList.add('acct-agent-checked');
      card.querySelector('.acct-agent-check').textContent = 'check_circle';
    } else {
      cfg.agentTypes.splice(idx, 1);
      card.classList.remove('acct-agent-checked');
      card.querySelector('.acct-agent-check').textContent = 'radio_button_unchecked';
    }
    this._persistConfig();
  },

  toggleAllAgents(providerKey) {
    const cfg = this._getProviderConfig(providerKey);
    const all = this.agentCatalog.map(a => a.key);
    cfg.agentTypes = cfg.agentTypes.length === all.length ? [] : [...all];
    this._persistConfig();
    this._rerender();
  },

  setStrategy(providerKey, stratKey, btn) {
    const cfg = this._getProviderConfig(providerKey);
    cfg.strategy = stratKey;
    this._persistConfig();
    const panel = btn.closest('.acct-strat-chips');
    if (panel) panel.querySelectorAll('.strat-chip').forEach(c => c.classList.remove('strat-chip-active'));
    btn.classList.add('strat-chip-active');
  },

  setQps(providerKey, val) {
    const cfg = this._getProviderConfig(providerKey);
    cfg.qps = val;
    this._persistConfig();
  },

  setToggle(providerKey, field, val) {
    const cfg = this._getProviderConfig(providerKey);
    cfg[field] = val;
    this._persistConfig();
  },

  _persistConfig() {
    localStorage.setItem('tokennet_acct_prov_config', JSON.stringify(AppState.acctProviderConfig || {}));
  },

  deleteAccount(providerKey, accountId) {
    const accounts = this._getAccounts(providerKey);
    const idx = accounts.findIndex(a => a.id === accountId);
    if (idx !== -1) accounts.splice(idx, 1);
    this._persist();
    this._rerender();
    UIModule.showToast('账号已删除', 'info');
  },

  launchBrowserForm(providerKey) {
    const p = this.providers.find(x => x.key === providerKey);
    if (!p) return;
    if (AppState.isTauri && AppState.invoke) {
      UIModule.showToast(`正在打开 ${p.name} 指纹浏览器登录窗口…`, 'info');
      AppState.invoke('open_browser_login', { provider: providerKey, url: p.loginUrl })
        .then(result => {
          if (result && result.sessionToken) {
            const sessionEl = document.getElementById('acctFormSession');
            if (sessionEl) sessionEl.value = result.sessionToken;
            UIModule.showToast(`${p.name} 账号登录成功，请点击保存`, 'info');
            this._rerender();
          }
        })
        .catch(() => UIModule.showToast('登录窗口启动失败，请重试', 'info'));
    } else {
      window.open(p.loginUrl, '_blank');
      UIModule.showToast(`已打开 ${p.name} 登录页，完成登录后请手动粘贴 Session Token`, 'info');
    }
  },

  _rerender() { this._renderPage(); },


  _persist() {
    localStorage.setItem('tokennet_acct_accounts', JSON.stringify(AppState.acctAccounts || {}));
  },

  closeModal() {
    const overlay = document.getElementById('acctConfigOverlay');
    if (overlay) overlay.style.display = 'none';
  },


  loadTokens() {
    const saved = localStorage.getItem('tokennet_acct_accounts');
    if (saved) AppState.acctAccounts = JSON.parse(saved);
    const savedCfg = localStorage.getItem('tokennet_acct_prov_config');
    if (savedCfg) AppState.acctProviderConfig = JSON.parse(savedCfg);
  }
};

window.AccountModule = AccountModule;
