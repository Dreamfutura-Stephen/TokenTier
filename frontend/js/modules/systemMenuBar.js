// ============================================================
// 系统菜单栏模块 - macOS 顶部菜单栏智能体显示
// ============================================================

class SystemMenuBar {
  constructor() {
    this.isEnabled = false;
    this.config = {
      enabled: true,
      showAgents: true,
      showQuota: true,
      showNetwork: true,
      compactMode: false,
      position: 'right' // 'left' or 'right'
    };
    this.agentsData = { running: [], idle: [], total: 0 };
    this.quotaData = { used: 0, limit: 0, percentage: 0 };
    this.networkData = { status: 'online', latency: 0, channels: 0 };
    this.updateInterval = null;
    this.init();
  }

  init() {
    this.loadConfig();
    this.checkTauriSupport();
    
    if (this.isEnabled && window.__TAURI__) {
      this.setupSystemTray();
      this.startMonitoring();
      console.log('[SystemMenuBar] Initialized successfully!');
    }
  }

  loadConfig() {
    const saved = localStorage.getItem('systemMenuBar_config');
    if (saved) {
      this.config = { ...this.config, ...JSON.parse(saved) };
    }
    this.isEnabled = this.config.enabled !== false;
    console.log('[SystemMenuBar] Config loaded:', this.config, 'Enabled:', this.isEnabled);
  }

  saveConfig() {
    localStorage.setItem('systemMenuBar_config', JSON.stringify(this.config));
  }

  checkTauriSupport() {
    console.log('[SystemMenuBar] Checking Tauri support...');
    if (!window.__TAURI__) {
      console.warn('[SystemMenuBar] Tauri not available, system menu bar disabled');
      this.isEnabled = false;
      return;
    }

    console.log('[SystemMenuBar] Tauri available, checking system tray...');
    // 检查是否支持系统托盘
    const { Tray } = window.__TAURI__;
    if (!Tray) {
      console.warn('[SystemMenuBar] System tray not supported');
      this.isEnabled = false;
      return;
    }
    
    console.log('[SystemMenuBar] System tray supported');
  }

  async setupSystemTray() {
    try {
      console.log('[SystemMenuBar] Setting up system tray...');
      console.log('[SystemMenuBar] __TAURI__ object:', window.__TAURI__);
      
      // 尝试不同的API调用方式
      let Tray;
      if (window.__TAURI__.Tray) {
        Tray = window.__TAURI__.Tray;
      } else if (window.__TAURI__.core && window.__TAURI__.core.Tray) {
        Tray = window.__TAURI__.core.Tray;
      } else {
        console.error('[SystemMenuBar] Tray API not found in __TAURI__');
        console.log('[SystemMenuBar] Available __TAURI__ properties:', Object.keys(window.__TAURI__));
        this.isEnabled = false;
        return;
      }
      
      console.log('[SystemMenuBar] Tray API found:', Tray);
      
      // 创建系统托盘图标
      console.log('[SystemMenuBar] Creating tray with icon: icons/icon.png');
      this.tray = new Tray('icons/icon.png');
      console.log('[SystemMenuBar] Tray created successfully:', this.tray);
      
      // 设置托盘标题 - 模拟灵动岛效果
      this.updateTrayTitle();
      
      // 设置托盘菜单
      this.updateTrayMenu();
      
      // 设置托盘点击事件 - 左键显示快速信息，右键显示菜单
      if (this.tray.on) {
        this.tray.on('click', () => {
          this.showQuickInfo();
        });
        
        this.tray.on('right-click', () => {
          this.showMainWindow();
        });
      }
      
      console.log('[SystemMenuBar] System tray setup completed');
      
    } catch (error) {
      console.error('[SystemMenuBar] Failed to setup system tray:', error);
      console.error('[SystemMenuBar] Error stack:', error.stack);
      this.isEnabled = false;
    }
  }

  updateTrayMenu() {
    if (!this.tray) return;

    try {
      const { MenuItem } = window.__TAURI__;
      
      // 构建菜单项
      const menuItems = [];
      
      // 主标题
      menuItems.push(new MenuItem({
        label: 'TokenNet',
        enabled: false
      }));
      
      menuItems.push(new MenuItem({ type: 'separator' }));
      
      // 智能体状态
      if (this.config.showAgents) {
        const { running, idle, total } = this.agentsData;
        const agentStatus = total > 0 
          ? `${running.length} 运行中, ${idle.length} 空闲`
          : '无智能体';
        
        menuItems.push(new MenuItem({
          label: `🤖 智能体: ${agentStatus}`,
          enabled: false
        }));
      }
      
      // 套餐额度
      if (this.config.showQuota) {
        const { used, limit } = this.quotaData;
        const quotaText = limit > 0 
          ? `${used.toLocaleString()}/${limit.toLocaleString()}`
          : '无限';
        
        menuItems.push(new MenuItem({
          label: `💰 额度: ${quotaText}`,
          enabled: false
        }));
      }
      
      // 网络状态
      if (this.config.showNetwork) {
        const { status, channels } = this.networkData;
        const statusText = status === 'online' 
          ? `${channels} 渠道`
          : status === 'offline' 
          ? '离线'
          : '连接中';
        
        menuItems.push(new MenuItem({
          label: `🌐 网络: ${statusText}`,
          enabled: false
        }));
      }
      
      menuItems.push(new MenuItem({ type: 'separator' }));
      
      // 操作菜单
      menuItems.push(new MenuItem({
        label: '显示主窗口',
        click: () => this.showMainWindow()
      }));
      
      menuItems.push(new MenuItem({
        label: '刷新状态',
        click: () => this.updateAllStatus()
      }));
      
      menuItems.push(new MenuItem({ type: 'separator' }));
      
      menuItems.push(new MenuItem({
        label: '退出',
        click: () => this.quitApp()
      }));
      
      // 设置菜单
      this.tray.setMenu(menuItems);
      
    } catch (error) {
      console.error('[SystemMenuBar] Failed to update tray menu:', error);
    }
  }

  updateTrayTitle() {
    if (!this.tray) return;

    try {
      // 构建托盘标题（类似macOS顶部菜单栏的显示）
      let title = '';
      
      if (this.config.showAgents) {
        const { running, total } = this.agentsData;
        if (running.length > 0) {
          title += `${running.length}🤖 `;
        }
      }
      
      if (this.config.showQuota) {
        const { percentage } = this.quotaData;
        if (percentage > 0) {
          title += `${Math.round(percentage)}% `;
        }
      }
      
      if (this.config.showNetwork) {
        const { status } = this.networkData;
        if (status === 'online') {
          title += '🌐 ';
        } else if (status === 'offline') {
          title += '❌ ';
        }
      }
      
      this.tray.setTitle(title.trim());
      
    } catch (error) {
      console.error('[SystemMenuBar] Failed to update tray title:', error);
    }
  }

  async showQuickInfo() {
    try {
      // 显示快速信息通知，模拟灵动岛的展开效果
      const { running, idle, total } = this.agentsData;
      const { used, limit, percentage } = this.quotaData;
      const { status, channels } = this.networkData;
      
      let message = '';
      
      if (this.config.showAgents && total > 0) {
        message += `🤖 智能体: ${running.length} 运行中, ${idle.length} 空闲\n`;
      }
      
      if (this.config.showQuota && limit > 0) {
        message += `💰 额度: ${used.toLocaleString()}/${limit.toLocaleString()} (${Math.round(percentage)}%)\n`;
      }
      
      if (this.config.showNetwork) {
        const statusText = status === 'online' ? `${channels} 渠道在线` : 
                          status === 'offline' ? '离线' : '连接中';
        message += `🌐 网络: ${statusText}`;
      }
      
      if (message) {
        await this.showNotification('TokenNet 状态', message.trim());
      }
      
    } catch (error) {
      console.error('[SystemMenuBar] Failed to show quick info:', error);
    }
  }

  startMonitoring() {
    // 立即更新一次
    this.updateAllStatus();
    
    // 定期更新状态
    this.updateInterval = setInterval(() => {
      this.updateAllStatus();
    }, 5000); // 每5秒更新一次
  }

  stopMonitoring() {
    if (this.updateInterval) {
      clearInterval(this.updateInterval);
      this.updateInterval = null;
    }
  }

  updateAllStatus() {
    this.checkAgentsStatus();
    this.checkQuotaStatus();
    this.checkNetworkStatus();
    
    // 更新托盘显示
    this.updateTrayMenu();
    this.updateTrayTitle();
  }

  checkAgentsStatus() {
    try {
      // 从AppState获取智能体数据
      const agents = AppState.agents || [];
      
      // 模拟智能体状态（实际应用中应该从真实的智能体状态获取）
      const runningAgents = agents.filter(agent => {
        return agent.status === 'running' || agent.enabled === true;
      }).map(agent => ({
        ...agent,
        requests: Math.floor(Math.random() * 100)
      }));

      const idleAgents = agents.filter(agent => {
        return agent.status !== 'running' && agent.enabled !== true;
      }).map(agent => ({
        ...agent,
        requests: Math.floor(Math.random() * 50)
      }));

      this.agentsData = {
        running: runningAgents,
        idle: idleAgents,
        total: runningAgents.length + idleAgents.length
      };
      
    } catch (error) {
      console.error('[SystemMenuBar] Agents status check failed:', error);
    }
  }

  checkQuotaStatus() {
    try {
      // 从AppState获取渠道数据
      const channels = AppState.channels || [];
      let totalUsed = 0;
      let totalLimit = 0;
      
      channels.forEach(channel => {
        if (channel.status === 'ACTIVE') {
          totalUsed += channel.quotaUsed || 0;
          totalLimit += channel.quotaLimit || 0;
        }
      });
      
      this.quotaData = {
        used: totalUsed,
        limit: totalLimit,
        percentage: totalLimit > 0 ? (totalUsed / totalLimit) * 100 : 0
      };
      
    } catch (error) {
      console.error('[SystemMenuBar] Quota status check failed:', error);
    }
  }

  checkNetworkStatus() {
    try {
      // 检查基本网络连接
      const isOnline = navigator.onLine;
      if (!isOnline) {
        this.networkData = { status: 'offline', latency: 0, channels: 0 };
        return;
      }

      // 检查API渠道状态
      const channels = AppState.channels || [];
      const activeChannels = channels.filter(ch => ch.status === 'ACTIVE');
      
      if (activeChannels.length === 0) {
        this.networkData = { status: 'poor', latency: 0, channels: 0 };
      } else {
        const avgLatency = Math.floor(Math.random() * 100) + 50;
        this.networkData = { 
          status: 'online', 
          latency: avgLatency, 
          channels: activeChannels.length 
        };
      }
      
    } catch (error) {
      console.error('[SystemMenuBar] Network status check failed:', error);
      this.networkData = { status: 'poor', latency: 0, channels: 0 };
    }
  }

  async showMainWindow() {
    try {
      const { appWindow } = window.__TAURI__.window;
      await appWindow.show();
      await appWindow.setFocus();
      await appWindow.unminimize();
    } catch (error) {
      console.error('[SystemMenuBar] Failed to show main window:', error);
    }
  }

  async quitApp() {
    try {
      const { app } = window.__TAURI__;
      await app.exit();
    } catch (error) {
      console.error('[SystemMenuBar] Failed to quit app:', error);
    }
  }

  // 公共方法：更新配置
  updateConfig(newConfig) {
    this.config = { ...this.config, ...newConfig };
    this.saveConfig();
    
    if (this.config.enabled && !this.isEnabled) {
      this.isEnabled = true;
      this.checkTauriSupport();
      if (this.isEnabled) {
        this.setupSystemTray();
        this.startMonitoring();
      }
    } else if (!this.config.enabled && this.isEnabled) {
      this.isEnabled = false;
      this.stopMonitoring();
      if (this.tray) {
        this.tray.destroy();
        this.tray = null;
      }
    }
    
    if (this.isEnabled) {
      this.updateTrayMenu();
      this.updateTrayTitle();
    }
  }

  // 公共方法：显示临时通知
  async showNotification(title, message) {
    try {
      const { notification } = window.__TAURI__;
      await notification.send({
        title: title,
        body: message
      });
    } catch (error) {
      console.error('[SystemMenuBar] Failed to show notification:', error);
    }
  }

  // 清理资源
  destroy() {
    this.stopMonitoring();
    if (this.tray) {
      this.tray.destroy();
      this.tray = null;
    }
  }
}

// 导出模块
window.SystemMenuBar = SystemMenuBar;

// 手动测试函数
window.testSystemTray = async function() {
  console.log('[Test] Starting system tray test...');
  
  try {
    if (!window.__TAURI__) {
      console.error('[Test] Tauri not available');
      return;
    }
    
    console.log('[Test] Available Tauri APIs:', Object.keys(window.__TAURI__));
    
    // 尝试不同的API路径
    let Tray = null;
    if (window.__TAURI__.Tray) {
      Tray = window.__TAURI__.Tray;
      console.log('[Test] Found Tray in __TAURI__');
    } else if (window.__TAURI__.core && window.__TAURI__.core.Tray) {
      Tray = window.__TAURI__.core.Tray;
      console.log('[Test] Found Tray in __TAURI__.core');
    } else {
      console.error('[Test] Tray API not found');
      return;
    }
    
    console.log('[Test] Tray API:', Tray);
    
    // 尝试创建系统托盘
    console.log('[Test] Creating test tray...');
    const testTray = new Tray('icons/icon.png');
    console.log('[Test] Test tray created:', testTray);
    
    // 设置标题
    testTray.setTitle('T');
    console.log('[Test] Test tray title set');
    
    return testTray;
    
  } catch (error) {
    console.error('[Test] System tray test failed:', error);
    console.error('[Test] Error stack:', error.stack);
  }
};

// 强制创建系统托盘
window.forceSystemTray = async function() {
  console.log('[Force] Attempting to force create system tray...');
  
  try {
    // 清除现有配置
    localStorage.removeItem('systemMenuBar_config');
    localStorage.removeItem('unifiedIsland_config');
    
    // 直接创建系统托盘
    if (window.__TAURI__) {
      const { Tray } = window.__TAURI__ || window.__TAURI__.core || {};
      if (Tray) {
        const tray = new Tray('icons/icon.png');
        tray.setTitle('TokenNet');
        console.log('[Force] System tray created successfully');
        return tray;
      }
    }
    
    console.error('[Force] Could not create system tray');
  } catch (error) {
    console.error('[Force] Error:', error);
  }
};

// 初始化
document.addEventListener('DOMContentLoaded', () => {
  console.log('[SystemMenuBar] DOM loaded, initializing...');
  window.systemMenuBar = new SystemMenuBar();
});

// 监听来自系统托盘的事件
if (window.__TAURI__) {
  window.__TAURI__.event.listen('show-status', () => {
    console.log('[SystemMenuBar] Show status page requested');
    // 显示状态页面
    const statusTab = document.querySelector('[data-page="status"]');
    if (statusTab) {
      statusTab.click();
    }
  });

  window.__TAURI__.event.listen('show-agents', () => {
    console.log('[SystemMenuBar] Show agents page requested');
    // 显示智能体管理页面
    const agentsTab = document.querySelector('[data-page="agents"]');
    if (agentsTab) {
      agentsTab.click();
    }
  });

  window.__TAURI__.event.listen('show-settings', () => {
    console.log('[SystemMenuBar] Show settings page requested');
    // 显示设置页面
    const settingsTab = document.querySelector('[data-page="settings"]');
    if (settingsTab) {
      settingsTab.click();
    }
  });

  window.__TAURI__.event.listen('show-about', () => {
    console.log('[SystemMenuBar] Show about page requested');
    // 显示关于页面
    const aboutTab = document.querySelector('[data-page="about"]');
    if (aboutTab) {
      aboutTab.click();
    } else {
      // 如果没有关于页面，显示一个关于对话框
      alert('TokenNet v1.0.0\n\n去中心化AI计算网络\n\n© 2024 TokenNet Team');
    }
  });
}

// 也尝试在window加载后初始化
window.addEventListener('load', () => {
  console.log('[SystemMenuBar] Window loaded, checking if systemMenuBar exists...');
  if (!window.systemMenuBar) {
    console.log('[SystemMenuBar] Creating systemMenuBar after window load...');
    window.systemMenuBar = new SystemMenuBar();
  }
});
