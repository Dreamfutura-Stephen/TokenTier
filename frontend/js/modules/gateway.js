// ============================================================
// 网关配置模块
// ============================================================

const GatewayModule = {

  // 供应商图标映射
  vendorIcons: {
    'OpenAI':    { icon: 'cloud_sync',   color: 'var(--primary)' },
    'Anthropic': { icon: 'code',         color: 'var(--primary)' },
    'Google':    { icon: 'experiment',   color: 'var(--primary)' },
    'Local':     { icon: 'database',     color: 'var(--secondary)' },
    'Grok Build': { icon: 'auto_awesome', color: 'var(--primary)' },
    'Windsurf':  { icon: 'cyclone',      color: 'var(--primary)' },
    'Cline':     { icon: 'terminal',     color: 'var(--primary)' },
    'default':   { icon: 'router',       color: 'var(--on-surface-variant)' },
  },

  init() {
    console.log('[Gateway] Initializing...');
    this.loadData();
    this.bindEvents();
    this.renderChannels();
    this.renderTokens();
    this.updateDynamicIslandStatus();
    console.log('[Gateway] Initialized successfully!');
  },

  // 检查额度并显示提示
  checkQuotaAndNotify(channel) {
    if (!channel || !window.notificationPopup) return;

    const used = channel.quotaUsed || 0;
    const limit = channel.quotaLimit || 0;
    
    // 如果没有限制或者使用量未达到90%，不显示提示
    if (limit === 0 || (used / limit) < 0.9) return;

    // 检查是否已经显示过这个渠道的额度提示
    const notificationKey = `quota_warn_${channel.id || channel.name}`;
    const lastShown = localStorage.getItem(notificationKey);
    const now = Date.now();
    
    // 如果24小时内已经显示过，不再重复显示
    if (lastShown && (now - parseInt(lastShown)) < 24 * 60 * 60 * 1000) return;

    // 显示额度不足提示
    if (used >= limit) {
      window.notificationPopup.showQuotaExceeded({
        message: `${channel.name} 渠道的API额度已用完 (${used.toLocaleString()} / ${limit.toLocaleString()})，建议切换到其他可用的API渠道继续使用。`
      });
    } else if ((used / limit) >= 0.9) {
      window.notificationPopup.show({
        title: '额度即将用完',
        message: `${channel.name} 渠道的API额度即将用完 (${used.toLocaleString()} / ${limit.toLocaleString()})，请及时切换渠道或充值。`,
        type: 'warning',
        primaryText: '切换渠道',
        secondaryText: '知道了',
        onPrimary: () => {
          if (window.AccountModule) {
            window.AccountModule.openModal();
          }
        }
      });
    }

    // 记录已显示提示
    localStorage.setItem(notificationKey, now.toString());
  },

  // 检查网络连接并显示提示
  checkNetworkAndNotify(channel, error) {
    if (!channel || !window.notificationPopup) return;

    const notificationKey = `network_err_${channel.id || channel.name}`;
    const lastShown = localStorage.getItem(notificationKey);
    const now = Date.now();
    
    // 如果5分钟内已经显示过，不再重复显示
    if (lastShown && (now - parseInt(lastShown)) < 5 * 60 * 1000) return;

    window.notificationPopup.showNetworkError({
      message: `${channel.name} 渠道连接失败：${error || '网络连接异常'}。请检查网络设置或尝试切换到其他可用的API渠道。`,
      onRetry: () => {
        // 重试逻辑可以在这里实现
        console.log('[Gateway] Retrying connection to', channel.name);
      }
    });

    // 更新灵动岛状态
    if (window.dynamicIsland) {
      window.dynamicIsland.updateStatus('error', `${channel.name} 连接失败`);
    }

    // 记录已显示提示
    localStorage.setItem(notificationKey, now.toString());
  },

  // 更新灵动岛状态
  updateDynamicIslandStatus() {
    if (!window.dynamicIsland) return;

    const channels = AppState.channels || [];
    const activeChannels = channels.filter(ch => ch.status === 'ACTIVE');
    
    // 更新套餐额度
    let totalUsed = 0;
    let totalLimit = 0;
    
    activeChannels.forEach(channel => {
      totalUsed += channel.quotaUsed || 0;
      totalLimit += channel.quotaLimit || 0;
    });
    
    window.dynamicIsland.updateQuota(totalUsed, totalLimit);
    
    // 更新网络状态
    if (activeChannels.length === 0) {
      window.dynamicIsland.updateNetwork('offline', 0, 0);
    } else {
      // 模拟延迟检测（实际应用中可以ping API）
      const avgLatency = Math.floor(Math.random() * 100) + 50; // 50-150ms
      window.dynamicIsland.updateNetwork('online', avgLatency, activeChannels.length);
    }
  },

  loadData() {
    const savedChannels = localStorage.getItem('tokennet_channels');
    const savedTokens   = localStorage.getItem('tokennet_tokens');
    if (savedChannels) AppState.channels = JSON.parse(savedChannels);
    if (savedTokens)   AppState.tokens   = JSON.parse(savedTokens);
    console.log('[Gateway] Loaded', AppState.channels.length, 'channels,', AppState.tokens.length, 'tokens');
  },

  bindEvents() {
    const btnSave = document.getElementById('btnSave');
    if (btnSave) btnSave.addEventListener('click', () => this.saveChannel());

    document.querySelectorAll('[data-close-modal]').forEach(btn => {
      btn.addEventListener('click', () => {
        const modal = document.getElementById(btn.getAttribute('data-close-modal'));
        if (modal) modal.classList.remove('active');
      });
    });

    // 新增渠道按钮 → 打开渠道配置覆盖层
    const btnAdd = document.getElementById('btnAddNewChannel');
    if (btnAdd) btnAdd.addEventListener('click', () => this.openChannelConfig());
  },

  getVendorMeta(vendorType) {
    return this.vendorIcons[vendorType] || this.vendorIcons['default'];
  },

  getStatusMeta(status) {
    if (status === 'ACTIVE')   return { cls: 'gw-badge-active',   dot: 'gw-dot-active',   label: '运行正常' };
    if (status === 'ERROR')    return { cls: 'gw-badge-error',    dot: 'gw-dot-error',    label: '连接异常' };
    if (status === 'INACTIVE') return { cls: 'gw-badge-inactive', dot: 'gw-dot-inactive', label: '已停用'   };
    return                            { cls: 'gw-badge-inactive', dot: 'gw-dot-inactive', label: '未知'     };
  },

  renderChannels() {
    const grid = document.getElementById('channelGrid');
    if (!grid) return;
    const channels = AppState.channels || [];
    const addCard = `
      <div class="gw-card gw-card-add" onclick="GatewayModule.openChannelConfig()">
        <div class="gw-add-icon-wrap">
          <span class="material-symbols-outlined">add_circle</span>
        </div>
        <p class="gw-add-title">快速配置新渠道</p>
        <p class="gw-add-sub">集群扩展已就绪</p>
      </div>`;
    grid.innerHTML = channels.map(ch => this.renderCard(ch)).join('') + addCard;
    console.log('[Gateway] Rendered', channels.length, 'channel cards');
  },

  renderCard(ch) {
    const vt       = ch.vendorType || ch.vendor_type || 'OpenAI';
    const isErr    = ch.status === 'ERROR';
    const isLocal  = vt === 'Local';
    const isSub    = ['Anthropic','Grok Build','Windsurf','Cline'].includes(vt);
    const isTrial  = vt === 'Google';

    const vendor   = this.getVendorMeta(vt);
    const iconColor = isErr ? 'var(--error)' : vendor.color;

    // ---- badge ----
    let badgeCls, dotCls, badgeLabel;
    if (isErr) {
      badgeCls = 'gw-badge-err'; dotCls = 'gw-dot-err'; badgeLabel = ch.errorMsg || '连接异常';
    } else if (isLocal && ch.status !== 'ACTIVE') {
      badgeCls = 'gw-badge-offline'; dotCls = 'gw-dot-offline'; badgeLabel = '离线';
    } else if (ch.status === 'ACTIVE') {
      badgeCls = isTrial ? 'gw-badge-warn' : 'gw-badge-ok';
      dotCls   = isTrial ? 'gw-dot-warn'  : 'gw-dot-ok';
      badgeLabel = isTrial ? '延迟较高' : (isSub ? '活跃' : '运行正常');
    } else {
      badgeCls = 'gw-badge-offline'; dotCls = 'gw-dot-offline'; badgeLabel = '已停用';
    }

    // ---- tag class ----
    const tagCls = isErr ? 'gw-tag-err' : (isLocal && ch.status !== 'ACTIVE' ? 'gw-tag-off' : '');

    // ---- model tags ----
    const models    = ch.models && ch.models.length ? ch.models : ['*'];
    const tagSlice  = models.slice(0, 3);
    const tagMore   = models.length > 3 ? `<span class="gw-tag gw-tag-off">+${models.length - 3}</span>` : '';
    const tagHtml   = tagSlice.map(m => `<span class="gw-tag ${tagCls}">${m}</span>`).join('') + tagMore;

    // ---- agent tags ----
    const agentNameMap = { claudecode:'ClaudeCode', codex:'Codex', opencode:'OpenCode', openclaw:'OpenClaw', grokbuild:'Grok Build', windsurf:'Windsurf', custom:'自定义' };
    const agentKeys   = ch.agentTypes && ch.agentTypes.length ? ch.agentTypes : Object.keys(agentNameMap);
    const agentSlice  = agentKeys.slice(0, 3);
    const agentMore   = agentKeys.length > 3 ? `<span class="gw-tag gw-tag-off">+${agentKeys.length - 3}</span>` : '';
    const agentTagHtml = agentSlice.map(k => `<span class="gw-tag ${tagCls}">${agentNameMap[k] || k}</span>`).join('') + agentMore;

    // ---- content section ----
    let content = '';
    if (isErr) {
      // Error card — info box + error quota
      content = `
        <div class="gw-info-box gw-info-box-err">
          <div class="gw-info-row">
            <span class="gw-info-key">订阅级别</span>
            <span class="gw-info-val gw-info-val-err">${ch.planLabel || 'ENTERPRISE 专业版'}</span>
          </div>
        </div>
        <div class="gw-quota-section" style="opacity:0.5">
          <div class="gw-quota-row">
            <div class="gw-quota-labels"><span>日配额</span><span>${ch.quotaUsed||40} / ${ch.quotaLimit||40} 请求</span></div>
            <div class="gw-progress-track"><div class="gw-progress-fill gw-progress-fill-err" style="width:100%"></div></div>
          </div>
          <div class="gw-countdown-row" style="color:rgba(255,113,108,0.4)">
            <div class="gw-countdown-label"><span class="material-symbols-outlined">history</span>配额刷新倒计时</div>
            <span class="gw-countdown-val gw-countdown-val-err">00:00:00</span>
          </div>
        </div>`;
    } else if (isLocal) {
      // Local/Offline — node status box
      content = `
        <div class="gw-info-box">
          <div class="gw-info-row">
            <span class="gw-info-key">节点状态</span>
            <span class="gw-info-val">${ch.status === 'ACTIVE' ? '在线运行' : '等待同步'}</span>
          </div>
          <div class="gw-info-row">
            <span class="gw-info-key">端点</span>
            <span class="gw-info-val" style="font-size:0.7rem">${ch.endpoint || 'localhost:11434'}</span>
          </div>
        </div>`;
    } else if (isSub) {
      // Subscription — info box + quota bar + countdown
      const used  = ch.quotaUsed  ?? 35;
      const limit = ch.quotaLimit ?? 50;
      const pct   = Math.min(100, Math.round(used / limit * 100));
      content = `
        <div class="gw-info-box">
          <div class="gw-info-row">
            <span class="gw-info-key">订阅级别</span>
            <span class="gw-info-val gw-info-val-primary">${ch.planLabel || 'PREMIUM 企业版'}</span>
          </div>
          <div class="gw-info-row">
            <span class="gw-info-key">过期日期</span>
            <span class="gw-info-val">${ch.expiresAt || '—'}</span>
          </div>
        </div>
        <div class="gw-quota-section">
          <div class="gw-quota-row">
            <div class="gw-quota-labels"><span>日配额</span><span>${used} / ${limit} 请求</span></div>
            <div class="gw-progress-track"><div class="gw-progress-fill" style="width:${pct}%"></div></div>
          </div>
          <div class="gw-countdown-row">
            <div class="gw-countdown-label"><span class="material-symbols-outlined">history</span>配额刷新倒计时</div>
            <span class="gw-countdown-val">${ch.countdown || '08:00:00'}</span>
          </div>
        </div>`;
    } else if (isTrial) {
      // Trial — simple quota bar
      const used  = ch.quotaUsed  ?? 15;
      const limit = ch.quotaLimit ?? 100;
      const pct   = Math.min(100, Math.round(used / limit * 100));
      content = `
        <div class="gw-quota-section">
          <div class="gw-quota-row">
            <div class="gw-quota-labels"><span>每日免费配额</span><span>${used} / ${limit}</span></div>
            <div class="gw-progress-track"><div class="gw-progress-fill" style="width:${pct}%"></div></div>
          </div>
        </div>`;
    } else {
      // Default API — balance + usage bar
      const balance = ch.balance     ?? '--';
      const usedPct = ch.usedPercent ?? 0;
      const limit   = ch.balanceLimit ? `$${ch.balanceLimit} 限制` : '— 限制';
      content = `
        <div class="gw-balance-section">
          <div class="gw-balance-row">
            <span class="gw-balance-label">总余额</span>
            <span class="gw-balance-amount">${typeof balance === 'number' ? '$'+balance.toFixed(2) : balance}</span>
          </div>
          <div class="gw-quota-row">
            <div class="gw-quota-labels"><span>已使用: ${usedPct}%</span><span>${limit}</span></div>
            <div class="gw-progress-track"><div class="gw-progress-fill" style="width:${usedPct}%"></div></div>
          </div>
        </div>`;
    }

    // ---- action button label ----
    const actionLabel = isErr ? '排查故障' : (isLocal && ch.status !== 'ACTIVE' ? '手动激活' : '配置参数');

    return `
      <div class="gw-card${isErr ? ' gw-card-err' : ''}" data-id="${ch.id}">

        <div class="gw-card-top">
          <div class="gw-provider">
            <div class="gw-icon-box">
              <span class="material-symbols-outlined" style="color:${iconColor}">${vendor.icon}</span>
            </div>
            <div>
              <h3 class="gw-card-name">${ch.name}</h3>
              <p class="gw-card-sub">${ch.planType || (isSub ? '编程订阅方案' : isLocal ? '本地集群集成' : isTrial ? '免费试用' : '企业级 API')}</p>
            </div>
          </div>
          <span class="gw-badge ${badgeCls}">
            <span class="gw-dot ${dotCls}"></span>${badgeLabel}
          </span>
        </div>

        <div class="gw-agents">
          <span class="gw-agents-label">适用智能体</span>
          <div class="gw-agent-tags">${agentTagHtml}</div>
        </div>

        ${content}

        <div class="gw-card-actions">
          <button class="gw-btn-action" onclick="GatewayModule.editChannel(${ch.id})">${actionLabel}</button>
          <button class="gw-btn-more" onclick="GatewayModule.deleteChannel(${ch.id})" title="删除">
            <span class="material-symbols-outlined">more_horiz</span>
          </button>
        </div>

      </div>`;
  },

  renderTokens() {
    const container = document.getElementById('tokenList');
    if (!container) return;
    if (!AppState.tokens || AppState.tokens.length === 0) {
      container.innerHTML = '<div class="empty-state">暂无凭证配置</div>';
      return;
    }
    container.innerHTML = AppState.tokens.map(t => `
      <div class="gw-token-row">
        <div class="gw-token-info">
          <span class="gw-token-name">${t.name}</span>
          <span class="gw-token-key">${t.key}</span>
        </div>
        <div class="gw-token-stats">
          <span>已用 ${t.used || 0} / ${t.limit || '∞'}</span>
          <span class="gw-status-badge ${t.status === 'ACTIVE' ? 'gw-badge-active' : 'gw-badge-inactive'}">
            <span class="gw-status-dot ${t.status === 'ACTIVE' ? 'gw-dot-active' : 'gw-dot-inactive'}"></span>
            ${t.status === 'ACTIVE' ? '活跃' : '停用'}
          </span>
        </div>
      </div>`).join('');
  },

  saveChannel() {
    const nameInput  = document.getElementById('chName');
    const typeInput  = document.getElementById('chType');
    const weightInput = document.getElementById('chWeight');
    const qpsInput   = document.getElementById('chQPS');

    // 收集已选模型
    const checkedModels = Array.from(
      document.querySelectorAll('#modelMatrixContainer input[type=checkbox]:checked')
    ).map(cb => cb.value);
    const customModel = document.getElementById('chCustomModel')?.value?.trim();
    const models = checkedModels.length > 0 ? checkedModels : (customModel ? [customModel] : ['*']);

    const channelData = {
      id: Date.now(),
      name:        nameInput?.value  || '新渠道',
      vendorType:  typeInput?.value  || 'custom',
      vendor_type: typeInput?.value  || 'custom',
      weight:      parseInt(weightInput?.value) || 10,
      qps:         parseInt(qpsInput?.value)    || 5,
      status:      'ACTIVE',
      models,
      createdAt:   new Date().toISOString(),
    };

    AppState.channels.push(channelData);
    this.persistChannels();

    const modal = document.getElementById('channelModal');
    if (modal) modal.classList.remove('active');

    this.renderChannels();
    // 通知智能体模块刷新模型池
    if (window.AgentsModule) AgentsModule.renderModelPool('');
    console.log('[Gateway] Channel saved:', channelData.name);
  },

  editChannel(id) {
    const modal = document.getElementById('channelModal');
    if (modal) modal.classList.add('active');
  },

  deleteChannel(id) {
    AppState.channels = AppState.channels.filter(ch => ch.id !== id);
    this.persistChannels();
    this.renderChannels();
    if (window.AgentsModule) AgentsModule.renderModelPool('');
  },

  persistChannels() {
    localStorage.setItem('tokennet_channels', JSON.stringify(AppState.channels));
  },

  persistTokens() {
    localStorage.setItem('tokennet_tokens', JSON.stringify(AppState.tokens));
  },

  // ============================================================
  // 渠道配置覆盖层
  // ============================================================

  _svg(content, w, h) {
    return `<svg viewBox="0 0 ${w} ${h}" fill="none" xmlns="http://www.w3.org/2000/svg" style="width:${Math.min(w,22)}px;height:${Math.min(h,22)}px;color:#6dfe9c">${content}</svg>`;
  },

  get providerSvg() {
    const s = (c, w, h) => `<svg viewBox="0 0 ${w} ${h}" fill="none" xmlns="http://www.w3.org/2000/svg" style="width:20px;height:20px">${c}</svg>`;
    return {
      /* TokenNet — green logo */
      tokennet:  s(`<rect width="32" height="32" rx="8" fill="#005f2e"/><path d="M6 16C6 11.5817 9.5817 8 14 8H18C22.4183 8 26 11.5817 26 16C26 20.4183 22.4183 24 18 24H14C9.5817 24 6 20.4183 6 16Z" fill="white" fill-opacity="0.95"/><path d="M12 12L20 20M20 12L12 20" stroke="#005f2e" stroke-width="2" stroke-linecap="round"/><circle cx="16" cy="16" r="8" stroke="#005f2e" stroke-width="2" fill="none"/>`, 32, 32),
      /* OpenAI — white */
      openai:    s(`<path d="M37.532 16.87a9.963 9.963 0 00-.856-8.184 10.078 10.078 0 00-10.855-4.835 9.974 9.974 0 00-7.508-3.346 10.079 10.079 0 00-9.614 6.977 9.967 9.967 0 00-6.664 4.834 10.08 10.08 0 001.24 11.817 9.965 9.965 0 00.856 8.185 10.079 10.079 0 0010.855 4.835 9.965 9.965 0 007.508 3.345 10.078 10.078 0 009.617-6.981 9.967 9.967 0 006.663-4.834 10.079 10.079 0 00-1.243-11.813zm-17.219 24.19a7.462 7.462 0 01-4.801-1.735c.061-.033.168-.091.237-.134l7.964-4.6a1.294 1.294 0 00.655-1.134V19.054l3.366 1.944a.12.12 0 01.066.092v9.299a7.505 7.505 0 01-7.487 7.671zM6.392 31.006a7.471 7.471 0 01-.894-5.023c.06.036.162.099.237.141l7.964 4.6a1.297 1.297 0 001.308 0l9.724-5.614v3.888a.12.12 0 01-.048.103L16.523 34.1a7.505 7.505 0 01-10.131-3.094zm-1.906-17.58a7.47 7.47 0 013.896-3.286c0 .068-.004.19-.004.274v9.201a1.294 1.294 0 00.654 1.132l9.723 5.614-3.366 1.944a.12.12 0 01-.114.012L7.044 23.86a7.504 7.504 0 01-2.557-10.434zm27.688 6.44l-9.724-5.615 3.367-1.943a.121.121 0 01.114-.012l8.048 4.648a7.498 7.498 0 01-1.158 13.528v-9.476a1.293 1.293 0 00-.647-1.13zm3.35-5.043a11.14 11.14 0 00-.236-.141l-7.965-4.6a1.298 1.298 0 00-1.308 0l-9.723 5.614v-3.888a.12.12 0 01.048-.103l8.161-4.713a7.505 7.505 0 0110.987 7.771l.036.06zm-21.063 6.929l-3.367-1.944a.12.12 0 01-.065-.092v-9.299a7.505 7.505 0 0112.293-5.756 6.94 6.94 0 00-.236.134l-7.965 4.6a1.294 1.294 0 00-.654 1.132l-.006 11.225zm1.829-3.943l4.33-2.501 4.332 2.5v4.999l-4.331 2.5-4.331-2.5V18.81z" fill="#ffffff"/>`, 41, 41),
      /* Anthropic — brand orange #D97757 */
      anthropic: s(`<g transform="translate(50,50)"><rect x="-7" y="-46" width="14" height="34" rx="7" fill="#D97757" transform="rotate(0)"/><rect x="-7" y="-46" width="14" height="34" rx="7" fill="#D97757" transform="rotate(30)"/><rect x="-7" y="-46" width="14" height="34" rx="7" fill="#D97757" transform="rotate(60)"/><rect x="-7" y="-46" width="14" height="34" rx="7" fill="#D97757" transform="rotate(90)"/><rect x="-7" y="-46" width="14" height="34" rx="7" fill="#D97757" transform="rotate(120)"/><rect x="-7" y="-46" width="14" height="34" rx="7" fill="#D97757" transform="rotate(150)"/><rect x="-7" y="-46" width="14" height="34" rx="7" fill="#D97757" transform="rotate(180)"/><rect x="-7" y="-46" width="14" height="34" rx="7" fill="#D97757" transform="rotate(210)"/><rect x="-7" y="-46" width="14" height="34" rx="7" fill="#D97757" transform="rotate(240)"/><rect x="-7" y="-46" width="14" height="34" rx="7" fill="#D97757" transform="rotate(270)"/><rect x="-7" y="-46" width="14" height="34" rx="7" fill="#D97757" transform="rotate(300)"/><rect x="-7" y="-46" width="14" height="34" rx="7" fill="#D97757" transform="rotate(330)"/></g>`, 100, 100),
      /* Gemini — blue-to-purple gradient star */
      google:    s(`<defs><linearGradient id="gg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#4285F4"/><stop offset="100%" stop-color="#8B5CF6"/></linearGradient></defs><path d="M20 2 C20 2 22 10 26 14 C30 18 38 20 38 20 C38 20 30 22 26 26 C22 30 20 38 20 38 C20 38 18 30 14 26 C10 22 2 20 2 20 C2 20 10 18 14 14 C18 10 20 2 20 2Z" fill="url(#gg)"/>`, 40, 40),
      /* 硅基流动 — brand blue #4B7BEC */
      silicon:   s(`<text x="50" y="68" font-size="52" text-anchor="middle" fill="#4B7BEC" font-family="sans-serif" font-weight="700">硅</text>`, 100, 100),
      /* AiHubMix — orange #FF6B35 */
      aihubmix:  s(`<circle cx="50" cy="50" r="38" stroke="#FF6B35" stroke-width="8"/><circle cx="50" cy="50" r="14" fill="#FF6B35"/><line x1="50" y1="12" x2="50" y2="88" stroke="#FF6B35" stroke-width="6"/><line x1="12" y1="50" x2="88" y2="50" stroke="#FF6B35" stroke-width="6"/>`, 100, 100),
      /* DeepSeek — brand blue #4D6BFE */
      deepseek:  s(`<path d="M44.949 23.504c-.367-.26-.748-.52-.996-.76-.432-.413-.569-.806-.396-1.208.145-.336.404-.574.716-.663.672-.19 1.418.197 1.714.893.522 1.231.202 2.573-.887 3.37a2.895 2.895 0 01-1.684.548 2.3 2.3 0 01-.495-.052 3.616 3.616 0 01-.654-.208c-.312-.134-.634-.26-.944-.222-.192.023-.44.14-.558.452-.1.264-.077.493.067.698.263.374.809.636 1.265.855.154.073.298.142.425.21l.012.007c.183.1.37.194.555.274.625.27 1.308.411 1.975.411.505 0 1.002-.082 1.485-.249a4.54 4.54 0 002.89-3.093c.374-1.39.029-2.836-.91-3.763-.552-.547-1.22-.897-1.78-.897zM24 4C12.954 4 4 12.954 4 24s8.954 20 20 20 20-8.954 20-20S35.046 4 24 4zm9.928 28.746c-1.116.643-2.439.643-3.556 0l-6.15-3.552-6.15 3.552c-1.116.643-2.44.643-3.556 0l-.898-.518c-1.116-.644-1.778-1.832-1.778-3.118V14.89c0-1.286.662-2.474 1.778-3.118l.898-.518c1.116-.643 2.44-.643 3.556 0l6.15 3.552 6.15-3.552c1.116-.643 2.44-.643 3.556 0l.898.518c1.116.644 1.778 1.832 1.778 3.118v18.218c0 1.286-.662 2.474-1.778 3.118l-.898.518z" fill="#4D6BFE"/>`, 48, 48),
      /* Moonshot — light gray #C0C0C0 */
      moonshot:  s(`<path d="M100 20C55.817 20 20 55.817 20 100s35.817 80 80 80c29.14 0 54.647-15.612 68.72-38.956-6.255 1.822-12.87 2.803-19.72 2.803-39.765 0-72-32.235-72-72 0-22.114 9.95-41.927 25.654-55.327A79.65 79.65 0 00100 20z" fill="#C0C0C0"/>`, 200, 200),
      /* Local model — white */
      local:     s(`<rect x="6" y="12" width="36" height="26" rx="3" stroke="#ffffff" stroke-width="3"/><path d="M16 38v4M32 38v4M12 42h24" stroke="#ffffff" stroke-width="3" stroke-linecap="round"/><circle cx="17" cy="25" r="3" fill="#ffffff"/><circle cx="24" cy="25" r="3" fill="#ffffff"/><circle cx="31" cy="25" r="3" fill="#ffffff"/>`, 48, 48),
    };
  },

  providers: [
    { id: 'tokennet',  name: 'TokenNet',  icon: 'token',       desc: 'TokenNet AI',      type: 'OpenAI',    baseUrl: 'https://gateway.tokennet.ai/v1' },
    { id: 'openai',    name: 'OpenAI',    icon: 'cloud_sync',  desc: '官方 API 服务商',  type: 'OpenAI',    baseUrl: 'https://api.openai.com/v1' },
    { id: 'anthropic', name: 'Anthropic', icon: 'code',        desc: '官方 API 服务商',  type: 'Anthropic', baseUrl: 'https://api.anthropic.com' },
    { id: 'google',    name: 'Gemini',    icon: 'experiment',  desc: 'Google AI',       type: 'Google',    baseUrl: 'https://generativelanguage.googleapis.com/v1beta' },
    { id: 'silicon',   name: '硅基流动',   icon: 'memory',      desc: '国内 API 聚合',   type: 'OpenAI',    baseUrl: 'https://api.siliconflow.cn/v1' },
    { id: 'aihubmix',  name: 'AiHubMix',  icon: 'hub',         desc: 'API 聚合平台',    type: 'OpenAI',    baseUrl: 'https://aihubmix.com/v1' },
    { id: 'deepseek',  name: 'DeepSeek',  icon: 'search',      desc: '深度求索',        type: 'OpenAI',    baseUrl: 'https://api.deepseek.com/v1' },
    { id: 'moonshot',  name: 'Moonshot',  icon: 'dark_mode',   desc: 'Kimi AI',         type: 'OpenAI',    baseUrl: 'https://api.moonshot.cn/v1' },
    { id: 'local',     name: '本地模型',   icon: 'computer',    desc: 'Ollama / vLLM',  type: 'Local',     baseUrl: 'http://localhost:11434/v1' },
  ],

  providerModels: {
    openai:    [
      { name: 'gpt-4o',             category: 'Omni Models',      context: '128k context', price: '$5.00 / 1M' },
      { name: 'gpt-4-turbo',        category: 'High Performance', context: '128k context', price: '$10.00 / 1M' },
      { name: 'gpt-3.5-turbo',      category: 'Cost Efficient',   context: '16k context',  price: '$0.50 / 1M' },
      { name: 'dall-e-3',           category: 'Image Generation', context: '1024×1024 hd', price: '$0.04 / img' },
      { name: 'text-embedding-3',   category: 'Vectorization',    context: '1536 dim',     price: '$0.02 / 1M' },
      { name: 'tts-1-hd',           category: 'Voice Synthesis',  context: 'High fidelity',price: '$0.03 / 1k' },
    ],
    anthropic: [
      { name: 'claude-3-5-sonnet',  category: 'Flagship Model',   context: '200k context', price: '$3.00 / 1M' },
      { name: 'claude-3-opus',      category: 'Most Capable',     context: '200k context', price: '$15.00 / 1M' },
      { name: 'claude-3-haiku',     category: 'Fast & Compact',   context: '200k context', price: '$0.25 / 1M' },
    ],
    google:    [
      { name: 'gemini-1.5-pro',     category: 'Pro Model',        context: '1M context',   price: '$3.50 / 1M' },
      { name: 'gemini-1.5-flash',   category: 'Fast Model',       context: '1M context',   price: '$0.35 / 1M' },
      { name: 'gemini-pro-vision',  category: 'Multimodal',       context: '32k context',  price: '$0.50 / 1M' },
    ],
    silicon:   [
      { name: 'Qwen2-7B-Instruct',  category: 'Open Source',      context: '32k context',  price: '¥0.35 / 1M' },
      { name: 'deepseek-v2-chat',   category: 'Open Source',      context: '128k context', price: '¥1.00 / 1M' },
      { name: 'internlm2_5-7b',     category: 'Open Source',      context: '32k context',  price: '¥0.35 / 1M' },
    ],
    aihubmix:  [
      { name: 'gpt-4o',             category: 'Relay',            context: '128k context', price: '$4.50 / 1M' },
      { name: 'claude-3-5-sonnet',  category: 'Relay',            context: '200k context', price: '$2.80 / 1M' },
    ],
    deepseek:  [
      { name: 'deepseek-chat',      category: 'Chat Model',       context: '64k context',  price: '¥1.00 / 1M' },
      { name: 'deepseek-coder',     category: 'Code Model',       context: '16k context',  price: '¥1.00 / 1M' },
    ],
    moonshot:  [
      { name: 'moonshot-v1-8k',     category: 'Standard',         context: '8k context',   price: '¥12 / 1M' },
      { name: 'moonshot-v1-32k',    category: 'Extended',         context: '32k context',  price: '¥24 / 1M' },
      { name: 'moonshot-v1-128k',   category: 'Long Context',     context: '128k context', price: '¥60 / 1M' },
    ],
    local:     [
      { name: 'llama3:8b',          category: 'Open Source',      context: '8k context',   price: 'Free' },
      { name: 'mistral:7b',         category: 'Open Source',      context: '8k context',   price: 'Free' },
      { name: 'qwen2:7b',           category: 'Open Source',      context: '8k context',   price: 'Free' },
    ],
  },

  agentCatalog: [
    { key: 'claudecode', name: 'ClaudeCode', icon: 'terminal',                 desc: 'Anthropic 编码智能体' },
    { key: 'codex',      name: 'Codex',      icon: 'code',                     desc: 'OpenAI 编码工作流' },
    { key: 'opencode',   name: 'OpenCode',   icon: 'account_tree',              desc: '开放式代码代理' },
    { key: 'openclaw',   name: 'OpenClaw',   icon: 'precision_manufacturing',   desc: '社区型多模型代理' },
    { key: 'hermes',     name: 'Hermes',     icon: 'psychology',                desc: 'Nous Research 自主智能体' },
    { key: 'grokbuild',  name: 'Grok Build', icon: 'auto_awesome',             desc: 'Grok Build 桌面 / CLI' },
    { key: 'windsurf',   name: 'Windsurf',   icon: 'cyclone',                  desc: 'Visual Programming IDE' },
    { key: 'custom',     name: '自定义',     icon: 'settings_applications',    desc: '任意自定义接入' },
  ],

  providerSvg: {
    tokennet:  `<svg viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg" style="width:22px;height:22px"><circle cx="16" cy="16" r="16" fill="#0f8f5f"/><path d="M9 11h14M13 11v10M19 11v10" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/></svg>`,

    openai:    `<svg viewBox="0 0 41 41" fill="none" xmlns="http://www.w3.org/2000/svg" style="width:22px;height:22px"><path d="M37.532 16.87a9.963 9.963 0 00-.856-8.184 10.078 10.078 0 00-10.855-4.835 9.974 9.974 0 00-7.508-3.346 10.079 10.079 0 00-9.614 6.977 9.967 9.967 0 00-6.664 4.834 10.08 10.08 0 001.24 11.817 9.965 9.965 0 00.856 8.185 10.079 10.079 0 0010.855 4.835 9.965 9.965 0 007.508 3.345 10.078 10.078 0 009.617-6.981 9.967 9.967 0 006.663-4.834 10.079 10.079 0 00-1.243-11.813zm-17.219 24.19a7.462 7.462 0 01-4.801-1.735c.061-.033.168-.091.237-.134l7.964-4.6a1.294 1.294 0 00.655-1.134V19.054l3.366 1.944a.12.12 0 01.066.092v9.299a7.505 7.505 0 01-7.487 7.671zM6.392 31.006a7.471 7.471 0 01-.894-5.023c.06.036.162.099.237.141l7.964 4.6a1.297 1.297 0 001.308 0l9.724-5.614v3.888a.12.12 0 01-.048.103L16.523 34.1a7.505 7.505 0 01-10.131-3.094zm-1.906-17.58a7.47 7.47 0 013.896-3.286c0 .068-.004.19-.004.274v9.201a1.294 1.294 0 00.654 1.132l9.723 5.614-3.366 1.944a.12.12 0 01-.114.012L7.044 23.86a7.504 7.504 0 01-2.557-10.434zm27.688 6.44l-9.724-5.615 3.367-1.943a.121.121 0 01.114-.012l8.048 4.648a7.498 7.498 0 01-1.158 13.528v-9.476a1.293 1.293 0 00-.647-1.13zm3.35-5.043a11.14 11.14 0 00-.236-.141l-7.965-4.6a1.298 1.298 0 00-1.308 0l-9.723 5.614v-3.888a.12.12 0 01.048-.103l8.161-4.713a7.505 7.505 0 0110.987 7.771l.036.06zm-21.063 6.929l-3.367-1.944a.12.12 0 01-.065-.092v-9.299a7.505 7.505 0 0112.293-5.756 6.94 6.94 0 00-.236.134l-7.965 4.6a1.294 1.294 0 00-.654 1.132l-.006 11.225zm1.829-3.943l4.33-2.501 4.332 2.5v4.999l-4.331 2.5-4.331-2.5V18.81z" fill="var(--on-surface)"/></svg>`,

    anthropic: `<svg viewBox="0 0 46 32" fill="none" xmlns="http://www.w3.org/2000/svg" style="width:26px;height:18px"><path d="M32.73 0h-6.945L38.45 32h6.945L32.73 0zM12.665 0L0 32h7.082l2.59-6.72h13.25l2.59 6.72h7.082L19.929 0h-7.264zm-.702 19.337l4.334-11.246 4.334 11.246H11.963z" fill="var(--on-surface)"/></svg>`,

    google:    `<svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" style="width:22px;height:22px"><path d="M12 11.5v3h4.3c-.2 1.1-1.3 3.3-4.3 3.3-2.6 0-4.7-2.1-4.7-4.8s2.1-4.8 4.7-4.8c1.5 0 2.5.6 3.1 1.2l2.1-2C15.8 6.5 14 5.7 12 5.7 7.8 5.7 4.4 9.1 4.4 13s3.4 7.3 7.6 7.3c4.4 0 7.3-3 7.3-7.3 0-.5 0-.9-.1-1.2H12v-.3z" fill="#4285F4"/><path d="M12 11.5v3h4.3c-.2 1.1-1.3 3.3-4.3 3.3" fill="none"/><path d="M4.4 13c0-1.5.5-2.9 1.3-4L3.5 6.8A7.5 7.5 0 002 13c0 2.4.9 4.6 2.4 6.3l2.2-2.1A4.6 4.6 0 014.4 13z" fill="#34A853"/><path d="M12 20.3c-2.1 0-3.9-1-5.1-2.5l-2.2 2.1A7.5 7.5 0 0012 22.7c1.9 0 3.7-.6 5.1-1.7l-2.1-2c-.8.5-1.9.9-3 .3z" fill="#FBBC05"/><path d="M19.3 7.6l-2.2 1.7c.5.8.9 1.7.9 2.7H12v3h7.2c.3-.9.5-1.9.5-2.8 0-1.6-.5-3.1-1.4-4.3l1-.3z" fill="#EA4335"/></svg>`,

    silicon:   `<svg viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg" style="width:22px;height:22px"><rect width="32" height="32" rx="8" fill="#6366f1"/><text x="50%" y="50%" dominant-baseline="central" text-anchor="middle" fill="white" font-family="-apple-system,sans-serif" font-size="13" font-weight="700">硅</text></svg>`,

    aihubmix:  `<svg viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg" style="width:22px;height:22px"><rect width="32" height="32" rx="8" fill="#f97316"/><circle cx="16" cy="16" r="7" stroke="white" stroke-width="2" fill="none"/><circle cx="16" cy="16" r="3" fill="white"/><line x1="16" y1="5" x2="16" y2="9" stroke="white" stroke-width="2" stroke-linecap="round"/><line x1="16" y1="23" x2="16" y2="27" stroke="white" stroke-width="2" stroke-linecap="round"/><line x1="5" y1="16" x2="9" y2="16" stroke="white" stroke-width="2" stroke-linecap="round"/><line x1="23" y1="16" x2="27" y2="16" stroke="white" stroke-width="2" stroke-linecap="round"/></svg>`,

    deepseek:  `<svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" style="width:22px;height:22px"><path d="M23.748 10.908c-.07-.07-.176-.1-.27-.07-.27.082-.54.07-.786-.046a1.65 1.65 0 01-.657-.587c-.328-.493-.316-1.1.023-1.582.14-.2.117-.47-.058-.633a11.023 11.023 0 00-3.653-2.26c-.234-.094-.503.012-.61.246-.492 1.03-1.517 1.688-2.647 1.688-.585 0-1.147-.176-1.627-.504-.785-.54-1.24-1.406-1.228-2.343 0-.246-.175-.457-.42-.492A11.116 11.116 0 0010.1.301a.48.48 0 00-.504.152C8.765 1.508 8.167 2.854 8.167 4.27c0 2.72 2.04 4.982 4.7 5.252.211.024.375.2.375.41 0 .212-.164.4-.374.423C7.78 10.85 4.4 14.522 4.4 18.994c0 2.284.903 4.44 2.543 6.073A8.641 8.641 0 0013.03 27.6c1.873 0 3.7-.61 5.17-1.72.094-.07.14-.176.14-.282a.36.36 0 00-.14-.282 5.434 5.434 0 01-2.11-4.31c0-.727.14-1.43.422-2.086a5.44 5.44 0 011.205-1.78c.82-.82 1.873-1.37 3.02-1.594.223-.047.386-.246.386-.47v-3.7c0-.094-.036-.188-.094-.27l-.28-.298z" fill="#4D6BFE"/><ellipse cx="9.14" cy="17.022" rx="1.405" ry="1.406" fill="#4D6BFE"/></svg>`,

    moonshot:  `<svg viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg" style="width:22px;height:22px"><rect width="32" height="32" rx="8" fill="#1a1a2e"/><path d="M22 10a9 9 0 01-9 12A9 9 0 1122 10z" fill="#a78bfa"/></svg>`,

    local:     `<svg viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg" style="width:22px;height:22px"><rect width="32" height="32" rx="8" fill="#64748b"/><rect x="6" y="8" width="20" height="13" rx="2" stroke="white" stroke-width="1.8" fill="none"/><path d="M11 25h10M16 21v4" stroke="white" stroke-width="1.8" stroke-linecap="round"/></svg>`,
  },

  agentSvg: {
    claudecode: `<img src="assets/icons/claudecode.png" style="width:18px;height:18px;object-fit:contain" alt="ClaudeCode">`,
    codex:      `<div class="agent-icon-codex"><svg viewBox="0 0 41 41" fill="none" xmlns="http://www.w3.org/2000/svg" style="width:16px;height:16px"><path d="M37.532 16.87a9.963 9.963 0 00-.856-8.184 10.078 10.078 0 00-10.855-4.835 9.974 9.974 0 00-7.508-3.346 10.079 10.079 0 00-9.614 6.977 9.967 9.967 0 00-6.664 4.834 10.08 10.08 0 001.24 11.817 9.965 9.965 0 00.856 8.185 10.079 10.079 0 0010.855 4.835 9.965 9.965 0 007.508 3.345 10.078 10.078 0 009.617-6.981 9.967 9.967 0 006.663-4.834 10.079 10.079 0 00-1.243-11.813zm-17.219 24.19a7.462 7.462 0 01-4.801-1.735c.061-.033.168-.091.237-.134l7.964-4.6a1.294 1.294 0 00.655-1.134V19.054l3.366 1.944a.12.12 0 01.066.092v9.299a7.505 7.505 0 01-7.487 7.671zM6.392 31.006a7.471 7.471 0 01-.894-5.023c.06.036.162.099.237.141l7.964 4.6a1.297 1.297 0 001.308 0l9.724-5.614v3.888a.12.12 0 01-.048.103L16.523 34.1a7.505 7.505 0 01-10.131-3.094zm-1.906-17.58a7.47 7.47 0 013.896-3.286c0 .068-.004.19-.004.274v9.201a1.294 1.294 0 00.654 1.132l9.723 5.614-3.366 1.944a.12.12 0 01-.114.012L7.044 23.86a7.504 7.504 0 01-2.557-10.434zm27.688 6.44l-9.724-5.615 3.367-1.943a.121.121 0 01.114-.012l8.048 4.648a7.498 7.498 0 01-1.158 13.528v-9.476a1.293 1.293 0 00-.647-1.13zm3.35-5.043a11.14 11.14 0 00-.236-.141l-7.965-4.6a1.298 1.298 0 00-1.308 0l-9.723 5.614v-3.888a.12.12 0 01.048-.103l8.161-4.713a7.505 7.505 0 0110.987 7.771l.036.06zm-21.063 6.929l-3.367-1.944a.12.12 0 01-.065-.092v-9.299a7.505 7.505 0 0112.293-5.756 6.94 6.94 0 00-.236.134l-7.965 4.6a1.294 1.294 0 00-.654 1.132l-.006 11.225zm1.829-3.943l4.33-2.501 4.332 2.5v4.999l-4.331 2.5-4.331-2.5V18.81z" fill="currentColor"/></svg></div>`,
    opencode:   `<div class="agent-icon-opencode"><svg viewBox="0 0 240 300" fill="none" xmlns="http://www.w3.org/2000/svg" style="width:12px;height:16px"><path d="M180 240H60V120H180V240Z" class="opencode-inner"/><path d="M180 60H60V240H180V60ZM240 300H0V0H240V300Z" class="opencode-outer"/></svg></div>`,
    openclaw:   `<img src="assets/icons/openclaw.png" style="width:20px;height:20px;object-fit:contain" alt="OpenClaw">`,
    hermes:     `<img src="assets/icons/hermes.png" style="width:20px;height:20px;object-fit:contain;border-radius:4px" alt="Hermes">`,
    grokbuild:  `<img src="assets/icons/cursor.png" style="width:20px;height:20px;object-fit:contain" alt="Grok Build">`,
    windsurf:   `<img src="assets/icons/windsurf.png" style="width:20px;height:20px;object-fit:contain" alt="Windsurf">`,
    custom:     `<span class="material-symbols-outlined" style="font-size:1rem">settings_applications</span>`,
  },

  _selectedProvider: null,

  openChannelConfig() {
    const overlay = document.getElementById('channelConfigOverlay');
    if (!overlay) return;
    overlay.style.display = 'flex';
    this._selectedProvider = null;
    this.renderProviderList('');
    const searchInput = document.getElementById('chProviderSearch');
    if (searchInput) {
      searchInput.oninput = () => this.renderProviderList(searchInput.value);
    }
    // auto-select first provider
    if (this.providers.length) this.selectProvider(this.providers[0].id);
  },

  closeChannelConfig() {
    const overlay = document.getElementById('channelConfigOverlay');
    if (overlay) overlay.style.display = 'none';
  },

  renderProviderList(query) {
    const list = document.getElementById('chProviderList');
    if (!list) return;
    const q = (query || '').toLowerCase();
    const filtered = this.providers.filter(
      p => p.name.toLowerCase().includes(q) || p.desc.toLowerCase().includes(q)
    );
    const connectedNames = new Set(
      (AppState.channels || []).map(ch => (ch.name || '').toLowerCase())
    );
    list.innerHTML = filtered.map(p => {
      const isConnected = connectedNames.has(p.name.toLowerCase());
      const isActive    = this._selectedProvider === p.id;
      return `
        <button class="ch-provider-item${isActive ? ' ch-provider-active' : ''}" onclick="GatewayModule.selectProvider('${p.id}')">
          <div class="ch-provider-icon">
            ${this.providerSvg[p.id] || `<span class="material-symbols-outlined">${p.icon}</span>`}
          </div>
          <div style="flex:1;text-align:left">
            <div class="ch-provider-name">${p.name}</div>
            <div class="${isConnected ? 'ch-provider-status-active' : 'ch-provider-status-inactive'}">${isConnected ? '已连接' : p.desc}</div>
          </div>
          ${isConnected ? '<div class="ch-provider-check"><span class="material-symbols-outlined">check_circle</span></div>' : ''}
        </button>`;
    }).join('');
  },

  selectProvider(id) {
    this._selectedProvider = id;
    const searchInput = document.getElementById('chProviderSearch');
    this.renderProviderList(searchInput ? searchInput.value : '');
    this.renderProviderConfig(id);
  },

  renderProviderConfig(providerId) {
    const main = document.getElementById('chConfigMain');
    if (!main) return;
    const provider = this.providers.find(p => p.id === providerId);
    if (!provider) return;

    const models = this.providerModels[providerId] || [];
    const existingChannel = (AppState.channels || []).find(ch => ch.name === provider.name);
    const storedAgentKeys = existingChannel?.agentTypes || this.agentCatalog.map(a => a.key);

    const urlOptions = [provider.baseUrl, 'https://gateway.tokennet.ai/v1']
      .map(u => `<option>${u}</option>`).join('');

    const modelCards = models.map(m => `
      <div class="ch-model-card">
        <div class="ch-model-header">
          <span class="ch-model-name">${m.name}</span>
          <span class="ch-model-dot"></span>
        </div>
        <div class="ch-model-category">${m.category}</div>
        <div class="ch-model-footer">
          <span class="ch-model-context">${m.context}</span>
          <span class="ch-model-price">${m.price}</span>
        </div>
      </div>`).join('');

    const agentCards = this.agentCatalog.map(a => {
      const checked = storedAgentKeys.includes(a.key);
      return `
        <label class="ch-agent-card ch-agent-selectable${checked ? ' ch-agent-checked' : ''}">
          <div class="ch-agent-icon">${this.agentSvg[a.key] || `<span class="material-symbols-outlined">${a.icon}</span>`}</div>
          <div style="flex:1">
            <div class="ch-agent-name">${a.name}</div>
            <div class="ch-agent-id">${a.desc}</div>
          </div>
          <input type="checkbox" class="ch-agent-check" data-agent-key="${a.key}" ${checked ? 'checked' : ''}  onchange="this.closest('.ch-agent-selectable').classList.toggle('ch-agent-checked', this.checked)">
          <span class="ch-agent-checkmark material-symbols-outlined">${checked ? 'check_circle' : 'radio_button_unchecked'}</span>
        </label>`;
    }).join('');

    main.innerHTML = `
      <div class="ch-config-glow"></div>
      <div class="ch-config-inner">

        <header class="ch-config-header">
          <div class="ch-config-provider">
            <div class="ch-config-logo">
              ${this.providerSvg[provider.id] || `<span class="material-symbols-outlined">${provider.icon}</span>`}
            </div>
            <div>
              <h1 class="ch-config-title">${provider.name} 核心配置</h1>
              <div class="ch-config-verified">
                <span class="material-symbols-outlined">verified</span>
                <span>${provider.desc}</span>
              </div>
            </div>
          </div>
          <div class="ch-balance-card ch-balance-card--compact" style="flex-direction:row;align-items:center;gap:16px;width:auto">
            <div style="flex:1;min-width:0">
              <div class="ch-balance-card-label" style="margin-bottom:4px">当前可用余额</div>
              <div class="ch-balance-amount" style="font-size:1.4rem;margin-top:0">--</div>
              <div class="ch-balance-hint" style="margin-top:2px">配置 API Key 后查询余额</div>
            </div>
            <div style="display:flex;flex-direction:column;align-items:stretch;gap:6px;flex-shrink:0">
              <button class="ch-balance-recharge" style="margin-top:0;padding:8px 20px;white-space:nowrap">立即充值</button>
              <button style="padding:6px 20px;background:none;border:1px solid rgba(109,254,156,0.2);border-radius:8px;color:var(--on-surface-variant);font-size:0.75rem;font-family:var(--font-headline);font-weight:600;cursor:pointer;white-space:nowrap" onclick="">查询余额</button>
            </div>
          </div>
        </header>

        <div class="ch-bento">
          <div class="ch-api-card">
            <div class="ch-api-card-label">
              <span class="material-symbols-outlined">dns</span>
              API 转发地址
            </div>
            <div class="ch-select-wrap">
              <select class="ch-select">${urlOptions}</select>
              <span class="material-symbols-outlined ch-select-arrow">expand_more</span>
            </div>
            <div class="ch-latency">
              <span class="ch-latency-dot"></span>
              延迟: 检测中...
            </div>
          </div>
        </div>

        <div class="ch-key-card" style="margin-bottom:24px">
          <span class="ch-key-tag">加密传输已启用</span>
          <div class="ch-key-label">
            <span class="material-symbols-outlined">key</span>
            API 密钥 (API KEY)
          </div>
          <div class="ch-key-row">
            <div class="ch-key-input-wrap">
              <input id="chConfigApiKey_${providerId}" class="ch-key-input" type="password" placeholder="输入 API 密钥 (sk-...)">
              <button class="ch-key-visibility" onclick="var i=document.getElementById('chConfigApiKey_${providerId}');i.type=i.type==='password'?'text':'password';this.querySelector('.material-symbols-outlined').textContent=i.type==='password'?'visibility':'visibility_off'">
                <span class="material-symbols-outlined">visibility</span>
              </button>
            </div>
            <button class="ch-key-test-btn">
              <span class="material-symbols-outlined">sync_alt</span>
              检测
            </button>
          </div>
          <p class="ch-key-hint">安全提示：请勿将 API Key 泄露给他人。TokenNet 采用端到端加密技术保护您的私密信息。</p>
        </div>

        <div class="ch-section-card" style="margin-bottom:24px">
          <div class="ch-section-header">
            <div class="ch-section-title-row">
              <span class="material-symbols-outlined">inventory_2</span>
              <span class="ch-section-title">套餐类型</span>
            </div>
          </div>
          <div class="acct-plan-grid" style="margin-top:16px">
            ${[
              { key:'api',        name:'API 套餐',        icon:'api',               desc:'使用 API Key 直接调用，按量计费，余额实时生效', note: null },
              { key:'codingplan', name:'CodingPlan 套餐',  icon:'workspace_premium', desc:'订阅制套餐，自动检测额度余额与套餐刷新时间，余额不足时提前预警', note:'将自动监控额度余额、套餐到期与刷新时间，并在关键节点推送提醒' },
              { key:'trial',      name:'试用套餐',         icon:'experiment',        desc:'免费试用配额，适合测试接入与功能验证，额度有限', note: null },
            ].map((pt, i) => {
              const active = i === 0;
              return `
                <div class="acct-plan-card${active ? ' acct-plan-active' : ''}" onclick="this.closest('.acct-plan-grid').querySelectorAll('.acct-plan-card').forEach(c=>{c.classList.remove('acct-plan-active');c.querySelector('.acct-plan-radio .material-symbols-outlined').textContent='radio_button_unchecked';});this.classList.add('acct-plan-active');this.querySelector('.acct-plan-radio .material-symbols-outlined').textContent='radio_button_checked';">
                  <div class="acct-plan-card-top">
                    <div class="acct-plan-icon"><span class="material-symbols-outlined">${pt.icon}</span></div>
                    <div class="acct-plan-radio"><span class="material-symbols-outlined">${active ? 'radio_button_checked' : 'radio_button_unchecked'}</span></div>
                  </div>
                  <div class="acct-plan-name">${pt.name}</div>
                  <div class="acct-plan-desc">${pt.desc}</div>
                  ${pt.note ? `<div class="acct-plan-note"><span class="material-symbols-outlined">info</span>${pt.note}</div>` : ''}
                </div>`;
            }).join('')}
          </div>
        </div>

        <div class="ch-models-section">
          <div class="ch-models-header">
            <div class="ch-models-title-row">
              <span class="ch-models-title">已启用模型</span>
              <span class="ch-models-badge">${models.length} 个模型在线</span>
            </div>
            <div class="ch-models-actions">
              <button class="ch-models-manage-btn"><span class="material-symbols-outlined">settings</span>管理</button>
              <button class="ch-models-add-btn"><span class="material-symbols-outlined">add</span>添加</button>
            </div>
          </div>
          <div class="ch-model-grid">${modelCards}</div>
        </div>

        <div class="ch-section-card">
          <div class="ch-section-header">
            <div class="ch-section-title-row">
              <span class="material-symbols-outlined">smart_toy</span>
              <span class="ch-section-title">适用智能体配置</span>
            </div>
            <button class="ch-edit-btn" onclick="GatewayModule.toggleAllAgents()">
              <span class="material-symbols-outlined">select_all</span>全选 / 取消
            </button>
          </div>
          <div class="ch-agents-grid">${agentCards}</div>
        </div>

        <div class="ch-section-card">
          <div class="ch-section-header" style="margin-bottom:0">
            <div class="ch-section-title-row">
              <span class="material-symbols-outlined">verified_user</span>
              <span class="ch-section-title">执行策略</span>
            </div>
          </div>
          <div class="ch-policy-section" style="margin-top:32px">
            <div>
              <div class="ch-qps-header">
                <span class="ch-qps-label">QPS 限制 (每秒请求数)</span>
                <span class="ch-qps-badge">120 QPS</span>
              </div>
              <div class="ch-qps-slider-wrap">
                <div class="ch-qps-track"><div class="ch-qps-fill"></div></div>
                <div class="ch-qps-thumb"></div>
                <div class="ch-qps-limits"><span>MIN: 1</span><span>MAX: 500</span></div>
              </div>
            </div>
            <div class="ch-toggles-grid">
              <div class="ch-toggle-card">
                <div>
                  <div class="ch-toggle-card-label">反封禁频率抖动</div>
                  <div class="ch-toggle-card-desc">模拟人类访问模式，降低封号风险</div>
                </div>
                <label class="ch-toggle"><input type="checkbox" checked><span class="ch-toggle-slider"></span></label>
              </div>
              <div class="ch-toggle-card">
                <div>
                  <div class="ch-toggle-card-label">隐身模式</div>
                  <div class="ch-toggle-card-desc">自动剥离所有元数据识别特征</div>
                </div>
                <label class="ch-toggle"><input type="checkbox" checked><span class="ch-toggle-slider"></span></label>
              </div>
            </div>
          </div>
        </div>

      </div>

      <div class="ch-config-footer">
        <button class="ch-btn-reset">重置更改</button>
        <button class="ch-btn-save" onclick="GatewayModule.saveFromConfig('${providerId}')">应用配置</button>
      </div>`;
  },

  toggleAllAgents() {
    const checks = document.querySelectorAll('.ch-agent-check');
    const allChecked = Array.from(checks).every(c => c.checked);
    checks.forEach(c => {
      c.checked = !allChecked;
      const card = c.closest('.ch-agent-selectable');
      const icon = card?.querySelector('.ch-agent-checkmark');
      if (card) card.classList.toggle('ch-agent-checked', !allChecked);
      if (icon) icon.textContent = !allChecked ? 'check_circle' : 'radio_button_unchecked';
    });
  },

  openAcctConfig() {
    if (window.AccountModule) AccountModule.openPage();
  },

  saveFromConfig(providerId) {
    const provider = this.providers.find(p => p.id === providerId);
    if (!provider) return;
    const keyInput = document.getElementById('chConfigApiKey_' + providerId);
    const agentChecks = document.querySelectorAll('.ch-agent-check');
    const agentTypes = Array.from(agentChecks)
      .filter(cb => cb.checked)
      .map(cb => cb.dataset.agentKey);

    const existing = (AppState.channels || []).find(ch => ch.name === provider.name);
    const channelData = {
      id:          existing?.id ?? Date.now(),
      name:        provider.name,
      vendorType:  provider.type,
      vendor_type: provider.type,
      weight:      existing?.weight ?? 10,
      qps:         existing?.qps    ?? 120,
      status:      'ACTIVE',
      models:      (this.providerModels[providerId] || []).map(m => m.name),
      agentTypes,
      createdAt:   existing?.createdAt ?? new Date().toISOString(),
      updatedAt:   new Date().toISOString(),
    };
    AppState.channels = (AppState.channels || []).filter(ch => ch.name !== provider.name);
    AppState.channels.push(channelData);
    this.persistChannels();
    this.closeChannelConfig();
    this.renderChannels();
    if (window.AgentsModule) {
      const activeEngine = document.querySelector('.engine-card-item.active');
      const engineKey = activeEngine?.dataset.engine || 'claudecode';
      AgentsModule.renderModelPool(engineKey);
    }
    console.log('[Gateway] Saved from config overlay:', provider.name, 'id:', channelData.id);
  }
};

window.GatewayModule = GatewayModule;
