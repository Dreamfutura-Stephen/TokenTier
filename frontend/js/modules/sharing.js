// ============================================================
// 算力共享与 Karma 模块
// ============================================================

const SharingModule = {
  init() {
    console.log('[Sharing] Initializing...');
    this.loadData();
    this.bindEvents();
    console.log('[Sharing] Initialized successfully!');
  },

  loadData() {
    const savedSeeds = localStorage.getItem('tokennet_seeds');
    if (savedSeeds) {
      AppState.seeds = JSON.parse(savedSeeds);
    }
    console.log('[Sharing] Loaded', AppState.seeds.length, 'seeds');
  },

  bindEvents() {
    // 做种开关
    const seedingSwitch = document.getElementById('seedingSwitch');
    if (seedingSwitch) {
      seedingSwitch.addEventListener('change', (e) => {
        const sandboxPanel = document.getElementById('sandboxPanel');
        const modeIndicator = document.getElementById('modeIndicator');

        if (e.target.checked) {
          if (sandboxPanel) sandboxPanel.style.display = 'block';
          if (modeIndicator) {
            modeIndicator.innerHTML = '<div class="mode-dot seeding-mode"></div><span>互助做种模式</span>';
          }
          this.startSeedingOverlay();
        } else {
          if (sandboxPanel) sandboxPanel.style.display = 'none';
          if (modeIndicator) {
            modeIndicator.innerHTML = '<div class="mode-dot gateway-mode"></div><span>私有网关模式</span>';
          }
          this.stopSeedingOverlay();
        }
      });
    }
  },

  switchSubView(subtarget) {
    document.querySelectorAll('.subview-content').forEach(v => v.style.display = 'none');
    const targetEl = document.getElementById('subview-' + subtarget);
    if (targetEl) targetEl.style.display = 'block';

    switch(subtarget) {
      case 'sharing-market':
        this.renderMarket();
        break;
      case 'sharing-karma':
        this.renderKarma();
        break;
      case 'sharing-seeding':
        this.renderSeeding();
        break;
    }

    console.log('[Sharing] Switched to subview:', subtarget);
  },

  renderMarket() {
    const container = document.getElementById('marketContainer');
    if (!container) return;

    console.log('[Sharing] Rendering market');

    // 模拟市场数据
    const marketData = {
      seeders: 128,
      leechers: 456,
      tps: 2340,
      pricing: [
        { tier: 'P0', price: 0.002, desc: 'Premium' },
        { tier: 'P1', price: 0.001, desc: 'Standard' },
        { tier: 'P2', price: 0.0005, desc: 'Basic' }
      ]
    };

    container.innerHTML = `
      <div class="market-stats">
        <div class="stat-item">
          <span class="stat-value">${marketData.seeders}</span>
          <span class="stat-label">做种节点</span>
        </div>
        <div class="stat-item">
          <span class="stat-value">${marketData.leechers}</span>
          <span class="stat-label">接入节点</span>
        </div>
        <div class="stat-item">
          <span class="stat-value">${marketData.tps}</span>
          <span class="stat-label">TPS</span>
        </div>
      </div>
      <div class="pricing-tiers">
        ${marketData.pricing.map(p => `
          <div class="pricing-tier">
            <span class="tier-name">${p.tier}</span>
            <span class="tier-price">${p.price} TOKEN/req</span>
            <span class="tier-desc">${p.desc}</span>
          </div>
        `).join('')}
      </div>
    `;
  },

  renderKarma() {
    const container = document.getElementById('karmaContainer');
    if (!container) return;

    console.log('[Sharing] Rendering karma');

    container.innerHTML = `
      <div class="karma-dashboard">
        <div class="karma-score">
          <span class="score-value">1,234</span>
          <span class="score-label">当前 Karma</span>
        </div>
        <div class="karma-history">
          <h4>Karma 记录</h4>
          <div class="history-list">
            <div class="history-item positive">+50 共享算力</div>
            <div class="history-item negative">-10 使用资源</div>
          </div>
        </div>
      </div>
    `;
  },

  renderSeeding() {
    const container = document.getElementById('seedingContainer');
    if (!container) return;

    console.log('[Sharing] Rendering seeding list');

    if (AppState.seeds.length === 0) {
      container.innerHTML = '<div class="empty-state">暂无做种实例</div>';
      return;
    }

    container.innerHTML = AppState.seeds.map(s => `
      <div class="seed-card" data-id="${s.id}">
        <div class="seed-name">${s.name}</div>
        <div class="seed-model">${s.model}</div>
        <div class="seed-stats">
          <span>Karma: ${s.karmaRate || 0}/min</span>
          <span>QPS: ${s.qps || 0}</span>
        </div>
      </div>
    `).join('');
  },

  startSeedingOverlay() {
    console.log('[Sharing] Starting seeding overlay');
    // 启动全屏做种覆盖层
  },

  stopSeedingOverlay() {
    console.log('[Sharing] Stopping seeding overlay');
    // 停止全屏做种覆盖层
  },

  persist() {
    localStorage.setItem('tokennet_seeds', JSON.stringify(AppState.seeds));
  }
};

window.SharingModule = SharingModule;
