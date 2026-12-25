// ============================================================
// 账号登录配置模块
// ============================================================

const AccountModule = {

  // ── Provider definitions with brand SVG logos ──────────────
  PROVIDERS: [
    {
      id: 'openai',
      name: 'OpenAI',
      desc: '支持 GPT-4o 等最新架构，可选直接使用官方 API 或通过账号登录模式进行流量分发。',
      logo: `<svg viewBox="0 0 41 41" fill="none" xmlns="http://www.w3.org/2000/svg" style="width:22px;height:22px"><path d="M37.532 16.87a9.963 9.963 0 00-.856-8.184 10.078 10.078 0 00-10.855-4.835 9.974 9.974 0 00-7.508-3.346 10.079 10.079 0 00-9.614 6.977 9.967 9.967 0 00-6.664 4.834 10.08 10.08 0 001.24 11.817 9.965 9.965 0 00.856 8.185 10.079 10.079 0 0010.855 4.835 9.965 9.965 0 007.508 3.345 10.078 10.078 0 009.617-6.981 9.967 9.967 0 006.663-4.834 10.079 10.079 0 00-1.243-11.813zm-17.219 24.19a7.462 7.462 0 01-4.801-1.735c.061-.033.168-.091.237-.134l7.964-4.6a1.294 1.294 0 00.655-1.134V19.054l3.366 1.944a.12.12 0 01.066.092v9.299a7.505 7.505 0 01-7.487 7.671zM6.392 31.006a7.471 7.471 0 01-.894-5.023c.06.036.162.099.237.141l7.964 4.6a1.297 1.297 0 001.308 0l9.724-5.614v3.888a.12.12 0 01-.048.103L16.523 34.1a7.505 7.505 0 01-10.131-3.094zm-1.906-17.58a7.47 7.47 0 013.896-3.286c0 .068-.004.19-.004.274v9.201a1.294 1.294 0 00.654 1.132l9.723 5.614-3.366 1.944a.12.12 0 01-.114.012L7.044 23.86a7.504 7.504 0 01-2.557-10.434zm27.688 6.44l-9.724-5.615 3.367-1.943a.121.121 0 01.114-.012l8.048 4.648a7.498 7.498 0 01-1.158 13.528v-9.476a1.293 1.293 0 00-.647-1.13zm3.35-5.043a11.14 11.14 0 00-.236-.141l-7.965-4.6a1.298 1.298 0 00-1.308 0l-9.723 5.614v-3.888a.12.12 0 01.048-.103l8.161-4.713a7.505 7.505 0 0110.987 7.771l.036.06zm-21.063 6.929l-3.367-1.944a.12.12 0 01-.065-.092v-9.299a7.505 7.505 0 0112.293-5.756 6.94 6.94 0 00-.236.134l-7.965 4.6a1.294 1.294 0 00-.654 1.132l-.006 11.225zm1.829-3.943l4.33-2.501 4.332 2.5v4.999l-4.331 2.5-4.331-2.5V18.81z" fill="currentColor"/></svg>`,
      logoBg: 'rgba(255,255,255,0.08)',
      logoColor: '#ffffff',
    },
    {
      id: 'anthropic',
      name: 'Anthropic',
      desc: 'Claude 系列模型，适合复杂推理和长上下文任务，支持账号 Session 分发模式。',
      logo: `<svg viewBox="0 0 100 100" fill="none" xmlns="http://www.w3.org/2000/svg" style="width:22px;height:22px"><g transform="translate(50,50)"><rect x="-6" y="-40" width="12" height="28" rx="6" fill="#D97757" transform="rotate(0)"/><rect x="-6" y="-40" width="12" height="28" rx="6" fill="#D97757" transform="rotate(30)"/><rect x="-6" y="-40" width="12" height="28" rx="6" fill="#D97757" transform="rotate(60)"/><rect x="-6" y="-40" width="12" height="28" rx="6" fill="#D97757" transform="rotate(90)"/><rect x="-6" y="-40" width="12" height="28" rx="6" fill="#D97757" transform="rotate(120)"/><rect x="-6" y="-40" width="12" height="28" rx="6" fill="#D97757" transform="rotate(150)"/><rect x="-6" y="-40" width="12" height="28" rx="6" fill="#D97757" transform="rotate(180)"/><rect x="-6" y="-40" width="12" height="28" rx="6" fill="#D97757" transform="rotate(210)"/><rect x="-6" y="-40" width="12" height="28" rx="6" fill="#D97757" transform="rotate(240)"/><rect x="-6" y="-40" width="12" height="28" rx="6" fill="#D97757" transform="rotate(270)"/><rect x="-6" y="-40" width="12" height="28" rx="6" fill="#D97757" transform="rotate(300)"/><rect x="-6" y="-40" width="12" height="28" rx="6" fill="#D97757" transform="rotate(330)"/></g></svg>`,
      logoBg: 'rgba(217,119,87,0.12)',
      logoColor: '#D97757',
    },
    {
      id: 'gemini',
      name: 'Gemini',
      desc: 'Google Gemini 系列，支持超长上下文与多模态输入，通过 Gemini API Key 接入。',
      logo: `<svg viewBox="0 0 28 28" fill="none" xmlns="http://www.w3.org/2000/svg" style="width:22px;height:22px"><defs><linearGradient id="ag" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#4285F4"/><stop offset="50%" stop-color="#9B72CB"/><stop offset="100%" stop-color="#D96570"/></linearGradient></defs><path d="M14 2C14 2 15.2 8.4 18.2 11.4C21.2 14.4 27 14 27 14C27 14 21.2 13.6 18.2 16.6C15.2 19.6 14 26 14 26C14 26 12.8 19.6 9.8 16.6C6.8 13.6 1 14 1 14C1 14 6.8 14.4 9.8 11.4C12.8 8.4 14 2 14 2Z" fill="url(#ag)"/></svg>`,
      logoBg: 'rgba(66,133,244,0.1)',
      logoColor: '#4285F4',
    },
    {
      id: 'grokbuild',
      name: 'Grok Build',
      desc: 'Grok Build 账号，通过 Session Token 注入方式接入，用于 Grok Build 流量代理与分发。',
      logo: `<img src="assets/icons/cursor.png" style="width:22px;height:22px;object-fit:contain" alt="Grok Build">`,
      logoBg: 'rgba(255,255,255,0.06)',
      logoColor: '#ffffff',
    },
    {
      id: 'windsurf',
      name: 'Windsurf',
      desc: 'Windsurf IDE 账号，通过 Session Token 注入方式接入，用于 Windsurf 流量代理与分发。',
      logo: `<img src="assets/icons/windsurf.png" style="width:22px;height:22px;object-fit:contain" alt="Windsurf">`,
      logoBg: 'rgba(124,92,252,0.12)',
      logoColor: '#7C5CFC',
    },
  ],

  _selectedId: null,

  init() {
    const closeBtn = document.querySelector('#acctConfigOverlay .ch-back-btn');
    if (closeBtn) closeBtn.onclick = () => this.closeModal();
  },

  openPage() {
    const overlay = document.getElementById('acctConfigOverlay');
    if (!overlay) return;
    overlay.style.display = 'flex';
    this._selectedId = this.PROVIDERS[0].id;
    this._renderSidebar();
    this._renderMain(this._selectedId);
  },

  closeModal() {
    const overlay = document.getElementById('acctConfigOverlay');
    if (overlay) overlay.style.display = 'none';
  },

  _renderSidebar() {
    const list = document.getElementById('acctPageProviderList');
    if (!list) return;
    list.innerHTML = this.PROVIDERS.map(p => {
      const accounts = this._getAccounts(p.id);
      const isActive = p.id === this._selectedId;
      return `
        <button class="acct-sidebar-card${isActive ? ' acct-sidebar-active' : ''}"
                onclick="AccountModule._selectProvider('${p.id}')">
          <div class="acct-sidebar-icon" style="background:${p.logoBg}">
            ${p.logo}
          </div>
          <div class="acct-sidebar-info">
            <div class="acct-sidebar-name">${p.name}</div>
            <div class="acct-sidebar-count">${accounts.length} 个账号</div>
          </div>
          <span class="material-symbols-outlined acct-sidebar-arrow">chevron_right</span>
        </button>`;
    }).join('');
  },

  _selectProvider(id) {
    this._selectedId = id;
    this._renderSidebar();
    this._renderMain(id);
  },

  _getAccounts(providerId) {
    try {
      return JSON.parse(localStorage.getItem(`tokennet_acct_${providerId}`) || '[]');
    } catch { return []; }
  },

  _saveAccounts(providerId, accounts) {
    localStorage.setItem(`tokennet_acct_${providerId}`, JSON.stringify(accounts));
  },

  _renderMain(providerId) {
    const main = document.getElementById('acctPageMain');
    if (!main) return;
    const provider = this.PROVIDERS.find(p => p.id === providerId);
    if (!provider) return;
    const accounts = this._getAccounts(providerId);

    main.innerHTML = `
      <div class="acct-main-header">
        <div class="acct-main-logo" style="background:${provider.logoBg}">${provider.logo}</div>
        <div>
          <h1 class="acct-main-title">${provider.name}
            <span class="acct-main-badge">${accounts.length} 个账号</span>
          </h1>
          <p class="acct-main-desc">${provider.desc}</p>
        </div>
        <button class="btn-primary acct-main-add-btn" onclick="AccountModule._openAddForm('${providerId}')">
          <span class="material-symbols-outlined">add</span>添加账号
        </button>
      </div>

      <div id="acctAddForm-${providerId}" class="acct-add-form" style="display:none">
        <div class="acct-form-row">
          <label class="field" style="flex:1">
            <span class="form-label">账号备注</span>
            <input id="acctInput-label-${providerId}" class="input-field" type="text" placeholder="例如：主账号 / 备用账号">
          </label>
          <label class="field" style="flex:2">
            <span class="form-label">API Key / Session Token</span>
            <div class="acct-input-row">
              <input id="acctInput-token-${providerId}" class="input-field acct-input" type="password" placeholder="粘贴凭证...">
              <button class="acct-eye-btn" onclick="AccountModule._toggleEye('acctInput-token-${providerId}', this)">
                <span class="material-symbols-outlined">visibility</span>
              </button>
            </div>
          </label>
        </div>
        <div class="acct-form-actions">
          <button class="btn-outline" onclick="AccountModule._closeAddForm('${providerId}')">取消</button>
          <button class="btn-primary" onclick="AccountModule._saveAccount('${providerId}')">保存</button>
        </div>
      </div>

      <div class="acct-account-list" id="acctList-${providerId}">
        ${accounts.length === 0 ? `
          <div class="acct-empty-state">
            <span class="material-symbols-outlined">person_add</span>
            <p>暂无账号配置</p>
            <p class="acct-empty-hint">添加 ${provider.name} 账号以启用模型调用</p>
          </div>` :
          accounts.map((a, i) => this._renderAccountRow(providerId, a, i)).join('')
        }
      </div>`;
  },

  _renderAccountRow(providerId, acct, idx) {
    return `
      <div class="acct-account-row" id="acctRow-${providerId}-${idx}">
        <div class="acct-account-icon">
          <span class="material-symbols-outlined">person</span>
        </div>
        <div class="acct-account-info">
          <div class="acct-account-label">${acct.label || '账号 ' + (idx + 1)}</div>
          <div class="acct-account-token">${this._maskToken(acct.token)}</div>
        </div>
        <div class="acct-account-actions">
          <label class="ch-toggle" title="启用/禁用">
            <input type="checkbox" ${acct.enabled !== false ? 'checked' : ''}
              onchange="AccountModule._toggleAccount('${providerId}', ${idx}, this.checked)">
            <span class="ch-toggle-slider"></span>
          </label>
          <button class="acct-action-btn" title="删除"
            onclick="AccountModule._deleteAccount('${providerId}', ${idx})">
            <span class="material-symbols-outlined">delete</span>
          </button>
        </div>
      </div>`;
  },

  _maskToken(token) {
    if (!token) return '—';
    const v = String(token);
    if (v.length <= 8) return '••••••••';
    return v.slice(0, 6) + '••••••••' + v.slice(-4);
  },

  _openAddForm(providerId) {
    const form = document.getElementById(`acctAddForm-${providerId}`);
    if (form) form.style.display = 'block';
  },

  _closeAddForm(providerId) {
    const form = document.getElementById(`acctAddForm-${providerId}`);
    if (form) form.style.display = 'none';
  },

  _toggleEye(inputId, btn) {
    const input = document.getElementById(inputId);
    if (!input) return;
    const isPass = input.type === 'password';
    input.type = isPass ? 'text' : 'password';
    btn.querySelector('.material-symbols-outlined').textContent = isPass ? 'visibility_off' : 'visibility';
  },

  _saveAccount(providerId) {
    const labelEl = document.getElementById(`acctInput-label-${providerId}`);
    const tokenEl = document.getElementById(`acctInput-token-${providerId}`);
    const token = tokenEl?.value?.trim();
    if (!token) { if (window.UIModule) UIModule.showToast('请输入凭证', 'error'); return; }
    const accounts = this._getAccounts(providerId);
    accounts.push({ label: labelEl?.value?.trim() || `账号 ${accounts.length + 1}`, token, enabled: true });
    this._saveAccounts(providerId, accounts);
    this._closeAddForm(providerId);
    this._renderMain(providerId);
    this._renderSidebar();
    if (window.UIModule) UIModule.showToast('账号已保存', 'success');
  },

  _deleteAccount(providerId, idx) {
    const accounts = this._getAccounts(providerId);
    accounts.splice(idx, 1);
    this._saveAccounts(providerId, accounts);
    this._renderMain(providerId);
    this._renderSidebar();
    if (window.UIModule) UIModule.showToast('账号已删除', 'success');
  },

  _toggleAccount(providerId, idx, enabled) {
    const accounts = this._getAccounts(providerId);
    if (accounts[idx]) { accounts[idx].enabled = enabled; this._saveAccounts(providerId, accounts); }
  },
};

window.AccountModule = AccountModule;
