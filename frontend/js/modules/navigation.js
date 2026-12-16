// ============================================================
// 导航切换模块
// ============================================================

const NavigationModule = {
  init() {
    const navItems = document.querySelectorAll('.sidebar .nav-item');
    const sections = document.querySelectorAll('.view-section');
    const pageTitle = document.getElementById('pageTitle');
    const btnPageAction = document.getElementById('btnPageAction');

    console.log('[Nav] Initializing navigation...');
    console.log('[Nav] Found', navItems.length, 'nav items');
    console.log('[Nav] Found', sections.length, 'view sections');

    if (!navItems.length || !sections.length) {
      console.error('[Nav] Missing navigation elements');
      return;
    }

    // 频道过滤器
    document.querySelectorAll('[data-channel-filter]').forEach((button) => {
      button.addEventListener('click', () => {
        AppState.currentChannelFilter = button.getAttribute('data-channel-filter') || 'ALL';
        document.querySelectorAll('[data-channel-filter]').forEach((item) => item.classList.remove('is-active'));
        button.classList.add('is-active');
        if (window.GatewayModule) GatewayModule.renderChannels();
      });
    });

    // 导航点击事件
    navItems.forEach(item => {
      item.addEventListener('click', (e) => {
        e.preventDefault();
        const target = item.getAttribute('data-target');
        console.log('[Nav] Clicked:', target);
        if (!target) {
          console.log('[Nav] No target, returning');
          return;
        }

        navItems.forEach(n => n.classList.remove('active'));
        item.classList.add('active');
        console.log('[Nav] Switched to:', target);

        sections.forEach(s => {
          if (s.id === 'view-' + target) {
            s.style.display = s.classList.contains('acct-page') ? 'flex' : 'block';
          } else {
            s.style.display = 'none';
          }
        });

        if (pageTitle) {
          pageTitle.textContent = AppState.pageTitles[target] || target;
        }

        if (btnPageAction) {
          const action = AppState.pageActions[target] || { show: false };
          btnPageAction.style.display = action.show ? 'block' : 'none';
          btnPageAction.textContent = action.text;
        }

        // 切换到对应 view 时触发渲染
        this.onViewSwitch(target);
      });
    });

    // 算力共享子页签
    document.querySelectorAll('.tab-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const subtarget = btn.getAttribute('data-subtarget');
        document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        if (window.SharingModule) SharingModule.switchSubView(subtarget);
      });
    });

    // 顶部按钮行为
    if (btnPageAction) {
      btnPageAction.addEventListener('click', () => {
        const activeNav = document.querySelector('.nav-item.active');
        const target = activeNav ? activeNav.getAttribute('data-target') : '';

        if (target === 'channels') {
          const channelModal = document.getElementById('channelModal');
          if (channelModal) channelModal.classList.add('active');
        }
        else if (target === 'open-models' && window.ModelsModule) {
          window.ModelsModule.openModal(null);
        }
        else if (target === 'agents' && window.AgentsModule) {
          window.AgentsModule.openModal(null);
        }
        else if (target === 'tokens' && window.GatewayModule) {
          window.GatewayModule.addNewToken();
        }
      });
    }

    console.log('[Nav] Navigation initialized successfully!');
  },

  onViewSwitch(target) {
    switch(target) {
      case 'gateway':
        if (window.GatewayModule) {
          window.GatewayModule.renderChannels();
          window.GatewayModule.renderTokens();
        }
        break;
      case 'models':
        if (window.ModelsModule) window.ModelsModule.render();
        break;
      case 'sharing':
        if (window.SharingModule) {
          const activeTab = document.querySelector('.tab-btn.active');
          if (activeTab) {
            const subtarget = activeTab.getAttribute('data-subtarget');
            window.SharingModule.switchSubView(subtarget);
          } else {
            window.SharingModule.switchSubView('sharing-market');
          }
        }
        break;
      case 'agents':
        if (window.AgentsModule) {
          const activeEngine = document.querySelector('.engine-card-item.active');
          const engineKey = activeEngine?.dataset.engine || 'claudecode';
          window.AgentsModule.renderAgents();
          window.AgentsModule.renderWorkbench();
          window.AgentsModule.renderModelPool(engineKey);
        }
        break;
      case 'stats':
        if (window.StatsModule) window.StatsModule.render();
        break;
    }
  },

  // 快捷方式
  setupShortcuts() {
    const btnWalletShortcut = document.getElementById('btnWalletShortcut');
    const btnSettingsShortcut = document.getElementById('btnSettingsShortcut');

    if (btnWalletShortcut) {
      btnWalletShortcut.onclick = () => {
        const target = document.querySelector('.nav-item[data-target="sharing"]');
        target?.click();
      };
    }

    if (btnSettingsShortcut) {
      btnSettingsShortcut.onclick = () => {
        if (window.SettingsModule) SettingsModule.open();
      };
    }
  }
};

window.NavigationModule = NavigationModule;
