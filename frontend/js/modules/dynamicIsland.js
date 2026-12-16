// ============================================================
// Mac 灵动岛模块 - Dynamic Island
// ============================================================

class DynamicIsland {
  constructor() {
    this.island = null;
    this.isExpanded = false;
    this.config = {
      enabled: true,
      showQuota: true,
      showNetwork: true,
      showAgents: true,
      compactMode: false
    };
    this.quotaData = { used: 0, limit: 0, percentage: 0 };
    this.networkData = { status: 'online', latency: 0, channels: 0 };
    this.agentsData = { running: [], idle: [], total: 0 };
    this.agentsListVisible = false;
    this.init();
  }

  init() {
    this.island = document.getElementById('macDynamicIsland');
    if (!this.island) return;

    this.loadConfig();
    this.bindEvents();
    this.updateDisplay();
    this.startMonitoring();
    console.log('[DynamicIsland] Initialized successfully!');
  }

  loadConfig() {
    const saved = localStorage.getItem('dynamicIsland_config');
    if (saved) {
      this.config = { ...this.config, ...JSON.parse(saved) };
    }
    this.applyConfig();
  }

  saveConfig() {
    localStorage.setItem('dynamicIsland_config', JSON.stringify(this.config));
  }

  applyConfig() {
    if (!this.island) return;
    
    // 显示/隐藏灵动岛
    this.island.style.display = this.config.enabled ? 'flex' : 'none';
    
    // 显示/隐藏各个组件
    const quotaEl = document.getElementById('islandQuota');
    const agentsEl = document.getElementById('islandAgents');
    const networkEl = document.getElementById('islandNetwork');
    
    if (quotaEl) quotaEl.style.display = this.config.showQuota ? 'flex' : 'none';
    if (agentsEl) agentsEl.style.display = this.config.showAgents ? 'flex' : 'none';
    if (networkEl) networkEl.style.display = this.config.showNetwork ? 'flex' : 'none';
  }

  bindEvents() {
    // 点击展开/收起
    this.island.addEventListener('click', (e) => {
      // 如果点击的是按钮，不触发展开/收起
      if (e.target.closest('.island-action-btn')) return;
      this.toggleExpanded();
    });

    // 快速设置按钮
    const quickSettingsBtn = document.getElementById('islandQuickSettings');
    if (quickSettingsBtn) {
      quickSettingsBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.openQuickSettings();
      });
    }

    // 智能体列表切换
    const agentsSummary = document.getElementById('agentsSummary');
    if (agentsSummary) {
      agentsSummary.addEventListener('click', (e) => {
        e.stopPropagation();
        this.toggleAgentsList();
      });
    }

    // 鼠标悬停效果
    this.island.addEventListener('mouseenter', () => {
      if (!this.isExpanded) {
        this.showActivity();
      }
    });

    this.island.addEventListener('mouseleave', () => {
      if (!this.isExpanded) {
        this.hideActivity();
      }
    });

    // 键盘快捷键
    document.addEventListener('keydown', (e) => {
      // Cmd/Ctrl + Shift + D 切换灵动岛
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key === 'D') {
        e.preventDefault();
        this.toggleExpanded();
      }
    });
  }

  toggleExpanded() {
    this.isExpanded = !this.isExpanded;
    if (this.isExpanded) {
      this.island.classList.add('expanded');
      this.showDetailedStatus();
    } else {
      this.island.classList.remove('expanded');
      this.hideDetailedStatus();
    }
  }

  updateQuota(used, limit) {
    this.quotaData = { used, limit, percentage: limit > 0 ? (used / limit) * 100 : 0 };
    this.updateQuotaDisplay();
  }

  updateNetwork(status, latency = 0, channels = 0) {
    this.networkData = { status, latency, channels };
    this.updateNetworkDisplay();
  }

  updateQuotaDisplay() {
    const quotaIndicator = document.getElementById('quotaIndicator');
    const quotaIcon = document.getElementById('quotaIcon');
    const quotaText = document.getElementById('quotaText');

    if (!quotaIndicator || !quotaIcon || !quotaText) return;

    const { used, limit, percentage } = this.quotaData;
    
    // 确定额度状态
    let status = 'good';
    let icon = 'account_balance_wallet';
    
    if (limit > 0) {
      if (percentage >= 90) {
        status = 'danger';
        icon = 'warning';
      } else if (percentage >= 70) {
        status = 'warning';
        icon = 'account_balance_wallet';
      }
    }

    // 更新样式和图标
    quotaIndicator.className = `quota-indicator ${status}`;
    quotaIcon.textContent = icon;

    // 更新文本
    if (limit === 0) {
      quotaText.textContent = '无限';
    } else if (this.config.compactMode) {
      quotaText.textContent = `${Math.round(percentage)}%`;
    } else {
      quotaText.textContent = `${used.toLocaleString()}/${limit.toLocaleString()}`;
    }

    // 如果额度危险，显示活动指示器
    if (status === 'danger') {
      this.showActivity();
    }
  }

  updateNetworkDisplay() {
    const networkIndicator = document.getElementById('networkIndicator');
    const networkIcon = document.getElementById('networkIcon');
    const networkText = document.getElementById('networkText');

    if (!networkIndicator || !networkIcon || !networkText) return;

    const { status, latency, channels } = this.networkData;
    
    // 更新样式和图标
    networkIndicator.className = `network-indicator ${status}`;
    
    const iconMap = {
      online: 'wifi',
      offline: 'wifi_off',
      connecting: 'sync',
      poor: 'wifi_1_bar'
    };
    networkIcon.textContent = iconMap[status] || 'wifi';

    // 更新文本
    let text = '';
    if (status === 'offline') {
      text = '离线';
    } else if (status === 'connecting') {
      text = '连接中';
    } else if (status === 'poor') {
      text = '网络差';
    } else {
      if (this.config.compactMode) {
        text = `${channels}CH`;
      } else {
        text = `${channels}渠道 ${latency}ms`;
      }
    }
    
    networkText.textContent = text;

    // 如果网络有问题，显示活动指示器
    if (status === 'offline' || status === 'connecting') {
      this.showActivity();
    }
  }

  updateDisplay() {
    this.updateQuotaDisplay();
    this.updateAgentsDisplay();
    this.updateNetworkDisplay();
  }

  updateAgents(runningAgents = [], idleAgents = []) {
    this.agentsData = {
      running: runningAgents,
      idle: idleAgents,
      total: runningAgents.length + idleAgents.length
    };
    this.updateAgentsDisplay();
  }

  updateAgentsDisplay() {
    const agentsIndicator = document.getElementById('agentsIndicator');
    const agentsIcon = document.getElementById('agentsIcon');
    const agentsText = document.getElementById('agentsText');

    if (!agentsIndicator || !agentsIcon || !agentsText) return;

    const { running, idle, total } = this.agentsData;
    
    // 更新指示器状态
    if (running.length > 0) {
      agentsIndicator.className = 'agents-indicator active';
      agentsIcon.textContent = 'smart_toy';
    } else if (total > 0) {
      agentsIndicator.className = 'agents-indicator inactive';
      agentsIcon.textContent = 'smart_toy';
    } else {
      agentsIndicator.className = 'agents-indicator inactive';
      agentsIcon.textContent = 'smart_toy';
    }

    // 更新文本
    if (this.config.compactMode) {
      agentsText.textContent = total > 0 ? `${total}AI` : '0AI';
    } else {
      const runningText = running.length > 0 ? `${running.length}运行中` : '';
      const idleText = idle.length > 0 ? `${idle.length}空闲` : '';
      const separator = runningText && idleText ? ', ' : '';
      agentsText.textContent = total > 0 ? `${runningText}${separator}${idleText}` : '无智能体';
    }

    // 如果有运行中的智能体，显示活动指示器
    if (running.length > 0) {
      this.showActivity();
    }
  }

  toggleAgentsList() {
    this.agentsListVisible = !this.agentsListVisible;
    const agentsList = document.getElementById('agentsList');
    
    if (this.agentsListVisible) {
      this.showAgentsList();
    } else {
      this.hideAgentsList();
    }
  }

  showAgentsList() {
    const agentsList = document.getElementById('agentsList');
    if (!agentsList) return;

    const { running, idle } = this.agentsData;
    const allAgents = [...running, ...idle];
    
    if (allAgents.length === 0) {
      agentsList.innerHTML = '<div class="agent-item">暂无智能体</div>';
    } else {
      agentsList.innerHTML = allAgents.map(agent => {
        const isRunning = running.includes(agent);
        const status = isRunning ? '运行中' : '空闲';
        const statusClass = isRunning ? 'running' : 'idle';
        
        return `
          <div class="agent-item">
            <div class="agent-item-icon ${statusClass}">
              <span class="material-symbols-outlined">
                ${isRunning ? 'play_arrow' : 'pause'}
              </span>
            </div>
            <div class="agent-item-info">
              <div class="agent-item-name">${agent.name || '未知智能体'}</div>
              <div class="agent-item-status">${status}</div>
            </div>
            <div class="agent-item-count">${agent.requests || 0}</div>
          </div>
        `;
      }).join('');
    }

    agentsList.style.display = 'block';
    
    // 点击外部关闭列表
    setTimeout(() => {
      const closeHandler = (e) => {
        if (!this.island.contains(e.target)) {
          this.hideAgentsList();
          document.removeEventListener('click', closeHandler);
        }
      };
      document.addEventListener('click', closeHandler);
    }, 100);
  }

  hideAgentsList() {
    const agentsList = document.getElementById('agentsList');
    if (agentsList) {
      agentsList.style.display = 'none';
    }
    this.agentsListVisible = false;
  }

  showActivity() {
    const activityDots = document.querySelector('.activity-dots');
    if (activityDots) {
      activityDots.classList.add('active');
    }
  }

  hideActivity() {
    const activityDots = document.querySelector('.activity-dots');
    if (activityDots) {
      activityDots.classList.remove('active');
    }
  }

  showDetailedStatus() {
    // 展开时显示详细状态信息
    const statusText = document.getElementById('statusText');
    if (statusText && this.statusHistory.length > 0) {
      const latest = this.statusHistory[this.statusHistory.length - 1];
      const time = new Date(latest.timestamp).toLocaleTimeString('zh-CN', {
        hour: '2-digit',
        minute: '2-digit'
      });
      statusText.textContent = `${latest.text} (${time})`;
    }
  }

  hideDetailedStatus() {
    // 收起时恢复简洁状态
    const statusText = document.getElementById('statusText');
    if (statusText && this.statusHistory.length > 0) {
      const latest = this.statusHistory[this.statusHistory.length - 1];
      statusText.textContent = latest.text;
    }
  }

  openQuickSettings() {
    // 打开快速设置面板
    if (window.SettingsModule) {
      window.SettingsModule.showQuickSettings();
    } else {
      // 如果没有设置模块，显示简单的设置菜单
      this.showSettingsMenu();
    }
  }

  showSettingsMenu() {
    // 创建简单的设置菜单
    const menu = document.createElement('div');
    menu.className = 'island-settings-menu';
    menu.innerHTML = `
      <div class="island-menu-item" data-action="theme">
        <span class="material-symbols-outlined">palette</span>
        <span>切换主题</span>
      </div>
      <div class="island-menu-item" data-action="notifications">
        <span class="material-symbols-outlined">notifications</span>
        <span>通知设置</span>
      </div>
      <div class="island-menu-item" data-action="about">
        <span class="material-symbols-outlined">info</span>
        <span>关于 TokenNet</span>
      </div>
    `;

    // 添加样式
    menu.style.cssText = `
      position: absolute;
      top: calc(100% + 8px);
      right: 0;
      background: var(--surface-container-high);
      border: 1px solid var(--outline-variant);
      border-radius: 8px;
      padding: 6px 0;
      min-width: 160px;
      box-shadow: var(--shadow-panel);
      z-index: 10001;
      animation: islandMenuIn 0.2s ease;
    `;

    // 添加菜单项样式
    const style = document.createElement('style');
    style.textContent = `
      @keyframes islandMenuIn {
        from { opacity: 0; transform: scale(0.95) translateY(-4px); }
        to { opacity: 1; transform: scale(1) translateY(0); }
      }
      .island-menu-item {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 8px 12px;
        font-size: 0.75rem;
        color: var(--on-surface);
        cursor: pointer;
        transition: background 0.15s ease;
      }
      .island-menu-item:hover {
        background: var(--surface-container);
      }
      .island-menu-item .material-symbols-outlined {
        font-size: 16px;
        color: var(--primary);
      }
    `;
    document.head.appendChild(style);

    // 绑定事件
    menu.querySelectorAll('.island-menu-item').forEach(item => {
      item.addEventListener('click', (e) => {
        const action = e.currentTarget.dataset.action;
        this.handleMenuAction(action);
        this.closeSettingsMenu();
      });
    });

    // 添加到页面
    this.island.appendChild(menu);

    // 点击外部关闭
    const closeHandler = (e) => {
      if (!this.island.contains(e.target)) {
        this.closeSettingsMenu();
        document.removeEventListener('click', closeHandler);
      }
    };
    setTimeout(() => {
      document.addEventListener('click', closeHandler);
    }, 100);
  }

  closeSettingsMenu() {
    const menu = this.island.querySelector('.island-settings-menu');
    if (menu) {
      menu.remove();
    }
  }

  handleMenuAction(action) {
    switch (action) {
      case 'theme':
        this.toggleTheme();
        break;
      case 'notifications':
        if (window.notificationPopup) {
          window.notificationPopup.show({
            title: '通知设置',
            message: '通知设置功能正在开发中...',
            type: 'info',
            primaryText: '确定'
          });
        }
        break;
      case 'about':
        if (window.notificationPopup) {
          window.notificationPopup.show({
            title: '关于 TokenNet',
            message: 'TokenNet v1.0.0\n一个现代化的AI网关管理系统',
            type: 'info',
            primaryText: '确定'
          });
        }
        break;
    }
  }

  toggleTheme() {
    const body = document.body;
    const currentTheme = body.classList.contains('theme-light') ? 'light' : 'dark';
    const newTheme = currentTheme === 'light' ? 'dark' : 'light';
    
    body.classList.remove(`theme-${currentTheme}`);
    body.classList.add(`theme-${newTheme}`);
    localStorage.setItem('theme', newTheme);

    // 更新灵动岛状态
    this.updateStatus('online', newTheme === 'light' ? '浅色模式' : '深色模式');
  }

  startMonitoring() {
    // 定期检查额度状态
    setInterval(() => {
      this.checkQuotaStatus();
    }, 10000); // 每10秒检查一次额度

    // 定期检查网络状态
    setInterval(() => {
      this.checkNetworkStatus();
    }, 5000); // 每5秒检查一次网络

    // 定期检查智能体状态
    setInterval(() => {
      this.checkAgentsStatus();
    }, 3000); // 每3秒检查一次智能体

    // 立即检查一次
    this.checkQuotaStatus();
    this.checkNetworkStatus();
    this.checkAgentsStatus();
  }

  checkQuotaStatus() {
    try {
      // 从AppState获取渠道数据
      const channels = AppState.channels || [];
      let totalUsed = 0;
      let totalLimit = 0;
      let activeChannels = 0;

      channels.forEach(channel => {
        if (channel.status === 'ACTIVE') {
          activeChannels++;
          totalUsed += channel.quotaUsed || 0;
          totalLimit += channel.quotaLimit || 0;
        }
      });

      this.updateQuota(totalUsed, totalLimit);
    } catch (error) {
      console.error('[DynamicIsland] Quota status check failed:', error);
    }
  }

  checkNetworkStatus() {
    try {
      // 检查基本网络连接
      const isOnline = navigator.onLine;
      if (!isOnline) {
        this.updateNetwork('offline', 0, 0);
        return;
      }

      // 检查API渠道状态
      const channels = AppState.channels || [];
      const activeChannels = channels.filter(ch => ch.status === 'ACTIVE');
      
      if (activeChannels.length === 0) {
        this.updateNetwork('poor', 0, 0);
      } else {
        // 模拟延迟检测（实际应用中可以ping API）
        const avgLatency = Math.floor(Math.random() * 100) + 50; // 50-150ms
        this.updateNetwork('online', avgLatency, activeChannels.length);
      }
    } catch (error) {
      console.error('[DynamicIsland] Network status check failed:', error);
      this.updateNetwork('poor', 0, 0);
    }
  }

  checkAgentsStatus() {
    try {
      // 从AppState获取智能体数据
      const agents = AppState.agents || [];
      
      // 模拟智能体状态（实际应用中应该从真实的智能体状态获取）
      const runningAgents = agents.filter(agent => {
        // 模拟运行状态判断逻辑
        return agent.status === 'running' || agent.enabled === true;
      }).map(agent => ({
        ...agent,
        requests: Math.floor(Math.random() * 100) // 模拟请求数
      }));

      const idleAgents = agents.filter(agent => {
        return agent.status !== 'running' && agent.enabled !== true;
      }).map(agent => ({
        ...agent,
        requests: Math.floor(Math.random() * 50) // 模拟请求数
      }));

      this.updateAgents(runningAgents, idleAgents);
    } catch (error) {
      console.error('[DynamicIsland] Agents status check failed:', error);
    }
  }

  // 公共方法：显示临时消息
  showTemporaryMessage(message, duration = 3000) {
    const originalText = document.getElementById('statusText').textContent;
    this.updateStatus('busy', message);
    
    setTimeout(() => {
      this.updateStatus(this.currentStatus, originalText);
    }, duration);
  }

  // 公共方法：显示进度
  showProgress(message, progress) {
    this.updateStatus('connecting', `${message} ${progress}%`);
    this.showActivity();
  }

  // 公共方法：隐藏进度
  hideProgress() {
    this.hideActivity();
    this.checkSystemStatus();
  }
}

// 导出模块
window.DynamicIsland = DynamicIsland;

// 初始化
document.addEventListener('DOMContentLoaded', () => {
  window.dynamicIsland = new DynamicIsland();
});
