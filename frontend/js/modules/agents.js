// ============================================================
// 智能体配置模块
// ============================================================

const AgentsModule = {
  strategyOptions: [
    { key: 'coding-plan-priority', label: '优先 CodingPlan', icon: 'star' },
    { key: 'coding-plan-rotation', label: 'CodingPlan 轮换', icon: 'sync' },
    { key: 'load-balance',         label: '均衡负载',         icon: 'balance' },
    { key: 'cost-first',           label: '成本优先',         icon: 'savings' },
    { key: 'speed-first',          label: '速度优先',         icon: 'bolt' },
  ],

  init() {
    console.log('[Agents] Initializing...');
    this._applyVisibilityPrefs();
    this.bindEvents();
    this.renderAgents();
    this.renderWorkbench();
    // Start with whichever card is active after visibility applied
    const activeCard = document.querySelector('.engine-card-item.active') ||
                       document.querySelector('.engine-card-item:not([style*="display: none"]):not([style*="display:none"])');
    this.renderModelPool(activeCard?.dataset.engine || 'claudecode');
    console.log('[Agents] Initialized successfully!');
  },

  _applyVisibilityPrefs() {
    try {
      const vis = JSON.parse(localStorage.getItem('tokennet_agents_visibility') || '{}');
      const DEFAULT_ORDER = ['claudecode','codex','opencode','openclaw','hermes','grokbuild','windsurf'];
      const order = (() => {
        try { return JSON.parse(localStorage.getItem('tokennet_agents_order') || 'null'); } catch { return null; }
      })() || DEFAULT_ORDER;

      const container = document.getElementById('engineScrollContainer');
      if (!container) return;

      // Apply order first
      order.forEach(id => {
        const card = container.querySelector(`.engine-card-item[data-engine="${id}"]`);
        if (card) container.appendChild(card);
      });

      // Apply visibility
      let firstVisible = null;
      order.forEach(id => {
        const card = container.querySelector(`.engine-card-item[data-engine="${id}"]`);
        if (!card) return;
        const visible = vis[id] !== false;
        card.style.display = visible ? '' : 'none';
        if (visible && !firstVisible) firstVisible = card;
      });

      // Ensure active card is visible; if not, shift to first visible
      const active = container.querySelector('.engine-card-item.active');
      if (active && active.style.display === 'none' && firstVisible) {
        active.classList.remove('active');
        firstVisible.classList.add('active');
      }

      this._updateScrollButtons();
    } catch {}
  },

  _updateScrollButtons() {
    const engineContainer = document.getElementById('engineScrollContainer');
    const btnEnginePrev = document.getElementById('btnEnginePrev');
    const btnEngineNext = document.getElementById('btnEngineNext');
    if (!engineContainer || !btnEnginePrev || !btnEngineNext) return;
    const overflows = engineContainer.scrollWidth > engineContainer.clientWidth + 2;
    btnEnginePrev.style.display = overflows ? '' : 'none';
    btnEngineNext.style.display = overflows ? '' : 'none';
  },

  bindEvents() {
    // 引擎卡片拖拽滚动
    const engineContainer = document.getElementById('engineScrollContainer');
    const btnEnginePrev = document.getElementById('btnEnginePrev');
    const btnEngineNext = document.getElementById('btnEngineNext');

    if (engineContainer) {
      // Check on init and on scroll
      this._updateScrollButtons();
      engineContainer.addEventListener('scroll', () => this._updateScrollButtons());
      window.addEventListener('resize', () => this._updateScrollButtons());

      let isDown = false;
      let startX;
      let scrollLeft;
      let hasDragged = false;

      // 引擎卡片点击选中
      const engineCards = engineContainer.querySelectorAll('.engine-card-item');
      engineCards.forEach(card => {
        card.addEventListener('click', () => {
          if (hasDragged) return;
          engineCards.forEach(c => c.classList.remove('active'));
          card.classList.add('active');
          const engineKey = card.dataset.engine;
          if (engineKey) this.renderModelPool(engineKey);
        });
        card.addEventListener('mousedown', (e) => {
          e.stopPropagation();
        });
      });

      engineContainer.addEventListener('mousedown', (e) => {
        if (e.target.closest('.btn-icon-round')) return;
        isDown = true;
        hasDragged = false;
        engineContainer.style.cursor = 'grabbing';
        startX = e.pageX - engineContainer.offsetLeft;
        scrollLeft = engineContainer.scrollLeft;
      });

      engineContainer.addEventListener('mouseleave', () => {
        isDown = false;
        engineContainer.style.cursor = 'grab';
      });

      engineContainer.addEventListener('mouseup', () => {
        isDown = false;
        engineContainer.style.cursor = 'grab';
      });

      engineContainer.addEventListener('mousemove', (e) => {
        if (!isDown) return;
        hasDragged = true;
        e.preventDefault();
        const x = e.pageX - engineContainer.offsetLeft;
        const walk = (x - startX) * 1.5;
        engineContainer.scrollLeft = scrollLeft - walk;
      });
    }

    if (btnEnginePrev) {
      btnEnginePrev.addEventListener('click', () => {
        if (engineContainer) engineContainer.scrollBy({ left: -200, behavior: 'smooth' });
      });
    }

    if (btnEngineNext) {
      btnEngineNext.addEventListener('click', () => {
        if (engineContainer) engineContainer.scrollBy({ left: 200, behavior: 'smooth' });
      });
    }
  },

  renderAgents() {
    const container = document.getElementById('agentListContainer');
    if (!container) return;
    // 渲染智能体列表
    console.log('[Agents] Rendering agents:', AppState.agents.length);
  },

  renderWorkbench() {
    const container = document.getElementById('agentWorkbenchContainer');
    if (!container) return;
    console.log('[Agents] Rendering workbench');
  },

  renderModelPool(engineKey) {
    const modelList = document.getElementById('modelList');
    const badge = document.getElementById('modelCountBadge');
    if (!modelList) return;

    // 从真实数据构建模型池：网关渠道 + 本地模型
    const pool = [];

    (AppState.channels || []).forEach((ch, i) => {
      if (ch.status !== 'ACTIVE') return;
      if (ch.agentTypes && ch.agentTypes.length > 0 && !ch.agentTypes.includes(engineKey)) return;
      pool.push({
        name: ch.name,
        tag: ch.vendorType || ch.vendor_type || 'API',
        tagClass: 'tag-primary',
        borderClass: 'border-primary',
        desc: '网关渠道 · 支持模型：' + (ch.models && ch.models.length ? ch.models.join(', ') : '*'),
        preferred: i === 0,
        priority: i + 1,
      });
    });

    (AppState.openModels || []).forEach((m, i) => {
      if (!m.isEnabled) return;
      pool.push({
        name: m.name,
        tag: m.runtime || 'Local',
        tagClass: 'tag-secondary',
        borderClass: 'border-secondary',
        desc: '本地模型 · ' + (m.endpoint || '未设置端点'),
        preferred: false,
        priority: (AppState.channels || []).length + i + 1,
      });
    });

    if (badge) badge.textContent = pool.length + ' 个活跃模型';

    if (pool.length === 0) {
      modelList.innerHTML = `
        <div class="model-pool-empty">
          <span class="material-symbols-outlined model-pool-empty-icon">inventory_2</span>
          <p class="model-pool-empty-text">暂无可用模型</p>
          <p class="model-pool-empty-sub">请先在网关配置中添加 API 渠道</p>
          <button class="btn-configure-models" onclick="document.querySelector('[data-target=gateway]')?.click()">
            <span class="material-symbols-outlined">tune</span>
            去配置
          </button>
        </div>`;
      return;
    }

    modelList.innerHTML = pool.map((m, i) => `
      <div class="model-row ${m.borderClass}">
        <div class="model-info">
          <div class="model-header">
            <h4 class="model-name">${m.name}</h4>
            <span class="model-tag ${m.tagClass}">${m.tag}</span>
          </div>
          <p class="model-desc">${m.desc}</p>
        </div>
        <div class="model-controls">
          <div class="control-group">
            <span class="control-label">是否启用</span>
            <label class="toggle">
              <input type="checkbox" ${m.preferred ? 'checked' : ''}>
              <span class="toggle-slider"></span>
            </label>
          </div>
          <div class="control-group">
            <span class="control-label">降级顺序</span>
            <select class="priority-select">
              ${[1,2,3,4,5].map(n => `<option ${m.priority === n ? 'selected' : ''}>Priority ${String(n).padStart(2,'0')}</option>`).join('')}
            </select>
          </div>
        </div>
      </div>
    `).join('');

    console.log('[Agents] Model pool rendered for:', engineKey, '(' + pool.length + ' models)');
  },

  openStrategyModal() {
    const modal = document.getElementById('strategyModal');
    if (!modal) return;
    this.renderStrategyModal();
    modal.style.display = 'flex';
  },

  closeStrategyModal() {
    const modal = document.getElementById('strategyModal');
    if (modal) modal.style.display = 'none';
  },

  renderStrategyModal() {
    const body = document.getElementById('strategyModalBody');
    if (!body) return;
    const channels = AppState.channels || [];
    const saved = JSON.parse(localStorage.getItem('tokennet_channel_strategies') || '{}');

    if (channels.length === 0) {
      body.innerHTML = `
        <div class="strat-empty">
          <span class="material-symbols-outlined">router</span>
          <p>暂无渠道，请先在网关配置中添加渠道</p>
        </div>`;
      return;
    }

    const chips = (chId, current) => this.strategyOptions.map(s => `
      <button class="strat-chip${current === s.key ? ' strat-chip-active' : ''}"
        data-strat="${s.key}"
        onclick="AgentsModule.setChannelStrategy(this, '${chId}', '${s.key}')">
        <span class="material-symbols-outlined">${s.icon}</span>
        <span>${s.label}</span>
      </button>`).join('');

    body.innerHTML = channels.map(ch => {
      const vendorMeta = window.GatewayModule?.getVendorMeta(ch.vendorType || ch.vendor_type) || { icon: 'router' };
      const current = saved[ch.id] || 'load-balance';
      return `
        <div class="strat-channel-row" data-channel-id="${ch.id}">
          <div class="strat-channel-info">
            <div class="strat-channel-icon">
              <span class="material-symbols-outlined">${vendorMeta.icon}</span>
            </div>
            <div>
              <div class="strat-channel-name">${ch.name}</div>
              <div class="strat-channel-type">${ch.vendorType || ch.vendor_type || 'API'} · ${ch.status === 'ACTIVE' ? '运行中' : '已停用'}</div>
            </div>
          </div>
          <div class="strat-options">${chips(ch.id, current)}</div>
        </div>`;
    }).join('');
  },

  setChannelStrategy(btn, chId, stratKey) {
    const row = btn.closest('.strat-channel-row');
    row.querySelectorAll('.strat-chip').forEach(c => c.classList.remove('strat-chip-active'));
    btn.classList.add('strat-chip-active');
  },

  saveStrategies() {
    const result = {};
    document.querySelectorAll('.strat-channel-row').forEach(row => {
      const chId = row.dataset.channelId;
      const active = row.querySelector('.strat-chip-active');
      if (active) result[chId] = active.dataset.strat;
    });
    localStorage.setItem('tokennet_channel_strategies', JSON.stringify(result));
    this.closeStrategyModal();
    console.log('[Agents] Channel strategies saved:', result);
  },

  openModal(agent) {
    AppState.currentEditingAgentId = agent ? agent.id : null;
    const modal = document.getElementById('agentModal');
    if (modal) {
      modal.classList.add('active');
      console.log('[Agents] Opening modal for:', agent ? agent.name : 'new agent');
    }
  },

  closeModal() {
    const modal = document.getElementById('agentModal');
    if (modal) modal.classList.remove('active');
  },

  saveAgent() {
    console.log('[Agents] Saving agent...');
    // 保存逻辑
    this.closeModal();
    this.renderAgents();
  }
};

window.AgentsModule = AgentsModule;
