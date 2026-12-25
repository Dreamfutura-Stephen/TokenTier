// 全局调试 - 确认脚本加载
console.log('[App] app.js loaded');

document.addEventListener('DOMContentLoaded', () => {
  console.log('[App] DOMContentLoaded fired');

  const isTauri = window.__TAURI__ !== undefined;
  const invoke = isTauri ? window.__TAURI__.invoke : null;
  console.log('[App] isTauri:', isTauri);

  // ---- 自定义流量灯（decorations:false 模式）----
  if (isTauri && window.__TAURI__.window) {
    const appWindow = window.__TAURI__.window.appWindow;
    document.getElementById('btnClose')?.addEventListener('click', () => appWindow.close());
    document.getElementById('btnMinimize')?.addEventListener('click', () => appWindow.minimize());
    document.getElementById('btnMaximize')?.addEventListener('click', () => appWindow.toggleMaximize());
  }

  // ============================================================
  // 多语言文本定义
  // ============================================================
  const translations = {
    en: {
      pageTitle: 'Agent Configuration',
      pageDesc: 'Define your autonomous node behavior and model routing logic.',
      navAgents: 'Agent Config',
      navGateway: 'Gateway',
      navModels: 'Local Models',
      navSharing: 'Sharing',
      navStats: 'Statistics',
      navLogs: 'Logs',
      navTerminal: 'Terminal',
      agentTypeLabel: 'Agent Type Selection /',
      agentTypeSub: 'Type Selection',
      modelPoolLabel: 'Model Pool Management /',
      modelPoolSub: 'Pool Management',
      activeModels: 'Active Models'
    },
    zh: {
      pageTitle: '智能体配置',
      pageDesc: '定义您的自主节点行为与模型路由逻辑。',
      navAgents: '智能体配置',
      navGateway: '网关配置',
      navModels: '本地模型',
      navSharing: '算力共享',
      navStats: '数据统计',
      navLogs: '日志',
      navTerminal: '终端',
      agentTypeLabel: '智能体类型选择 /',
      agentTypeSub: '类型选择',
      modelPoolLabel: '模型池管理 /',
      modelPoolSub: '池管理',
      activeModels: '个活跃模型'
    },
    'zh-tw': {
      pageTitle: '智能體配置',
      pageDesc: '定義您的自主節點行為與模型路由邏輯。',
      navAgents: '智能體配置',
      navGateway: '網關配置',
      navModels: '本地模型',
      navSharing: '算力共享',
      navStats: '數據統計',
      navLogs: '日誌',
      navTerminal: '終端',
      agentTypeLabel: '智能體類型選擇 /',
      agentTypeSub: '類型選擇',
      modelPoolLabel: '模型池管理 /',
      modelPoolSub: '池管理',
      activeModels: '個活躍模型'
    },
    ja: {
      pageTitle: 'エージェント設定',
      pageDesc: '自律ノードの動作とモデルルーティングロジックを定義します。',
      navAgents: 'エージェント設定',
      navGateway: 'ゲートウェイ',
      navModels: 'ローカルモデル',
      navSharing: '共有',
      navStats: '統計',
      navLogs: 'ログ',
      navTerminal: 'ターミナル',
      agentTypeLabel: 'エージェントタイプ選択 /',
      agentTypeSub: 'タイプ選択',
      modelPoolLabel: 'モデルプール管理 /',
      modelPoolSub: 'プール管理',
      activeModels: 'アクティブモデル'
    },
    ko: {
      pageTitle: '에이전트 구성',
      pageDesc: '자율 노드 동작과 모델 라우팅 로직을 정의합니다.',
      navAgents: '에이전트 구성',
      navGateway: '게이트웨이',
      navModels: '로컬 모델',
      navSharing: '공유',
      navStats: '통계',
      navLogs: '로그',
      navTerminal: '터미널',
      agentTypeLabel: '에이전트 유형 선택 /',
      agentTypeSub: '유형 선택',
      modelPoolLabel: '모델 풀 관리 /',
      modelPoolSub: '풀 관리',
      activeModels: '활성 모델'
    },
    es: {
      pageTitle: 'Configuración de Agente',
      pageDesc: 'Defina el comportamiento de su nodo autónomo y la lógica de enrutamiento.',
      navAgents: 'Config Agente',
      navGateway: 'Gateway',
      navModels: 'Modelos Locales',
      navSharing: 'Compartir',
      navStats: 'Estadísticas',
      navLogs: 'Registros',
      navTerminal: 'Terminal',
      agentTypeLabel: 'Selección de Tipo /',
      agentTypeSub: 'Selección',
      modelPoolLabel: 'Gestión de Pool /',
      modelPoolSub: 'Gestión',
      activeModels: 'Modelos Activos'
    },
    fr: {
      pageTitle: 'Configuration Agent',
      pageDesc: 'Définissez le comportement de votre nœud autonome et la logique de routage.',
      navAgents: 'Config Agent',
      navGateway: 'Passerelle',
      navModels: 'Modèles Locaux',
      navSharing: 'Partage',
      navStats: 'Statistiques',
      navLogs: 'Journaux',
      navTerminal: 'Terminal',
      agentTypeLabel: 'Sélection du Type /',
      agentTypeSub: 'Sélection',
      modelPoolLabel: 'Gestion du Pool /',
      modelPoolSub: 'Gestion',
      activeModels: 'Modèles Actifs'
    }
  };

  const langCodes = {
    'en': 'EN',
    'zh': '中',
    'zh-tw': '繁',
    'ja': '日',
    'ko': '한',
    'es': 'ES',
    'fr': 'FR'
  };

  // ============================================================
  // 语言切换功能
  // ============================================================
  (function initLanguageSwitcher() {
    const langSwitcher = document.getElementById('btnLangSwitcher');
    const langDropdown = document.getElementById('langDropdown');
    const currentLangCodeEl = document.getElementById('currentLangCode');

    if (!langSwitcher || !langDropdown) {
      console.error('[Lang] Elements missing!');
      return;
    }

    const langIcon = document.getElementById('langIcon');

    // 检查是否已选择过语言
    let hasSelectedLang = localStorage.getItem('tokennet_has_selected_lang') === 'true';
    let currentLang = localStorage.getItem('tokennet_language') || 'en';

    // 更新按钮显示：图标或代码
    function updateButtonDisplay(lang) {
      if (hasSelectedLang && currentLangCodeEl && langIcon) {
        langIcon.classList.add('hidden');
        currentLangCodeEl.classList.remove('hidden');
        currentLangCodeEl.textContent = langCodes[lang] || 'EN';
      } else if (currentLangCodeEl && langIcon) {
        langIcon.classList.remove('hidden');
        currentLangCodeEl.classList.add('hidden');
      }
    }

    // 更新页面文本
    function updatePageText(lang) {
      const t = translations[lang] || translations['en'];

      // 页面标题和描述
      const pageTitle = document.querySelector('.view-title');
      const pageDesc = document.querySelector('.view-description');
      if (pageTitle) pageTitle.textContent = t.pageTitle;
      if (pageDesc) pageDesc.textContent = t.pageDesc;

      // 导航菜单
      const navItems = document.querySelectorAll('.sidebar .nav-item');
      navItems.forEach(item => {
        const target = item.dataset.target;
        const span = item.querySelector('span:last-child');
        if (span && target) {
          const key = 'nav' + target.charAt(0).toUpperCase() + target.slice(1);
          if (t[key]) span.textContent = t[key];
        }
      });

      // 标签
      const labelLines = document.querySelectorAll('.section-label-vertical .label-line');
      if (labelLines.length >= 2) {
        labelLines[0].textContent = t.agentTypeLabel;
        labelLines[1].textContent = t.agentTypeSub;
      }

      // 模型池标签
      const modelPoolLabel = document.querySelector('.section-label');
      if (modelPoolLabel) {
        modelPoolLabel.textContent = t.modelPoolLabel + ' ' + t.modelPoolSub;
      }

      // 活跃模型数
      const activeModelsBadge = document.getElementById('modelCountBadge');
      if (activeModelsBadge) {
        const count = activeModelsBadge.textContent.match(/\d+/)?.[0] || '8';
        activeModelsBadge.textContent = count + ' ' + t.activeModels;
      }

      // 更新按钮显示
      updateButtonDisplay(lang);

      console.log('[Lang] Page updated to:', lang);
    }

    // 初始化显示
    updateButtonDisplay(currentLang);

    // 切换下拉菜单
    langSwitcher.onclick = (e) => {
      e.stopPropagation();
      langDropdown.classList.toggle('active');
    };

    // 选择语言
    langDropdown.querySelectorAll('.lang-option').forEach(option => {
      option.onclick = (e) => {
        e.stopPropagation();
        const lang = option.dataset.lang;
        currentLang = lang;
        localStorage.setItem('tokennet_language', lang);
        localStorage.setItem('tokennet_has_selected_lang', 'true');
        hasSelectedLang = true;
        langDropdown.classList.remove('active');

        // 更新下拉菜单选中状态
        langDropdown.querySelectorAll('.lang-option').forEach(opt => {
          opt.classList.toggle('active', opt.dataset.lang === lang);
        });

        // 更新页面文本和按钮显示
        updatePageText(lang);
      };
    });

    // 点击外部关闭
    document.onclick = (e) => {
      if (!langSwitcher.contains(e.target) && !langDropdown.contains(e.target)) {
        langDropdown.classList.remove('active');
      }
    };

    console.log('[Lang] Initialized successfully!');
  })();

  // ============================================================
  // 引擎卡片拖拽滚动功能
  // ============================================================
  const engineContainer = document.getElementById('engineScrollContainer');
  const btnEnginePrev = document.getElementById('btnEnginePrev');
  const btnEngineNext = document.getElementById('btnEngineNext');

  if (engineContainer) {
    let isDown = false;
    let startX;
    let scrollLeft;
    let hasDragged = false;

    // 阻止卡片上的点击事件冒泡到容器
    const engineCards = engineContainer.querySelectorAll('.engine-card-item');
    engineCards.forEach(card => {
      card.addEventListener('mousedown', (e) => {
        e.stopPropagation();
      });
    });

    // 鼠标按下
    engineContainer.addEventListener('mousedown', (e) => {
      // 如果点击的是按钮，不触发拖拽
      if (e.target.closest('.btn-icon-round')) return;

      isDown = true;
      hasDragged = false;
      engineContainer.style.cursor = 'grabbing';
      startX = e.pageX - engineContainer.offsetLeft;
      scrollLeft = engineContainer.scrollLeft;
    });

    // 鼠标离开容器
    engineContainer.addEventListener('mouseleave', () => {
      isDown = false;
      engineContainer.style.cursor = 'grab';
    });

    // 鼠标松开
    engineContainer.addEventListener('mouseup', () => {
      isDown = false;
      engineContainer.style.cursor = 'grab';
    });

    // 鼠标移动
    engineContainer.addEventListener('mousemove', (e) => {
      if (!isDown) return;
      hasDragged = true;
      e.preventDefault();
      const x = e.pageX - engineContainer.offsetLeft;
      const walk = (x - startX) * 1.5;
      engineContainer.scrollLeft = scrollLeft - walk;
    });

    // 按钮滚动
    if (btnEnginePrev) {
      btnEnginePrev.addEventListener('click', (e) => {
        e.stopPropagation();
        engineContainer.scrollBy({ left: -220, behavior: 'smooth' });
      });
    }

    if (btnEngineNext) {
      btnEngineNext.addEventListener('click', (e) => {
        e.stopPropagation();
        engineContainer.scrollBy({ left: 220, behavior: 'smooth' });
      });
    }
  }

  // ============================================================
  // 0. 账号中心 & 登录逻辑
  // ============================================================
  const API_BASE = "http://127.0.0.1:8080";
  const loginOverlay = document.getElementById('loginOverlay');
  let routeNotificationPrefs = loadRouteNotificationPrefs();
  let routeSwitchEvents = [];
  let routeEventCursor = localStorage.getItem('tokennet_route_event_cursor') || '';
  let routePollTimer = null;
  let selectedAgentType = 'claudecode';
  const notifiedRouteEventIds = new Set(JSON.parse(localStorage.getItem('tokennet_notified_route_events') || '[]'));

  function loadRouteNotificationPrefs() {
    try {
      const saved = JSON.parse(localStorage.getItem('tokennet_route_notification_prefs') || '{}');
      return {
        popup_enabled: saved.popup_enabled !== false,
        sound_enabled: saved.sound_enabled !== false,
      };
    } catch (e) {
      return { popup_enabled: true, sound_enabled: true };
    }
  }

  function persistRouteNotificationPrefs() {
    localStorage.setItem('tokennet_route_notification_prefs', JSON.stringify(routeNotificationPrefs));
  }

  function persistRouteEventCursor() {
    if (routeEventCursor) {
      localStorage.setItem('tokennet_route_event_cursor', routeEventCursor);
    }
  }

  function persistNotifiedRouteEventIds() {
    const recentIds = Array.from(notifiedRouteEventIds).slice(-100);
    localStorage.setItem('tokennet_notified_route_events', JSON.stringify(recentIds));
  }

  function ensureToastHost() {
    let host = document.getElementById('routeToastHost');
    if (!host) {
      host = document.createElement('div');
      host.id = 'routeToastHost';
      host.className = 'route-toast-host';
      document.body.appendChild(host);
    }
    return host;
  }

  function playRouteNotificationSound() {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const audioCtx = new AudioCtx();
    const oscillator = audioCtx.createOscillator();
    const gainNode = audioCtx.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.value = 880;
    gainNode.gain.setValueAtTime(0.0001, audioCtx.currentTime);
    gainNode.gain.exponentialRampToValueAtTime(0.08, audioCtx.currentTime + 0.02);
    gainNode.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + 0.28);
    oscillator.connect(gainNode);
    gainNode.connect(audioCtx.destination);
    oscillator.start();
    oscillator.stop(audioCtx.currentTime + 0.3);
    oscillator.onended = () => audioCtx.close().catch(() => {});
  }

  function routeEventTitle(event) {
    return event.result === 'STOPPED' ? '路由已停止' : '模型已切换';
  }

  function routeEventMessage(event) {
    const base = event.failure_reason || event.failure_type || '上游返回了需要处理的状态';
    return `${event.channel_name} · ${base}`;
  }

  function showRouteToast(event) {
    const toast = document.createElement('div');
    toast.className = `route-toast ${event.result === 'STOPPED' ? 'is-danger' : 'is-info'}`;
    toast.innerHTML = `
      <div class="route-toast-title">${routeEventTitle(event)}</div>
      <div class="route-toast-body">${routeEventMessage(event)}</div>
    `;
    const host = ensureToastHost();
    host.appendChild(toast);
    requestAnimationFrame(() => toast.classList.add('visible'));
    setTimeout(() => {
      toast.classList.remove('visible');
      setTimeout(() => toast.remove(), 220);
    }, 3200);
  }

  function notifyRouteEvents(events) {
    events.forEach((event) => {
      if (!event?.switch_log_id || notifiedRouteEventIds.has(event.switch_log_id)) return;
      if (routeNotificationPrefs.popup_enabled) {
        showRouteToast(event);
      }
      if (routeNotificationPrefs.sound_enabled) {
        playRouteNotificationSound();
      }
      notifiedRouteEventIds.add(event.switch_log_id);
    });
    persistNotifiedRouteEventIds();
  }

  async function fetchRouteNotificationPreferences(sessionToken) {
    try {
      const res = await fetch(`${API_BASE}/routing/notifications/preferences`, {
        headers: { 'Authorization': `Bearer ${sessionToken}` }
      });
      if (!res.ok) return;
      routeNotificationPrefs = await res.json();
      persistRouteNotificationPrefs();
    } catch (e) {
      console.error('Failed to fetch route notification preferences', e);
    }
  }

  async function saveRouteNotificationPreferences() {
    persistRouteNotificationPrefs();
    const sessionToken = localStorage.getItem('tokennet_session');
    if (!sessionToken) return;
    try {
      await fetch(`${API_BASE}/routing/notifications/preferences`, {
        method: 'PUT',
        headers: {
          'Authorization': `Bearer ${sessionToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(routeNotificationPrefs)
      });
    } catch (e) {
      console.error('Failed to save route notification preferences', e);
    }
    renderAuditLogs(window.__tribunalLogsCache || []);
  }

  async function fetchRouteSwitchEvents(sessionToken) {
    try {
      const params = new URLSearchParams();
      if (routeEventCursor) params.set('since', routeEventCursor);
      const url = `${API_BASE}/routing/switch-logs${params.toString() ? `?${params.toString()}` : ''}`;
      const res = await fetch(url, {
        headers: { 'Authorization': `Bearer ${sessionToken}` }
      });
      if (!res.ok) return;
      const data = await res.json();
      const events = Array.isArray(data.events) ? data.events : [];
      if (events.length === 0) return;

      const shouldNotify = routeEventCursor !== '';
      routeSwitchEvents = routeSwitchEvents.concat(events).slice(-50);
      routeEventCursor = events[events.length - 1].created_at || routeEventCursor;
      persistRouteEventCursor();
      renderAuditLogs(window.__tribunalLogsCache || []);
      if (shouldNotify) {
        notifyRouteEvents(events);
      }
    } catch (e) {
      console.error('Failed to fetch route switch events', e);
    }
  }

  function ensureRoutePolling() {
    if (routePollTimer) return;
    routePollTimer = setInterval(() => {
      const sessionToken = localStorage.getItem('tokennet_session');
      if (sessionToken) {
        fetchRouteSwitchEvents(sessionToken);
      }
    }, 10000);
  }

  function checkSession() {
    const token = localStorage.getItem('tokennet_session');
    const email = localStorage.getItem('tokennet_email');
    const emailEl = document.getElementById('currentUserEmail');
    const avatarEl = document.getElementById('userAvatar');
    const authButton = document.getElementById('btnLogout');
    if (token) {
      if (isTauri) {
        invoke('set_session_token', { token: token }).catch(console.error);
      }
      if (loginOverlay) loginOverlay.classList.remove('active');
      if (emailEl) emailEl.textContent = email || '已登录';
      if (avatarEl && email && email.length > 0) {
        avatarEl.textContent = email[0].toUpperCase();
      } else if (avatarEl) {
        avatarEl.textContent = '✓';
      }
      if (authButton) authButton.textContent = '退出节点';
    } else {
      if (isTauri) {
        invoke('set_session_token', { token: "" }).catch(console.error);
      }
      // if (loginOverlay) loginOverlay.classList.add('active'); // 临时禁用以供预览
      if (emailEl) emailEl.textContent = '未登录';
      if (avatarEl) avatarEl.textContent = '👤';
      if (authButton) authButton.textContent = '登录节点';
      routeSwitchEvents = [];
      routeEventCursor = '';
      localStorage.removeItem('tokennet_route_event_cursor');
      renderKarma();
    }
  }

  function renderTopbarStatus() {
    const karmaEl = document.getElementById('topbarKarmaValue');
    if (karmaEl) {
      karmaEl.textContent = `Karma: ${Number(karmaData.balance || 0).toLocaleString()}`;
    }
  }


  const btnLogout = document.getElementById('btnLogout');
  if (btnLogout) {
    btnLogout.onclick = (e) => {
      e.preventDefault();
      const token = localStorage.getItem('tokennet_session');
      if (token) {
        localStorage.removeItem('tokennet_session');
        localStorage.removeItem('tokennet_email');
        checkSession();
        return;
      }
      if (loginOverlay) loginOverlay.classList.add('active');
    };
  }

  const btnWalletShortcut = document.getElementById('btnWalletShortcut');
  if (btnWalletShortcut) {
    btnWalletShortcut.onclick = () => {
      const target = document.querySelector('.nav-item[data-target="karma"]');
      target?.click();
    };
  }

  // 请求验证码
  window.loginRequestOTP = async () => {
    const email = document.getElementById('loginEmail').value;
    if (!email) return alert('请输入邮箱');

    try {
      const res = await fetch(`${API_BASE}/auth/otp/request`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email })
      });
      if (res.ok) {
        document.getElementById('otpInputArea').style.display = 'block';
        document.getElementById('btnRequestOTP').style.display = 'none';
      } else {
        alert('发送失败，请稍后重试');
      }
    } catch (e) {
      alert('连接中央网关失败');
    }
  };

  // 验证登录
  window.loginVerifyOTP = async () => {
    const email = document.getElementById('loginEmail').value;
    const code = document.getElementById('loginOTP').value;
    
    try {
      const res = await fetch(`${API_BASE}/auth/otp/verify`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, code })
      });
      const data = await res.json();
      if (data.token) {
        localStorage.setItem('tokennet_session', data.token);
        localStorage.setItem('tokennet_email', data.email);
        checkSession();
        refreshAllData();
      } else {
        alert(data.error || '验证失败');
      }
    } catch (e) {
      alert('登录过程出错');
    }
  };

  const btnRequest = document.getElementById('btnRequestOTP');
  const btnVerify = document.getElementById('btnVerifyOTP');
  const btnGoogle = document.getElementById('btnGoogleLogin');
  
  if (btnRequest) btnRequest.onclick = loginRequestOTP;
  if (btnVerify) btnVerify.onclick = loginVerifyOTP;
  if (btnGoogle) {
    btnGoogle.onclick = () => {
      // 离线 Mock 登录：直接写入本地存储，确保即便后端未启动也能进入页面
      localStorage.setItem('tokennet_session', 'tk_mock_google_session_offline');
      localStorage.setItem('tokennet_email', 'google-user@example.com');
      checkSession();
      refreshAllData();
      console.log("Mock Login Success: Access granted.");
    };
  }

  checkSession();

  // ============================================================
  // 1. 数据层 (Tauri 桥接)
  // ============================================================
  let channels = [];
  let openModels = [];
  let tokens = [];
  let agents = [];
  let currentChannelFilter = 'ALL';
  let currentEditingOpenModelId = null;

  const agentCatalog = [
    { key: 'claudecode', name: 'Claude Code', icon: '✦', route: '/v1/claudecode', note: 'Anthropic / OpenAI 兼容编码智能体' },
    { key: 'codex', name: 'Codex', icon: '⌘', route: '/v1/codex', note: 'OpenAI 编码工作流' },
    { key: 'opencode', name: 'OpenCode', icon: '</>', route: '/v1/opencode', note: '开放式代码代理' },
    { key: 'openclaw', name: 'OpenClaw', icon: '🦾', route: '/v1/openclaw', note: '社区型多模型代理' },
    { key: 'grokbuild', name: 'Grok Build', icon: '🖥', route: '/v1/grokbuild', note: 'Grok Build 桌面 / CLI' },
    { key: 'windsurf', name: 'Windsurf', icon: '🏄', route: '/v1/windsurf', note: 'Codeium/Windsurf IDE' },
    { key: 'custom', name: '自定义', icon: '⚙', route: '/v1/custom', note: '任意自定义智能体接入' },
  ];

  async function persistChannels() {
    if (!isTauri) return;
    try {
      await invoke('save_channels', { channels });
    } catch (e) {
      console.error('Failed to save channels', e);
    }
  }

  async function persistTokens() {
    if (!isTauri) return;
    try {
      await invoke('save_tokens', { tokens });
    } catch (e) {
      console.error('Failed to save tokens', e);
    }
  }

  async function persistAgents() {
    if (!isTauri) return;
    try {
      await invoke('save_agents', { agents });
    } catch (e) {
      console.error('Failed to save agents', e);
    }
  }

  async function persistOpenModels() {
    if (!isTauri) return;
    try {
      await invoke('save_open_models', { openModels });
    } catch (e) {
      console.error('Failed to save open models', e);
    }
  }

  async function refreshAllData() {
    if (isTauri) {
      try {
        channels = (await invoke('get_channels')).map((ch) => ({
          ...ch,
          vendor_type: ch.vendor_type || ch.vendorType || 'Custom',
          vendorType: ch.vendorType || ch.vendor_type || 'Custom',
          is_seeding: ch.is_seeding ?? ch.isSeeding ?? false,
          isSeeding: ch.isSeeding ?? ch.is_seeding ?? false,
          qps_limit: ch.qps_limit ?? ch.qpsLimit ?? 5,
          qpsLimit: ch.qpsLimit ?? ch.qps_limit ?? 5,
        }));
        openModels = (await invoke('get_open_models')).map((model) => ({
          ...model,
          apiKey: model.apiKey || model.api_key || '',
          modelName: model.modelName || model.model_name || '',
          contextWindow: model.contextWindow || model.context_window || 8192,
          qpsLimit: model.qpsLimit || model.qps_limit || 1,
          quotaLimit: model.quotaLimit || model.quota_limit || 0,
          quotaUsed: model.quotaUsed || model.quota_used || 0,
          avgLatencyMs: model.avgLatencyMs || model.avg_latency_ms || 0,
          isEnabled: model.isEnabled ?? model.is_enabled ?? true,
          isShared: model.isShared ?? model.is_shared ?? false,
        }));
        tokens = await invoke('get_tokens');
        agents = (await invoke('get_agents')).map((ag) => ({
          ...ag,
          agentType: ag.agentType || ag.agent_type || 'custom',
          route: ag.route || ag.routePath || ag.route_path || '/v1/custom',
          routePath: ag.routePath || ag.route_path || '/v1/custom',
          modelMap: ag.modelMap || ag.model_map || {},
          isEnabled: ag.isEnabled ?? ag.is_enabled ?? true,
          status: (ag.isEnabled ?? ag.is_enabled ?? true) ? 'ACTIVE' : 'DISABLED',
          baseUrl: ag.baseUrl || ag.base_url || '',
          apiKey: ag.apiKey || ag.api_key || '',
          defaultModel: ag.defaultModel || ag.default_model || '',
          modelPreferences: (ag.modelPreferences || ag.model_preferences || []).map((item) => ({
            ...item,
            sourceType: item.sourceType || item.source_type || 'CHANNEL',
          })),
        }));
        console.log("Data refreshed from Tauri:", { channels, openModels, tokens, agents });
      } catch (e) {
        console.error("Failed to fetch from Tauri:", e);
      }
    } else {
      // Browser Mock Fallback
      channels = [
        { id: 1, name: "OpenAI 官方渠道", vendorType: "OpenAI", vendor_type: "OpenAI", models: ["gpt-4o", "gpt-4-turbo"], weight: 10, status: "ACTIVE", isSeeding: false, is_seeding: false, qpsLimit: 5, qps_limit: 5 },
        { id: 2, name: "Anthropic 直连", vendorType: "Anthropic", vendor_type: "Anthropic", models: ["claude-3-5-sonnet"], weight: 8, status: "ACTIVE", isSeeding: false, is_seeding: false, qpsLimit: 3, qps_limit: 3 },
      ];
      openModels = [
        {
          id: 1,
          name: "本地 Qwen 节点",
          runtime: "Ollama",
          endpoint: "http://127.0.0.1:11434/v1/chat/completions",
          apiKey: "",
          modelName: "qwen2.5-coder:7b",
          contextWindow: 32768,
          qpsLimit: 2,
          quotaLimit: 150000,
          quotaUsed: 20000,
          avgLatencyMs: 180,
          status: "ACTIVE",
          isEnabled: true,
          isShared: true,
        },
      ];
      tokens = [
        { id: 1, name: "开发环境测试", key: "sk-tokennet-5F2A9B...C82E", limit: 500000, used: 125032, status: "ACTIVE" },
      ];
      agents = [
        {
          id: 1, name: "Grok Build Editor", icon: "🖥️", agentType: "grokbuild", route: "/v1/grokbuild", provider: "OpenAI-Direct", status: "ACTIVE",
          routePath: "/v1/grokbuild",
          isEnabled: true,
          model_map: { "gpt-4": "gpt-4o" },
          modelMap: { "gpt-4": "gpt-4o" },
          baseUrl: "https://api.openai.com/v1",
          apiKey: "",
          defaultModel: "gpt-4o",
          modelPreferences: [],
        }
      ];
    }
    // Fetch Karma & Logs from Central Gateway
    const sessionToken = localStorage.getItem('tokennet_session');
    if (sessionToken) {
      try {
        await fetchRouteNotificationPreferences(sessionToken);
        const kRes = await fetch(`${API_BASE}/karma/stats`, { headers: { 'Authorization': `Bearer ${sessionToken}` } });
        const kData = await kRes.json();
        updateKarmaStats(kData);

        const lRes = await fetch(`${API_BASE}/tribunal/logs`, { headers: { 'Authorization': `Bearer ${sessionToken}` } });
        const lLogs = await lRes.json();
        window.__tribunalLogsCache = lLogs;
        await fetchRouteSwitchEvents(sessionToken);
        renderAuditLogs(lLogs);

        const mRes = await fetch(`${API_BASE}/market/all`);
        const mData = await mRes.json();
        renderMarket(mData);

        const rRes = await fetch(`${API_BASE}/market/leaderboard`);
        const rData = await rRes.json();
        renderLeaderboard(rData);

        const bRes = await fetch(`${API_BASE}/market/blacklist`);
        const bData = await bRes.json();
        renderBlacklist(bData);

        const iRes = await fetch(`${API_BASE}/auth/invite/info`, { headers: { 'Authorization': `Bearer ${sessionToken}` } });
        const iData = await iRes.json();
        renderInvite(iData);
      } catch (e) { console.error("Central Market fetch failed", e); }
    }

    ensureRoutePolling();

    window.copyInviteCode = () => {
      const el = document.getElementById('inviteCodeVal');
      el.select();
      document.execCommand('copy');
      alert('已复制邀请码，请发送给您的信任节点');
    };

    renderChannels();
    renderOpenModels();
    renderTokens();
    renderAgents();
    renderAgentWorkbench();
    renderKarma();
    renderTopbarStatus();
  }

  // 初始加载
  refreshAllData();

  // Karma Mock 数据
  const karmaData = {
    balance: 10000,
    totalSeeded: 0,
    totalLeeched: 0,
    ratio: Infinity,
    reputation: 10000,
    ledger: [
      { time: "2026-04-06 20:00", type: "NEWBIE_BONUS", model: "-", amount: "+10,000", balance: "10,000" },
    ]
  };

  // 模型 Tier 映射
  const modelTiers = {
    "gpt-4": { tier: "S", inputK: 30, outputK: 60, isFree: false },
    "gpt-4-turbo": { tier: "S", inputK: 10, outputK: 30, isFree: false },
    "claude-3-opus": { tier: "S", inputK: 15, outputK: 75, isFree: false },
    "gpt-4o": { tier: "A", inputK: 5, outputK: 15, isFree: false },
    "claude-3-5-sonnet": { tier: "A", inputK: 3, outputK: 15, isFree: false },
    "gemini-1.5-pro": { tier: "A", inputK: 4, outputK: 8, isFree: false },
    "gpt-3.5-turbo": { tier: "B", inputK: 1, outputK: 2, isFree: false },
    "gemini-1.5-flash": { tier: "B", inputK: 1, outputK: 1, isFree: false },
    "claude-3-haiku": { tier: "B", inputK: 1, outputK: 2, isFree: false },
    "gpt-4o-mini": { tier: "B", inputK: 1, outputK: 1, isFree: false },
    "gemini-1.0-pro-free": { tier: "F", inputK: 0, outputK: 0, isFree: true },
    "llama-3-free": { tier: "F", inputK: 0, outputK: 0, isFree: true },
  };

  const tierTagClass = { S: "tag-tier-s", A: "tag-tier-a", B: "tag-tier-b", F: "tag-tier-f" };

  function getModelTier(model) {
    return modelTiers[model] || { tier: "B", inputK: 1, outputK: 2, isFree: false };
  }

  function getUnifiedChannelPool() {
    const commercialRows = channels.map((channel) => ({
      poolId: `channel-${channel.id}`,
      sourceType: 'CHANNEL',
      id: channel.id,
      name: channel.name,
      sourceLabel: channel.vendor_type || channel.vendorType || 'Custom',
      models: channel.models || [],
      weight: channel.weight || 0,
      qpsLimit: channel.qps_limit ?? channel.qpsLimit ?? 5,
      status: channel.status || 'ACTIVE',
      isShared: false,
      endpoint: '',
      apiKey: '',
    }));

    const openSourceRows = openModels
      .filter((item) => item.isEnabled && item.status === 'ACTIVE')
      .map((item) => ({
        poolId: `open-model-${item.id}`,
        sourceType: 'OPEN_MODEL',
        id: item.id,
        name: item.name,
        sourceLabel: `${item.runtime} / 开源模型`,
        models: [item.modelName],
        weight: 0,
        qpsLimit: item.qpsLimit,
        status: item.status,
        isShared: item.isShared,
        endpoint: item.endpoint,
        apiKey: item.apiKey || '',
      }));

    return [...commercialRows, ...openSourceRows];
  }

  // ============================================================
  // 2. 渲染：渠道管理
  // ============================================================
  function renderChannels() {
    const list = document.getElementById('channelsList');
    if (!list) return;
    
    const statChannelCount = document.getElementById('statChannelCount');
    const statThroughput = document.getElementById('statThroughput');
    const poolRows = getUnifiedChannelPool();
    const filteredRows = poolRows.filter((item) => currentChannelFilter === 'ALL' || item.sourceType === currentChannelFilter);
    if (statChannelCount) statChannelCount.textContent = poolRows.filter((item) => item.status === 'ACTIVE').length;
    if (statThroughput) statThroughput.textContent = '1.2M';

    list.innerHTML = filteredRows.map((entry) => {
      const statusTag = entry.status === 'ACTIVE' 
        ? '<span class="tag tag-success">运行中</span>' 
        : '<span class="tag tag-danger">已停用</span>';
      
      const modelList = entry.models.slice(0, 3).join(', ') + (entry.models.length > 3 ? '...' : '');
      
      let modeTag = '<span class="tag">标准 API</span>';
      if (entry.sourceType === 'OPEN_MODEL' || entry.vendorType === 'Local') {
        modeTag = '<span class="tag tag-tier-b">本地模型</span>';
      } else if (['Grok Build', 'Cursor', 'Windsurf', 'Cline'].includes(entry.vendorType)) {
        modeTag = '<span class="tag tag-tier-a">Session 代理</span>';
      }

      const shareTag = entry.sourceType === 'OPEN_MODEL'
        ? (entry.isShared ? '<span class="tag tag-karma">共享做种中</span>' : '<span class="tag">个人独占</span>')
        : '<span class="tag">私有通道</span>';

      const priorityText = entry.sourceType === 'OPEN_MODEL'
        ? `${entry.qpsLimit} req/s`
        : `W:${entry.weight} / ${entry.qpsLimit} QPS`;

      return `
        <tr>
          <td>#${entry.id}</td>
          <td>
            <div style="font-weight: 600">${entry.name}</div>
          </td>
          <td>
            ${modeTag}
            <div style="color: var(--text-muted); font-size: 0.75rem; margin-top: 4px; font-family: var(--font-mono);">${entry.sourceLabel}</div>
          </td>
          <td style="color: var(--text-muted); font-size: 0.82rem;">${modelList}</td>
          <td style="font-family: var(--font-mono); font-size: 0.82rem;">${priorityText}</td>
          <td>${shareTag}</td>
          <td>${statusTag}</td>
          <td>
            <button class="btn-outline btn-sm" onclick="alert('配置功能正在迁移至新架构...')">配置</button>
          </td>
        </tr>
      `;
    }).join('') || '<tr><td colspan="8"><div class="empty-inline">网关渠道池为空。</div></td></tr>';

  }

  function renderOpenModels() {
    const list = document.getElementById('openModelsList');
    if (!list) return;

    const activeCount = openModels.filter((item) => item.isEnabled && item.status === 'ACTIVE').length;
    const sharedCount = openModels.filter((item) => item.isEnabled && item.isShared).length;
    const totalQuota  = openModels.reduce((s, m) => s + (m.quotaUsed || 0), 0);

    const totalEl    = document.getElementById('statOpenModelCount');
    const sharedEl   = document.getElementById('statOpenSharedCount');
    const quotaEl    = document.getElementById('statOpenTotalQuota');
    if (totalEl)  totalEl.textContent  = activeCount;
    if (sharedEl) sharedEl.textContent = sharedCount;
    if (quotaEl)  quotaEl.textContent  = totalQuota > 0 ? totalQuota.toLocaleString() : '--';

    // Sync first active model to console panel
    const firstActive = openModels.find(m => m.isEnabled && m.status === 'ACTIVE');
    const nameEl = document.getElementById('mdlActiveModelName');
    const descEl = document.getElementById('mdlActiveModelDesc');
    if (nameEl) nameEl.textContent = firstActive ? firstActive.modelName : '暂无运行中的模型';
    if (descEl) descEl.textContent = firstActive
      ? `${firstActive.runtime} · ${firstActive.endpoint} · CTX ${(firstActive.contextWindow||0).toLocaleString()}`
      : '从实例管理中选择一个本地模型实例并点击启动运行。';

    list.innerHTML = openModels.map((item) => {
      const usedPct = item.quotaLimit > 0 ? Math.min((item.quotaUsed / item.quotaLimit) * 100, 100) : 0;
      const isActive = item.isEnabled && item.status === 'ACTIVE';
      const statusTag = isActive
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
          <td><span class="tag">${item.modelName}</span></td>
          <td style="color:var(--text-dim);font-size:12px;">${item.runtime}</td>
          <td>
            <div style="font-size:12px;">${(item.quotaUsed||0).toLocaleString()} / ${item.quotaLimit === 0 ? '无限' : (item.quotaLimit||0).toLocaleString()}</div>
            <div class="mdl-quota-bar"><div class="mdl-quota-fill" style="width:${usedPct}%"></div></div>
          </td>
          <td style="font-size:12px;color:var(--text-dim);">${item.avgLatencyMs}ms / ${item.qpsLimit} req/s</td>
          <td>${shareTag}</td>
          <td>${statusTag}</td>
          <td>
            <button class="btn-outline btn-sm" onclick="selectActiveModel(${item.id})">选为活跃</button>
            <button class="btn-outline btn-sm" onclick="editOpenModel(${item.id})">配置</button>
            <button class="btn-outline btn-sm btn-danger" onclick="deleteOpenModel(${item.id})">删除</button>
          </td>
        </tr>
      `;
    }).join('') || '<tr><td colspan="9"><div class="mdl-empty">还没有配置本地推理实例。</div></td></tr>';
  }

  window.selectActiveModel = (id) => {
    const model = openModels.find(m => m.id === id);
    if (!model) return;
    const nameEl = document.getElementById('mdlActiveModelName');
    const descEl = document.getElementById('mdlActiveModelDesc');
    if (nameEl) nameEl.textContent = model.modelName;
    if (descEl) descEl.textContent = `${model.runtime} · ${model.endpoint} · CTX ${(model.contextWindow||0).toLocaleString()}`;
    // Switch back to console tab
    document.querySelector('.mdl-tab[data-mdl-tab="console"]')?.click();
  };

  // ============================================================
  // 3. 渲染：令牌管理
  // ============================================================
  function renderTokens() {
    const list = document.getElementById('tokensList');
    if (!list) return;
    list.innerHTML = tokens.map(tk => {
      const statusTag = tk.status === 'ACTIVE' 
        ? '<span class="tag tag-success">正常</span>'
        : '<span class="tag tag-danger">已作废</span>';
      const pct = tk.limit > 0 ? ((tk.used / tk.limit) * 100).toFixed(1) : 0;
      return `
        <tr>
          <td>#${tk.id}</td>
          <td>${tk.name}</td>
          <td style="font-family: 'JetBrains Mono'; color: var(--text-dim); font-size: 0.82rem;">${tk.key}</td>
          <td>${tk.limit === 0 ? '无限制' : tk.limit.toLocaleString()}</td>
          <td>
            <div>${tk.used.toLocaleString()} (${pct}%)</div>
            <div style="width:100%;height:3px;background:rgba(255,255,255,0.06);border-radius:2px;margin-top:4px;">
              <div style="width:${pct}%;height:100%;background:var(--primary);border-radius:2px;"></div>
            </div>
          </td>
          <td>${statusTag}</td>
        </tr>
      `;
    }).join('');
  }

  // ============================================================
  // 4. 渲染：智能体接入
  // ============================================================
  function renderAgents() {
    const list = document.getElementById('agentsList');
    if (!list) return;
    list.innerHTML = agents.map(ag => {
      const icon = ag.icon || '🤖';
      const primaryChain = (ag.modelPreferences || []).filter((item) => item.priorityType === 'PRIMARY').sort((a, b) => a.rank - b.rank).map((item) => item.model).join(' → ') || '未配置';
      const fallbackChain = (ag.modelPreferences || []).filter((item) => item.priorityType === 'FALLBACK').sort((a, b) => a.rank - b.rank).map((item) => item.model).join(' → ') || '未配置';
      const typeName = agentCatalog.find((item) => item.key === ag.agentType)?.name || ag.agentType || '自定义';

      return `
        <tr>
          <td>
            <div style="display:flex;align-items:center;gap:8px;">
              <span style="font-size:1.2rem;">${icon}</span>
              <span style="font-weight: 500">${ag.name}</span>
            </div>
          </td>
          <td><span class="tag">${typeName}</span></td>
          <td>
            <code class="guide-code" onclick="copyText(this)" title="点击复制">
              http://127.0.0.1:18080${ag.routePath}
            </code>
          </td>
          <td><span class="tag">${ag.defaultModel || '未设置'}</span></td>
          <td style="max-width:280px;">${primaryChain}</td>
          <td style="max-width:280px;">${fallbackChain}</td>
          <td>
            <div class="toggle-switch">
              <input type="checkbox" ${ag.isEnabled ? 'checked' : ''} onchange="toggleAgent(${ag.id})">
              <span class="slider round"></span>
            </div>
          </td>
          <td>
            <button class="btn-outline btn-sm" onclick="editAgent(${ag.id})">配置</button>
            <button class="btn-outline btn-sm btn-danger" onclick="deleteAgent(${ag.id})">删除</button>
          </td>
        </tr>
      `;
    }).join('');
  }

  function getAvailableModelPool() {
    const rows = [];
    getUnifiedChannelPool().forEach((entry) => {
      entry.models.forEach((model) => {
        rows.push({
          channelId: entry.id,
          channelName: entry.name,
          model,
          vendorType: entry.sourceLabel,
          sourceType: entry.sourceType,
          endpoint: entry.endpoint,
          apiKey: entry.apiKey,
        });
      });
    });
    return rows;
  }

  function getSelectedAgentConfig() {
    return agents.find((agent) => agent.agentType === selectedAgentType) || null;
  }

  function resetOpenModelForm() {
    currentEditingOpenModelId = null;
    document.getElementById('openModelModalTitle').textContent = '新增开源模型实例';
    document.getElementById('btnSaveOpenModel').textContent = '保存实例';
    document.getElementById('omName').value = '';
    document.getElementById('omRuntime').value = 'Ollama';
    document.getElementById('omModelName').value = '';
    document.getElementById('omEndpoint').value = '';
    document.getElementById('omApiKey').value = '';
    document.getElementById('omContextWindow').value = '8192';
    document.getElementById('omQps').value = '2';
    document.getElementById('omQuotaLimit').value = '100000';
    document.getElementById('omEnabledSwitch').checked = true;
    document.getElementById('omSharedSwitch').checked = false;
  }

  function openOpenModelModal(model) {
    if (!openModelModal) return;
    if (!model) {
      resetOpenModelForm();
      openModelModal.classList.add('active');
      return;
    }

    currentEditingOpenModelId = model.id;
    document.getElementById('openModelModalTitle').textContent = `编辑: ${model.name}`;
    document.getElementById('btnSaveOpenModel').textContent = '保存修改';
    document.getElementById('omName').value = model.name || '';
    document.getElementById('omRuntime').value = model.runtime || 'Custom';
    document.getElementById('omModelName').value = model.modelName || '';
    document.getElementById('omEndpoint').value = model.endpoint || '';
    document.getElementById('omApiKey').value = model.apiKey || '';
    document.getElementById('omContextWindow').value = String(model.contextWindow || 8192);
    document.getElementById('omQps').value = String(model.qpsLimit || 1);
    document.getElementById('omQuotaLimit').value = String(model.quotaLimit || 0);
    document.getElementById('omEnabledSwitch').checked = model.isEnabled ?? true;
    document.getElementById('omSharedSwitch').checked = model.isShared ?? false;
    openModelModal.classList.add('active');
  }

  window.editOpenModel = (id) => {
    const model = openModels.find((item) => item.id === id);
    if (!model) return;
    openOpenModelModal(model);
  };

  window.deleteOpenModel = async (id) => {
    openModels = openModels.filter((item) => item.id !== id);
    await persistOpenModels();
    renderOpenModels();
    renderChannels();
    renderSeeding();
    renderAgentModelPool();
  };

  function createAgentFromType(agentType) {
    const catalog = agentCatalog.find((item) => item.key === agentType) || agentCatalog[agentCatalog.length - 1];
    return {
      id: agents.length + 1,
      name: catalog.name,
      icon: catalog.icon,
      agentType: catalog.key,
      route: catalog.route,
      routePath: catalog.route,
      provider: '',
      isEnabled: true,
      status: 'ACTIVE',
      modelMap: {},
      baseUrl: '',
      apiKey: '',
      defaultModel: '',
      modelPreferences: [],
    };
  }

  function renderAgentTypeStrip() {
    const container = document.getElementById('agentTypeStrip');
    if (!container) return;
    container.innerHTML = agentCatalog.map((item) => {
      const configured = agents.some((agent) => agent.agentType === item.key);
      const active = selectedAgentType === item.key;
      return `
        <button class="agent-type-card ${active ? 'active' : ''}" onclick="selectAgentType('${item.key}')">
          <span class="agent-type-icon">${item.icon}</span>
          <span class="agent-type-name">${item.name}</span>
          <span class="agent-type-note">${item.note}</span>
          <span class="agent-type-badge">${configured ? '已配置' : '待配置'}</span>
        </button>
      `;
    }).join('');
  }

  function renderAgentWorkbench() {
    const view = document.getElementById('agentWorkbench');
    if (!view) return;
    const agent = getSelectedAgentConfig();
    const catalog = agentCatalog.find((item) => item.key === selectedAgentType) || agentCatalog[agentCatalog.length - 1];
    const preferences = (agent?.modelPreferences || []).slice().sort((a, b) => a.rank - b.rank);
    const primary = preferences.filter((item) => item.priorityType === 'PRIMARY');
    const fallback = preferences.filter((item) => item.priorityType === 'FALLBACK');

    view.innerHTML = `
      <div class="section-head">
        <div>
          <div class="section-title">${catalog.name} 配置工作台</div>
          <div class="section-subtitle">先配置该智能体的接入参数，再从下方模型渠道池中设置首选链路和降级链路。</div>
        </div>
        <button class="btn-primary" onclick="openAgentConfig('${catalog.key}')">${agent ? '配置参数' : '创建配置'}</button>
      </div>

      <div class="agent-summary-grid">
        <div class="agent-summary-card">
          <span>本地路由</span>
          <strong>${agent?.routePath || catalog.route}</strong>
        </div>
        <div class="agent-summary-card">
          <span>上游地址</span>
          <strong>${agent?.baseUrl || '未配置'}</strong>
        </div>
        <div class="agent-summary-card">
          <span>默认模型</span>
          <strong>${agent?.defaultModel || '未配置'}</strong>
        </div>
        <div class="agent-summary-card">
          <span>启用状态</span>
          <strong>${agent ? (agent.isEnabled ? '已启用' : '已停用') : '未创建'}</strong>
        </div>
      </div>

      <div class="agent-priority-shell">
        <div class="agent-priority-column">
          <div class="section-title">首选链路</div>
          <div class="agent-priority-list">
            ${primary.length ? primary.map((item, index) => `
              <div class="agent-priority-item">
                <div>
                  <strong>${index + 1}. ${item.model}</strong>
                  <div class="agent-priority-meta">${item.channelName} · ${(item.sourceType || 'CHANNEL') === 'OPEN_MODEL' ? '开源模型' : '渠道池'}</div>
                </div>
                <div class="priority-actions">
                  <button class="btn-outline btn-sm" onclick="moveAgentPreference('${selectedAgentType}', ${item.channelId}, '${item.model}', '${item.sourceType || 'CHANNEL'}', 'PRIMARY', -1)">上移</button>
                  <button class="btn-outline btn-sm" onclick="moveAgentPreference('${selectedAgentType}', ${item.channelId}, '${item.model}', '${item.sourceType || 'CHANNEL'}', 'PRIMARY', 1)">下移</button>
                  <button class="btn-outline btn-sm btn-danger" onclick="removeAgentPreference('${selectedAgentType}', ${item.channelId}, '${item.model}', '${item.sourceType || 'CHANNEL'}', 'PRIMARY')">移除</button>
                </div>
              </div>
            `).join('') : '<div class="empty-inline">还没有设置首选模型链路</div>'}
          </div>
        </div>
        <div class="agent-priority-column">
          <div class="section-title">降级链路</div>
          <div class="agent-priority-list">
            ${fallback.length ? fallback.map((item, index) => `
              <div class="agent-priority-item">
                <div>
                  <strong>${index + 1}. ${item.model}</strong>
                  <div class="agent-priority-meta">${item.channelName} · ${(item.sourceType || 'CHANNEL') === 'OPEN_MODEL' ? '开源模型' : '渠道池'}</div>
                </div>
                <div class="priority-actions">
                  <button class="btn-outline btn-sm" onclick="moveAgentPreference('${selectedAgentType}', ${item.channelId}, '${item.model}', '${item.sourceType || 'CHANNEL'}', 'FALLBACK', -1)">上移</button>
                  <button class="btn-outline btn-sm" onclick="moveAgentPreference('${selectedAgentType}', ${item.channelId}, '${item.model}', '${item.sourceType || 'CHANNEL'}', 'FALLBACK', 1)">下移</button>
                  <button class="btn-outline btn-sm btn-danger" onclick="removeAgentPreference('${selectedAgentType}', ${item.channelId}, '${item.model}', '${item.sourceType || 'CHANNEL'}', 'FALLBACK')">移除</button>
                </div>
              </div>
            `).join('') : '<div class="empty-inline">还没有设置降级模型链路</div>'}
          </div>
        </div>
      </div>
    `;
    renderAgentTypeStrip();
  }

  function syncAgentDefaultModel(agent) {
    const preferences = (agent.modelPreferences || []).slice().sort((a, b) => a.rank - b.rank);
    const primary = preferences.filter((item) => item.priorityType === 'PRIMARY');
    const fallback = preferences.filter((item) => item.priorityType === 'FALLBACK');
    const nextDefault = primary[0]?.model || fallback[0]?.model || '';
    agent.defaultModel = nextDefault;
  }

  async function ensureAgentConfig(agentType) {
    let agent = agents.find((item) => item.agentType === agentType);
    if (!agent) {
      agent = createAgentFromType(agentType);
      agents.push(agent);
      await persistAgents();
    }
    return agent;
  }

  window.selectAgentType = (agentType) => {
    selectedAgentType = agentType;
    renderAgentWorkbench();
    renderAgentModelPool();
    renderAgents();
  };

  window.openAgentConfig = async (agentType) => {
    selectedAgentType = agentType;
    const agent = await ensureAgentConfig(agentType);
    openAgentModal(agent);
    renderAgentWorkbench();
    renderAgentModelPool();
    renderAgents();
  };

  async function updateAgentPreference(agentType, source, priorityType) {
    const agent = await ensureAgentConfig(agentType);
    const preferences = (agent.modelPreferences || []).filter((item) => !(
      item.channelId === source.channelId
      && item.model === source.model
      && (item.sourceType || 'CHANNEL') === source.sourceType
    ));
    const nextRank = preferences.filter((item) => item.priorityType === priorityType).length + 1;
    preferences.push({
      channelId: source.channelId,
      channelName: source.channelName,
      model: source.model,
      sourceType: source.sourceType,
      priorityType,
      rank: nextRank,
    });
    agent.modelPreferences = preferences.map((item, index) => ({ ...item, rank: index + 1 }));
    if (source.sourceType === 'OPEN_MODEL') {
      agent.baseUrl = source.endpoint || agent.baseUrl || '';
      agent.apiKey = source.apiKey || '';
      agent.provider = 'OpenSource';
    }
    syncAgentDefaultModel(agent);
    await persistAgents();
    renderAgentWorkbench();
    renderAgentModelPool();
    renderAgents();
  }

  window.assignAgentPreference = (agentType, channelId, model, sourceType, priorityType) => {
    const source = getAvailableModelPool().find((item) => item.channelId === channelId && item.model === model && item.sourceType === sourceType);
    if (!source) return;
    updateAgentPreference(agentType, source, priorityType);
  };

  window.removeAgentPreference = async (agentType, channelId, model, sourceType, priorityType) => {
    const agent = agents.find((item) => item.agentType === agentType);
    if (!agent) return;
    agent.modelPreferences = (agent.modelPreferences || [])
      .filter((item) => !(
        item.channelId === channelId
        && item.model === model
        && (item.sourceType || 'CHANNEL') === sourceType
        && item.priorityType === priorityType
      ))
      .map((item, index) => ({ ...item, rank: index + 1 }));
    syncAgentDefaultModel(agent);
    await persistAgents();
    renderAgentWorkbench();
    renderAgentModelPool();
    renderAgents();
  };

  window.moveAgentPreference = async (agentType, channelId, model, sourceType, priorityType, delta) => {
    const agent = agents.find((item) => item.agentType === agentType);
    if (!agent) return;
    const scoped = (agent.modelPreferences || []).filter((item) => item.priorityType === priorityType).sort((a, b) => a.rank - b.rank);
    const index = scoped.findIndex((item) => item.channelId === channelId && item.model === model && (item.sourceType || 'CHANNEL') === sourceType);
    const targetIndex = index + delta;
    if (index < 0 || targetIndex < 0 || targetIndex >= scoped.length) return;
    const [moved] = scoped.splice(index, 1);
    scoped.splice(targetIndex, 0, moved);
    const other = (agent.modelPreferences || []).filter((item) => item.priorityType !== priorityType);
    const normalized = scoped.map((item, idx) => ({ ...item, rank: idx + 1 }));
    agent.modelPreferences = [...other, ...normalized];
    syncAgentDefaultModel(agent);
    await persistAgents();
    renderAgentWorkbench();
    renderAgentModelPool();
    renderAgents();
  };

  function updateModelPoolVisibility() {
    const emptyState = document.getElementById('modelPoolEmpty');
    const listContainer = document.getElementById('modelPoolList');
    const badge = document.getElementById('modelCountBadge');

    const models = getAvailableModelPool();
    const count = models.length;

    if (count === 0) {
      // 显示空状态
      if (emptyState) emptyState.style.display = 'flex';
      if (listContainer) listContainer.style.display = 'none';
      if (badge) {
        badge.textContent = '0 Active Models';
        badge.style.opacity = '0.5';
      }
    } else {
      // 显示模型列表
      if (emptyState) emptyState.style.display = 'none';
      if (listContainer) listContainer.style.display = 'block';
      if (badge) {
        badge.textContent = `${count} Active Model${count > 1 ? 's' : ''}`;
        badge.style.opacity = '1';
      }
    }
  }

  function renderAgentModelPool() {
    const container = document.getElementById('agentModelPool');
    if (!container) return;

    // 先更新空状态/列表可见性
    updateModelPoolVisibility();

    const preferences = getSelectedAgentConfig()?.modelPreferences || [];
    const rows = getAvailableModelPool();

    // 如果没有模型，清空容器内容
    if (rows.length === 0) {
      container.innerHTML = '';
      return;
    }

    container.innerHTML = rows.map((row) => {
      const assigned = preferences.find((item) => item.channelId === row.channelId && item.model === row.model && (item.sourceType || 'CHANNEL') === row.sourceType);
      const assignedLabel = assigned ? (assigned.priorityType === 'PRIMARY' ? `首选 #${assigned.rank}` : `降级 #${assigned.rank}`) : '未分配';
      return `
        <div class="agent-model-row">
          <div>
            <div class="agent-model-name">${row.model}</div>
            <div class="agent-model-meta">${row.channelName} · ${row.vendorType} · ${row.sourceType === 'OPEN_MODEL' ? '开源模型' : '渠道池'}</div>
          </div>
          <div class="agent-model-actions">
            <span class="tag">${assignedLabel}</span>
            <button class="btn-outline btn-sm" onclick="assignAgentPreference('${selectedAgentType}', ${row.channelId}, '${row.model}', '${row.sourceType}', 'PRIMARY')">设为首选</button>
            <button class="btn-outline btn-sm" onclick="assignAgentPreference('${selectedAgentType}', ${row.channelId}, '${row.model}', '${row.sourceType}', 'FALLBACK')">加入降级</button>
          </div>
        </div>
      `;
    }).join('');
  }

  window.toggleAgent = async (id) => {
    const ag = agents.find(a => a.id === id);
    if (ag) {
      ag.isEnabled = !ag.isEnabled;
      ag.status = ag.isEnabled ? 'ACTIVE' : 'DISABLED';
      await persistAgents();
      renderAgents();
    }
  };

  window.deleteAgent = async (id) => {
    agents = agents.filter(a => a.id !== id);
    await persistAgents();
    renderAgents();
  };

  window.editAgent = (id) => {
    const ag = agents.find(a => a.id === id);
    if (!ag) return;
    openAgentModal(ag);
  };

  window.copyText = (el) => {
    const text = el.textContent.trim();
    navigator.clipboard.writeText(text).then(() => {
      el.classList.add('copied');
      const orig = el.textContent;
      el.textContent = '✔ 已复制';
      setTimeout(() => {
        el.textContent = orig;
        el.classList.remove('copied');
      }, 1200);
    }).catch(() => {
      // 降级：选中文本
      const range = document.createRange();
      range.selectNodeContents(el);
      window.getSelection().removeAllRanges();
      window.getSelection().addRange(range);
    });
  };

  // ============================================================
  // 5. 渲染：Karma 面板
  // ============================================================
  function renderKarma() {
    const view = document.getElementById('view-karma');
    if (!view) return;

    const ratioValue = karmaData.ratio === Infinity ? '∞' : (karmaData.ratio || 0).toFixed(2);
    const ratioWidth = karmaData.ratio === Infinity ? 100 : Math.min((karmaData.ratio || 0) * 100, 100);
    const ratioState = karmaData.ratio === Infinity
      ? '<span class="tag">新手保护期</span>'
      : karmaData.ratio >= 0.5
        ? '<span class="tag tag-success">健康</span>'
        : karmaData.ratio >= 0.2
          ? '<span class="tag tag-warning">限速中</span>'
          : '<span class="tag tag-danger">已暂停</span>';
    const typeLabels = {
      'SEED_EARN': '<span class="tag tag-success">做种赚取</span>',
      'LEECH_SPEND': '<span class="tag tag-warning">吸血消耗</span>',
      'NEWBIE_BONUS': '<span class="tag">新手赠送</span>',
      'PENALTY': '<span class="tag tag-danger">作弊罚没</span>',
    };

    view.innerHTML = `
      <div class="karma-shell">
        <section class="stats-row">
          <div class="stat-card">
            <div class="stat-label">KARMA_BALANCE</div>
            <div class="stat-val">${karmaData.balance.toLocaleString()}</div>
          </div>
          <div class="stat-card">
            <div class="stat-label">TOTAL_SEEDED</div>
            <div class="stat-val">${karmaData.totalSeeded.toLocaleString()}</div>
          </div>
          <div class="stat-card">
            <div class="stat-label">TOTAL_LEECHED</div>
            <div class="stat-val">${karmaData.totalLeeched.toLocaleString()}</div>
          </div>
          <div class="stat-card">
            <div class="stat-label">REPUTATION</div>
            <div class="stat-val">${karmaData.reputation.toLocaleString()}</div>
          </div>
        </section>

        <section class="ratio-card">
          <div class="stat-label">SHARING_RATIO</div>
          <div class="ratio-value">${ratioValue}</div>
          <div class="ratio-status">${ratioState}</div>
          <div class="ratio-track"><div class="ratio-bar" style="width:${ratioWidth}%;"></div></div>
        </section>

        <section class="table-container">
          <table class="data-table">
            <thead>
              <tr><th>时间</th><th>事件</th><th>模型</th><th>变动</th><th>余额</th></tr>
            </thead>
            <tbody>
              ${karmaData.ledger.map(l => `
                <tr>
                  <td style="font-size:0.8rem;color:var(--text-dim)">${l.time}</td>
                  <td>${typeLabels[l.type] || l.type}</td>
                  <td style="font-size:0.82rem;color:var(--text-secondary)">${l.model}</td>
                  <td style="font-family:var(--font-mono);font-weight:600;color:${l.amount.startsWith('+') ? 'var(--success)' : 'var(--danger)'}">${l.amount}</td>
                  <td style="font-family:var(--font-mono);color:var(--text-secondary)">${l.balance}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </section>
      </div>
    `;
  }

  // 渲染：Karma 状态更新
  function updateKarmaStats(data) {
    karmaData.balance = data.balance || 0;
    karmaData.totalSeeded = data.totalSeeded || karmaData.totalSeeded || 0;
    karmaData.totalLeeched = data.totalLeeched || karmaData.totalLeeched || 0;
    karmaData.ratio = data.ratio ?? karmaData.ratio;
    karmaData.reputation = data.reputation || karmaData.reputation || 10000;
    renderTopbarStatus();
  }

  // 渲染：仲裁日志 (Tribunal Logs)
  function renderAuditLogs(logs) {
    const list = document.getElementById('view-logs');
    if (!list) return;
    const prefs = routeNotificationPrefs;
    const eventRows = routeSwitchEvents.slice().reverse();
    const routeSection = `
      <div class="section-title">路由切换提醒</div>
      <div class="route-notice-panel">
        <label class="route-pref-item">
          <input type="checkbox" ${prefs.popup_enabled ? 'checked' : ''} onchange="updateRouteNotificationPreference('popup_enabled', this.checked)">
          <span>弹窗提醒</span>
        </label>
        <label class="route-pref-item">
          <input type="checkbox" ${prefs.sound_enabled ? 'checked' : ''} onchange="updateRouteNotificationPreference('sound_enabled', this.checked)">
          <span>声音提醒</span>
        </label>
      </div>
      <div class="table-container" style="margin-top:16px;">
        <table class="data-table">
          <thead>
            <tr>
              <th>时间</th>
              <th>渠道</th>
              <th>结果</th>
              <th>失败类型</th>
              <th>原因</th>
            </tr>
          </thead>
          <tbody>
            ${eventRows.length === 0 ? `
              <tr>
                <td colspan="5" style="color:var(--text-dim);text-align:center;">暂无模型切换或停止记录</td>
              </tr>
            ` : eventRows.map(event => `
              <tr>
                <td style="font-size:0.8rem;color:var(--text-dim);">${new Date(event.created_at).toLocaleString('zh-CN')}</td>
                <td>${event.channel_name}</td>
                <td><span class="tag ${event.result === 'STOPPED' ? 'tag-danger' : 'tag-warning'}">${event.result === 'STOPPED' ? '已停止' : '已切换'}</span></td>
                <td><code>${event.failure_type || '-'}</code></td>
                <td style="max-width:420px;">${event.failure_reason || '-'}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;

    if (!Array.isArray(logs) || logs.length === 0) {
      list.innerHTML = `
        ${routeSection}
        <div class="empty-state" style="text-align:center;padding:48px;color:var(--text-dim);">
          <div class="empty-icon" style="font-size:3rem;margin-bottom:16px;">📋</div>
          <h3>暂无审计罚没记录</h3>
          <p>当前网络运行稳定，尚未发现作弊行为。</p>
        </div>
      `;
      return;
    }

    let rows = `
      ${routeSection}
      <div class="section-title">仲裁历史 (Anti-Cheat History)</div>
      <div class="table-container">
        <table class="data-table">
          <thead>
            <tr>
              <th>时间与判决 ID</th>
              <th>判决原因</th>
              <th>节点 ID</th>
              <th>处罚力度</th>
            </tr>
          </thead>
          <tbody>
            ${logs.map(log => {
              const parts = log.split(': ');
              return `
                <tr>
                  <td><code>${parts[0] || 'Unknown'}</code></td>
                  <td><span class="tag tag-danger">作弊行为</span> ${parts[2] || 'Tribunal Fail'}</td>
                  <td><code>PEER-SEEDER-999</code></td>
                  <td style="color:var(--danger);font-weight:700;">-${parts[1] || '50,000'} Karma</td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
      </div>
    `;
    list.innerHTML = rows;
  }

  window.updateRouteNotificationPreference = (field, value) => {
    routeNotificationPrefs = { ...routeNotificationPrefs, [field]: value };
    saveRouteNotificationPreferences();
  };

  // 渲染：算力市场全景
  function renderMarket(data) {
    const supplyList = document.getElementById('marketSupplyList');
    const demandList = document.getElementById('marketDemandList');
    const pricingList = document.getElementById('marketPricingList');
    
    if (supplyList) {
      supplyList.innerHTML = `
        <div style="display:flex; justify-content:space-between; padding:8px 0; border-bottom:1px solid rgba(255,255,255,0.05);">
           <span>gpt-4o</span> <span class="tag tag-karma">52 Nodes</span>
        </div>
        <div style="display:flex; justify-content:space-between; padding:8px 0; border-bottom:1px solid rgba(255,255,255,0.05);">
           <span>claude-3-5-sonnet</span> <span class="tag tag-karma">41 Nodes</span>
        </div>
        <div style="display:flex; justify-content:space-between; padding:8px 0;">
           <span>gpt-4-turbo</span> <span class="tag tag-karma">18 Nodes</span>
        </div>
      `;
    }

    if (demandList) {
      demandList.innerHTML = `
        <div style="display:flex; justify-content:space-between; padding:8px 0; border-bottom:1px solid rgba(255,255,255,0.05);">
           <span>gpt-4o-mini</span> <span class="tag">高频请求</span>
        </div>
        <div style="display:flex; justify-content:space-between; padding:8px 0; border-bottom:1px solid rgba(255,255,255,0.05);">
           <span>claude-3-5-sonnet</span> <span class="tag">高价值会话</span>
        </div>
        <div style="display:flex; justify-content:space-between; padding:8px 0;">
           <span>gemini-1.5-flash</span> <span class="tag">低延迟优先</span>
        </div>
      `;
    }
    
    if (pricingList && data.pricing) {
      pricingList.innerHTML = data.pricing.map(p => `
        <tr>
          <td><strong>${p.model}</strong> <span class="tag">${p.tier}</span></td>
          <td>${p.in_k} <small>Karma</small></td>
          <td>${p.out_k} <small>Karma</small></td>
          <td>${Math.floor(Math.random() * 5000) + 1000}K</td>
          <td><span class="tag-karma">${p.priority}</span></td>
        </tr>
      `).join('');
    }

    const sCount = document.getElementById('marketSeederCount');
    const lCount = document.getElementById('marketLeecherCount');
    if (sCount) sCount.textContent = data.seeders;
    if (lCount) lCount.textContent = data.leechers;
  }

  // 渲染：排行榜
  function renderLeaderboard(winners) {
    const container = document.getElementById('marketLeaderboard');
    if (!container) return;

    if (!Array.isArray(winners) || winners.length === 0) {
      container.innerHTML = `<div style="grid-column:1/-1;text-align:center;padding:48px;color:var(--text-dim);">NO_SOVEREIGN_NODES_ACTIVE</div>`;
      return;
    }

    container.innerHTML = winners.map(w => `
      <div class="stat-card" style="border:1px solid rgba(16, 185, 129, 0.1); background:rgba(16, 185, 129, 0.02); min-width:0;">
         <div class="stat-label">RANK #${w.rank}</div>
         <div class="stat-val" style="font-size:1.1rem; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${w.node}</div>
         <div style="font-size:0.75rem; color:var(--text-secondary); font-family:var(--font-mono); margin-top:4px;">${w.score.toLocaleString()} KARMA_CONTRIB</div>
      </div>
    `).join('');
  }

  // 渲染：黑名单
  function renderBlacklist(losers) {
    const container = document.getElementById('marketBlacklist');
    if (!container) return;
    if (!losers || losers.length === 0) return;

    // 添加在排行榜下方
    const blHTML = losers.map(l => `
      <div class="stat-card" style="border:1px solid rgba(244, 63, 94, 0.1); background:rgba(244, 63, 94, 0.02);">
         <div class="stat-label" style="color:var(--danger)">TERMINATED #${l.rank}</div>
         <div class="stat-val" style="font-size:1rem; color:var(--danger)">${l.node}</div>
         <div style="font-size:0.7rem; color:var(--text-dim); margin-top:4px;">${l.reason}</div>
      </div>
    `).join('');
    
    container.insertAdjacentHTML('beforeend', blHTML);
  }

  // 渲染：邀请信息
  function renderInvite(data) {
    const codeEl = document.getElementById('inviteCodeVal');
    const slotEl = document.getElementById('inviteSlotCount');
    if (codeEl) codeEl.value = data.invite_code || 'TOKEN-INV-XXXX';
    if (slotEl) slotEl.textContent = `可用名额: ${data.count}/${data.limit}`;
  }

  function renderSeeding() {
    const list = document.getElementById('seedingList');
    if (!list) return;
    
    const rows = openModels.map((item) => {
      const tier = getModelTier(item.modelName);
      const tierClass = tierTagClass[tier.tier];
      const karmaRate = tier.isFree ? '<span style="color:var(--text-dim)">共享免费模型</span>' : `In: ${tier.inputK} / Out: ${tier.outputK}`;
      return `
        <tr>
          <td style="font-weight: 500">${item.name}</td>
          <td><code style="font-size: 0.82rem;">${item.modelName}</code></td>
          <td><span class="tag ${tierClass}">${item.runtime}</span></td>
          <td style="font-size: 0.82rem; font-family: 'JetBrains Mono'">${karmaRate}</td>
          <td style="font-size: 0.82rem;">${item.qpsLimit} req/s</td>
          <td>
            <div class="toggle-switch">
              <input type="checkbox" ${item.isShared ? 'checked' : ''} onchange="toggleSeeding(${item.id})">
              <span class="slider round"></span>
            </div>
          </td>
        </tr>
      `;
    }).join('');
    list.innerHTML = rows || '<tr><td colspan="6"><div class="empty-inline">还没有开源模型实例可加入互助共享。</div></td></tr>';
  }

  window.toggleSeeding = (openModelId) => {
    const model = openModels.find((item) => item.id === openModelId);
    if (model) {
      model.isShared = !model.isShared;
      persistOpenModels();
      renderOpenModels();
      renderSeeding();
    }
  };

  // 做种主开关 -> 启动全屏覆盖层
  const seedingSwitch = document.getElementById('seedingMasterSwitch');
  const sandboxPanel = document.getElementById('sandboxPanel');
  const modeIndicator = document.getElementById('modeIndicator');

  if (seedingSwitch) {
    seedingSwitch.addEventListener('change', (e) => {
      if (e.target.checked) {
        sandboxPanel.style.display = 'block';
        modeIndicator.innerHTML = '<div class="mode-dot seeding-mode"></div><span>互助做种模式</span>';
        // 启动全屏做种覆盖层
        startSeedingOverlay();
      } else {
        sandboxPanel.style.display = 'none';
        modeIndicator.innerHTML = '<div class="mode-dot gateway-mode"></div><span>私有网关模式</span>';
        stopSeedingOverlay();
      }
    });
  }

  // ============================================================
  // 7. 导航切换
  // ============================================================
  const navItems = document.querySelectorAll('.sidebar .nav-item');
  const sections = document.querySelectorAll('.view-section');
  const pageTitle = document.getElementById('pageTitle');
  const btnPageAction = document.getElementById('btnPageAction');

  const pageTitles = {
    agents: '智能体配置',
    gateway: '网关服务',
    models: '本地模型管理',
    sharing: '算力共享与 Karma',
    stats: '数据统计',
    logs: '调用日志',
    terminal: '本地终端',
    settings: '设置',
  };

  const pageActions = {
    agents: { text: '+ 新增网关', show: true },
    gateway: { text: '+ 新增渠道', show: true },
    models: { text: '+ 配置本地实例', show: true },
    sharing: { text: '', show: false },
    stats: { text: '', show: false },
    logs: { text: '', show: false },
    terminal: { text: '', show: false },
    settings: { text: '', show: false },
  };


  document.querySelectorAll('[data-channel-filter]').forEach((button) => {
    button.addEventListener('click', () => {
      currentChannelFilter = button.getAttribute('data-channel-filter') || 'ALL';
      document.querySelectorAll('[data-channel-filter]').forEach((item) => item.classList.remove('is-active'));
      button.classList.add('is-active');
      renderChannels();
    });
  });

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

      sections.forEach(s => s.style.display = s.id === 'view-' + target ? 'block' : 'none');

      pageTitle.textContent = pageTitles[target] || target;
      
      const action = pageActions[target] || { show: false };
      btnPageAction.style.display = action.show ? 'block' : 'none';
      btnPageAction.textContent = action.text;

      // 切换到对应 view 时触发渲染
      if (target === 'gateway') {
        renderChannels();
        renderTokens();
      }
      if (target === 'models') renderOpenModels();
      if (target === 'sharing') {
        // 默认显示第一个子页签
        const activeTab = document.querySelector('.tab-btn.active');
        if (activeTab) {
          const subtarget = activeTab.getAttribute('data-subtarget');
          switchSharingSubView(subtarget);
        } else {
          switchSharingSubView('sharing-market');
        }
      }
      if (target === 'agents') {
        renderAgents();
        renderAgentWorkbench();
        renderAgentModelPool();
      }
    });
  });

  // ============================================================
  // 7.1 算力共享子页签切换
  // ============================================================
  function switchSharingSubView(subtarget) {
    document.querySelectorAll('.subview-content').forEach(v => v.style.display = 'none');
    const targetEl = document.getElementById('subview-' + subtarget);
    if (targetEl) targetEl.style.display = 'block';

    if (subtarget === 'sharing-market') {
      renderMarket({ seeders: 0, leechers: 0, tps: 0, pricing: [] });
      refreshAllData();
    }
    if (subtarget === 'sharing-karma') renderKarma();
    if (subtarget === 'sharing-seeding') renderSeeding();
  }

  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const subtarget = btn.getAttribute('data-subtarget');
      document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      switchSharingSubView(subtarget);
    });
  });

  // 绑定全局按钮到新的 ID
  const btnAddNewChannel = document.getElementById('btnAddNewChannel');
  if (btnAddNewChannel) {
    btnAddNewChannel.onclick = () => {
      const modal = document.getElementById('channelModal');
      if (modal) modal.classList.add('active');
    };
  }

  const btnAddNewOpenModel = document.getElementById('btnAddNewOpenModel');
  if (btnAddNewOpenModel) {
    btnAddNewOpenModel.onclick = () => {
      const modal = document.getElementById('openModelModal');
      if (modal) modal.classList.add('active');
    };
  }

  // 修改 btnPageAction 的点击行为，使其适配当前页面
  if (btnPageAction) {
    btnPageAction.onclick = () => {
      const activeNav = document.querySelector('.nav-item.active');
      const target = activeNav?.getAttribute('data-target');
      if (target === 'agents') {
        // 触发新增智能体网关
        const am = document.getElementById('agentModal');
        if (am) {
          am.classList.add('active');
          if (typeof resetAgentForm === 'function') resetAgentForm();
        }
      } else if (target === 'gateway') {
        const modal = document.getElementById('channelModal');
        if (modal) modal.classList.add('active');
      } else if (target === 'models') {
        const modal = document.getElementById('openModelModal');
        if (modal) modal.classList.add('active');
      }
    };
  }


  // ============================================================
  // 8. 弹窗逻辑
  // ============================================================
  const channelModal = document.getElementById('channelModal');
  const openModelModal = document.getElementById('openModelModal');
  const agentModal = document.getElementById('agentModal');

  // 模型矩阵
  const commonModels = [
    "gpt-4o", "gpt-4-turbo", "gpt-3.5-turbo", "gpt-4o-mini",
    "claude-3-5-sonnet", "claude-3-opus", "claude-3-haiku",
    "gemini-1.5-pro", "gemini-1.5-flash", "gemini-1.0-pro-free"
  ];

  function buildModelMatrix() {
    const container = document.getElementById('modelMatrixContainer');
    if (!container) return;
    container.innerHTML = commonModels.map(m => {
      const tier = getModelTier(m);
      const tierClass = tierTagClass[tier.tier];
      return `
        <label class="model-cb-label">
          <input type="checkbox" class="model-cb" value="${m}">
          ${m} <span class="tag ${tierClass}" style="margin-left:4px;font-size:0.62rem;">T-${tier.tier}</span>
        </label>
      `;
    }).join('');
  }
  buildModelMatrix();

  window.selectAllModels = (check) => {
    document.querySelectorAll('.model-cb').forEach(cb => cb.checked = check);
  };

  // 自定义模型输入
  const customModelInput = document.getElementById('chCustomModel');
  if (customModelInput) {
    customModelInput.addEventListener('keypress', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        const val = customModelInput.value.trim();
        if (val && !commonModels.includes(val)) {
          commonModels.push(val);
          const container = document.getElementById('modelMatrixContainer');
          container.insertAdjacentHTML('beforeend', `
            <label class="model-cb-label">
              <input type="checkbox" class="model-cb" value="${val}" checked>
              <span style="color:var(--primary)">${val}</span> <span class="tag tag-tier-b" style="margin-left:4px;font-size:0.62rem;">自定义</span>
            </label>
          `);
        }
        customModelInput.value = '';
      }
    });
  }

  // 测速按钮
  const btnTestLatency = document.getElementById('btnTestLatency');
  if (btnTestLatency) {
    btnTestLatency.addEventListener('click', () => {
      btnTestLatency.textContent = "测速中...";
      setTimeout(() => {
        const latency = Math.floor(Math.random() * 200) + 50;
        btnTestLatency.textContent = `⚡ ${latency}ms`;
        btnTestLatency.style.color = latency < 200 ? 'var(--success)' : 'var(--warning)';
      }, 800);
    });
  }

  // 页面顶部按钮行为分发
  btnPageAction.addEventListener('click', () => {
    const activeNav = document.querySelector('.nav-item.active');
    const target = activeNav ? activeNav.getAttribute('data-target') : '';
    
    if (target === 'channels') channelModal.classList.add('active');
    else if (target === 'open-models') openOpenModelModal(null);
    else if (target === 'agents') openAgentModal(null);
    else if (target === 'tokens') {
      tokens.unshift({
        id: tokens.length + 1,
        name: "新建令牌",
        key: "sk-tokennet-" + Math.random().toString(36).substring(2, 10).toUpperCase() + "...NEW",
        limit: 10000, used: 0, status: "ACTIVE"
      });
      persistTokens();
      renderTokens();
    }
  });

  // 渠道弹窗保存
  document.getElementById('btnCancel')?.addEventListener('click', () => channelModal.classList.remove('active'));
  document.querySelectorAll('[data-close-modal]').forEach((button) => {
    button.addEventListener('click', () => {
      const modalId = button.getAttribute('data-close-modal');
      const modal = modalId ? document.getElementById(modalId) : null;
      if (modalId === 'openModelModal') resetOpenModelForm();
      if (modal) modal.classList.remove('active');
    });
  });
  const chTypeSelect = document.getElementById('chType');
  if (chTypeSelect) {
    chTypeSelect.addEventListener('change', () => {
      const val = chTypeSelect.value;
      const keyField = document.getElementById('fieldChApiKey');
      const sessionField = document.getElementById('fieldChSessionToken');
      
      if (['Grok Build', 'Cursor', 'Windsurf', 'Cline'].includes(val)) {
        keyField.style.display = 'none';
        sessionField.style.display = 'block';
      } else if (val === 'Local') {
        keyField.style.display = 'none';
        sessionField.style.display = 'none';
      } else {
        keyField.style.display = 'block';
        sessionField.style.display = 'none';
      }
    });
  }

  document.getElementById('btnSave')?.addEventListener('click', () => {
    const btn = document.getElementById('btnSave');
    btn.textContent = "处理中..."; btn.style.opacity = '0.7';
    
    setTimeout(() => {
      let selectedModels = [];
      document.querySelectorAll('.model-cb:checked').forEach(cb => selectedModels.push(cb.value));
      
      const type = document.getElementById('chType')?.value || "custom";
      const channelData = {
        id: channels.length + 1,
        name: document.getElementById('chName')?.value || "自定义渠道",
        vendor_type: type,
        vendorType: type,
        models: selectedModels.length > 0 ? selectedModels : ["*"],
        weight: parseInt(document.getElementById('chWeight')?.value) || 10,
        status: "ACTIVE",
        is_seeding: false,
        isSeeding: false,
        qps_limit: parseInt(document.getElementById('chQPS')?.value) || 5,
        qpsLimit: parseInt(document.getElementById('chQPS')?.value) || 5,
        apiKey: document.getElementById('chApiKey')?.value || '',
        sessionToken: document.getElementById('chSessionToken')?.value || '',
      };
      
      channels.push(channelData);
      persistChannels();
      renderChannels();
      channelModal.classList.remove('active');
      btn.textContent = "保存配置"; btn.style.opacity = '1';
      
      // 清空表单
      document.getElementById('chName').value = '';
      document.getElementById('chApiKey').value = '';
      document.getElementById('chSessionToken').value = '';
      
      if (btnTestLatency) {
        btnTestLatency.textContent = "⚡ 连通测速";
        btnTestLatency.style.color = '';
      }
    }, 600);
  });

  document.getElementById('btnSaveOpenModel')?.addEventListener('click', async () => {
    const payload = {
      id: currentEditingOpenModelId || openModels.length + 1,
      name: document.getElementById('omName')?.value || '未命名开源模型',
      runtime: document.getElementById('omRuntime')?.value || 'Custom',
      endpoint: document.getElementById('omEndpoint')?.value || '',
      apiKey: document.getElementById('omApiKey')?.value || '',
      modelName: document.getElementById('omModelName')?.value || 'custom-open-model',
      contextWindow: parseInt(document.getElementById('omContextWindow')?.value, 10) || 8192,
      qpsLimit: parseInt(document.getElementById('omQps')?.value, 10) || 1,
      quotaLimit: parseInt(document.getElementById('omQuotaLimit')?.value, 10) || 0,
      quotaUsed: currentEditingOpenModelId
        ? (openModels.find((item) => item.id === currentEditingOpenModelId)?.quotaUsed || 0)
        : 0,
      avgLatencyMs: currentEditingOpenModelId
        ? (openModels.find((item) => item.id === currentEditingOpenModelId)?.avgLatencyMs || 0)
        : 0,
      status: 'ACTIVE',
      isEnabled: document.getElementById('omEnabledSwitch')?.checked ?? true,
      isShared: document.getElementById('omSharedSwitch')?.checked ?? false,
    };

    if (currentEditingOpenModelId) {
      openModels = openModels.map((item) => item.id === currentEditingOpenModelId ? payload : item);
    } else {
      openModels.unshift(payload);
    }
    await persistOpenModels();
    renderOpenModels();
    renderChannels();
    renderSeeding();
    renderAgentModelPool();
    resetOpenModelForm();
    openModelModal?.classList.remove('active');
  });

  // Agent 弹窗逻辑
  let currentEditingAgentId = null;
  let currentMappings = [];

  function openAgentModal(ag) {
    currentEditingAgentId = ag ? ag.id : null;
    const catalog = agentCatalog.find((item) => item.key === (ag ? ag.agentType : selectedAgentType)) || agentCatalog[agentCatalog.length - 1];
    document.getElementById('agName').value = ag ? ag.name : '';
    document.getElementById('agType').value = ag ? ag.agentType : selectedAgentType;
    document.getElementById('agRoute').value = ag ? (ag.routePath || ag.route || '') : catalog.route;
    document.getElementById('agBaseUrl').value = ag ? (ag.baseUrl || ag.base_url || '') : '';
    document.getElementById('agApiKey').value = ag ? (ag.apiKey || ag.api_key || '') : '';
    document.getElementById('agDefaultModel').value = ag ? (ag.defaultModel || ag.default_model || '') : '';
    document.getElementById('agEnableSwitch').checked = ag ? (ag.isEnabled ?? ag.is_enabled ?? ag.status === 'ACTIVE') : true;
    document.getElementById('agModalTitle').textContent = ag ? `编辑: ${ag.name}` : '新建智能体专属网关';
    document.getElementById('btnAgSave').textContent = ag ? '保存修改' : '创建路由';

    const badge = document.getElementById('agPresetBadge');
    badge.style.display = 'none';

    // 加载模型映射
    if (ag && ag.modelMap) {
      currentMappings = Object.entries(ag.modelMap).map(([from, to]) => ({ from, to }));
    } else {
      currentMappings = [];
    }
    renderMappingList();

    agentModal.classList.add('active');
  }

  // 模型映射列表渲染
  function renderMappingList() {
    const container = document.getElementById('modelMappingList');
    if (!container) return;

    const allModels = [
      'gpt-4o', 'gpt-4-turbo', 'gpt-4', 'gpt-4o-mini', 'gpt-3.5-turbo',
      'claude-3-5-sonnet', 'claude-3-opus', 'claude-3-haiku',
      'gemini-1.5-pro', 'gemini-1.5-flash',
    ];

    if (currentMappings.length === 0) {
      container.innerHTML = '<div style="font-size:0.78rem;color:var(--text-dim);padding:8px 0;">无映射规则 (终端请求的模型名将原样转发)</div>';
      return;
    }

    container.innerHTML = currentMappings.map((m, i) => {
      const fromOptions = allModels.map(mod =>
        `<option value="${mod}" ${mod === m.from ? 'selected' : ''}>${mod}</option>`
      ).join('');
      const toOptions = allModels.map(mod =>
        `<option value="${mod}" ${mod === m.to ? 'selected' : ''}>${mod}</option>`
      ).join('');

      return `
        <div class="mapping-row">
          <select onchange="updateMapping(${i}, 'from', this.value)">
            <option value="*">通配 *</option>
            ${fromOptions}
          </select>
          <span class="mapping-arrow">→</span>
          <select onchange="updateMapping(${i}, 'to', this.value)">
            ${toOptions}
          </select>
          <button class="mapping-remove" onclick="removeMapping(${i})" title="删除">×</button>
        </div>
      `;
    }).join('');
  }

  window.updateMapping = (index, field, value) => {
    if (currentMappings[index]) currentMappings[index][field] = value;
  };

  window.removeMapping = (index) => {
    currentMappings.splice(index, 1);
    renderMappingList();
  };

  document.getElementById('btnAddMapping')?.addEventListener('click', () => {
    currentMappings.push({ from: 'gpt-4', to: 'gpt-4o' });
    renderMappingList();
  });

  document.getElementById('btnAgCancel')?.addEventListener('click', () => {
    agentModal.classList.remove('active');
    currentEditingAgentId = null;
  });

  document.getElementById('btnAgSave')?.addEventListener('click', () => {
    const btn = document.getElementById('btnAgSave');
    btn.textContent = '处理中...';
    btn.style.opacity = '0.7';

    setTimeout(() => {
      const modelMap = {};
      currentMappings.forEach(m => { if (m.from && m.to) modelMap[m.from] = m.to; });

      const name = document.getElementById('agName')?.value || '未命名';
      const agentType = document.getElementById('agType')?.value || selectedAgentType;
      const routePath = document.getElementById('agRoute')?.value || '/v1/new';
      const baseUrl = document.getElementById('agBaseUrl')?.value?.trim() || '';
      const apiKey = document.getElementById('agApiKey')?.value?.trim() || '';
      const defaultModel = document.getElementById('agDefaultModel')?.value?.trim() || '';
      const isEnabled = document.getElementById('agEnableSwitch')?.checked;

      if (currentEditingAgentId) {
        // 编辑模式
        const ag = agents.find(a => a.id === currentEditingAgentId);
        if (ag) {
          ag.name = name;
          ag.agentType = agentType;
          ag.route = routePath;
          ag.routePath = routePath;
          ag.provider = '';
          ag.isEnabled = isEnabled;
          ag.status = isEnabled ? 'ACTIVE' : 'DISABLED';
          ag.modelMap = modelMap;
          ag.baseUrl = baseUrl;
          ag.apiKey = apiKey;
          ag.defaultModel = defaultModel;
        }
      } else {
        // 新建
        agents.push({
          id: agents.length + 1,
          name,
          agentType,
          route: routePath,
          routePath,
          provider: '',
          isEnabled,
          status: isEnabled ? 'ACTIVE' : 'DISABLED',
          modelMap,
          baseUrl,
          apiKey,
          defaultModel,
        });
      }

      persistAgents();

      const isAutoConfig = document.getElementById('agConfigAuto')?.checked;

      if (isTauri && isEnabled && isAutoConfig) {
        invoke('inject_agent_config', { agentType: agentType, routePath: routePath })
          .then(msg => {
            console.log("[AGENT INJECT SUCCESS]", msg);
          })
          .catch(err => {
            console.warn("[AGENT INJECT WARN]", err);
          });
      } else if (isEnabled && !isAutoConfig) {
        // 手动模式
        const fullUrl = `http://127.0.0.1:18080${routePath}`;
        alert(`【开启手动配置模式】\n\n请在您的客户端 (${agentType}) 中配置以下信息：\n\n自定义 Base URL: ${fullUrl}\nAPI Key: tk-dummy\n\n注意：TokenNet 将接管请求并使用您配置的多活账号池。`);
      }

      renderAgents();
      renderAgentWorkbench();
      renderAgentModelPool();
      agentModal.classList.remove('active');
      btn.textContent = currentEditingAgentId ? '保存修改' : '创建路由';
      btn.style.opacity = '1';
      currentEditingAgentId = null;
    }, 500);
  });

  // ============================================================
  // 9. 全局开关
  // ============================================================
  const masterSwitch = document.getElementById('masterSwitch');
  const masterLabel = document.getElementById('masterSwitchLabel');
  const statusDot = document.getElementById('globalStatusDot');
  const statusText = document.getElementById('globalStatusText');

  masterSwitch?.addEventListener('change', (e) => {
    if (e.target.checked) {
      masterLabel.textContent = '网关：已启动';
      statusDot.className = 'status-indicator online';
      statusText.textContent = '本地网关运行中';
    } else {
      masterLabel.textContent = '网关：已挂起';
      masterLabel.style.color = 'var(--danger)';
      statusDot.className = 'status-indicator';
      statusText.textContent = '服务已脱机';
    }
  });

  // ============================================================
  // 10. 初始化
  // ============================================================
  renderChannels();
  renderTokens();
  renderAgents();
  updateModelPoolVisibility(); // 初始化模型池空状态

  // ============================================================
  // 11. 全屏做种引擎 (Canvas 粒子动效 + 状态机)
  // ============================================================
  let seedAnimFrame = null;
  let seedStartTime = null;
  let seedUptimeInterval = null;
  let seedSimInterval = null;
  let seedPaused = false;
  let seedSessionData = { karma: 0, inputTokens: 0, outputTokens: 0, swaps: 0, served: 0 };

  // 粒子系统
  const peers = []; // 轨道上的买家节点
  const particles = []; // 飞行中的交易粒子
  const tradeFlashes = []; // 成交闪光

  function startSeedingOverlay() {
    const overlay = document.getElementById('seedingOverlay');
    overlay.classList.add('active');
    seedPaused = false;
    seedStartTime = Date.now();
    seedSessionData = { karma: 0, inputTokens: 0, outputTokens: 0, swaps: 0, served: 0 };
    
    if (isTauri) {
      invoke('start_seeding').catch(console.error);
    }

    // 设置中心模型标签
    const seedingModels = openModels
      .filter((item) => item.isEnabled && item.isShared)
      .map((item) => item.modelName);
    document.getElementById('seedCenterModels').textContent = seedingModels.slice(0, 3).join(' · ') || '无做种模型';

    // 初始化轨道 Peer 节点
    initPeers();

    // 启动 Canvas 动画
    const canvas = document.getElementById('seedCanvas');
    const container = canvas.parentElement;
    canvas.width = container.clientWidth * 2;
    canvas.height = container.clientHeight * 2;
    const ctx = canvas.getContext('2d');
    ctx.scale(2, 2); // Retina

    function animate() {
      if (!overlay.classList.contains('active')) return;
      const w = canvas.width / 2, h = canvas.height / 2;
      ctx.clearRect(0, 0, w, h);
      const cx = w / 2, cy = h / 2;
      const t = Date.now() * 0.001;

      // 绘制中心光晕
      const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, 120);
      grad.addColorStop(0, seedPaused ? 'rgba(245, 158, 11, 0.12)' : 'rgba(52, 211, 153, 0.15)');
      grad.addColorStop(1, 'transparent');
      ctx.fillStyle = grad;
      ctx.beginPath(); ctx.arc(cx, cy, 120, 0, Math.PI * 2); ctx.fill();

      // 绘制同心轨道
      [100, 160].forEach(r => {
        ctx.strokeStyle = 'rgba(255,255,255,0.03)';
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
      });

      // 绘制 Peer 节点
      peers.forEach(peer => {
        if (!seedPaused) peer.angle += peer.speed;
        const px = cx + Math.cos(peer.angle) * peer.orbit;
        const py = cy + Math.sin(peer.angle) * peer.orbit;
        peer.x = px; peer.y = py;

        // 连接线（活跃时）
        if (peer.active) {
          ctx.strokeStyle = 'rgba(96, 165, 250, 0.2)';
          ctx.lineWidth = 1;
          ctx.setLineDash([4, 4]);
          ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(px, py); ctx.stroke();
          ctx.setLineDash([]);
        }

        // Peer 节点圆
        const nodeGrad = ctx.createRadialGradient(px, py, 0, px, py, 12);
        nodeGrad.addColorStop(0, peer.active ? 'rgba(96, 165, 250, 0.6)' : 'rgba(148, 163, 184, 0.3)');
        nodeGrad.addColorStop(1, 'transparent');
        ctx.fillStyle = nodeGrad;
        ctx.beginPath(); ctx.arc(px, py, 12, 0, Math.PI * 2); ctx.fill();

        ctx.fillStyle = peer.active ? '#60a5fa' : 'rgba(148, 163, 184, 0.5)';
        ctx.beginPath(); ctx.arc(px, py, 4, 0, Math.PI * 2); ctx.fill();

        // Peer 标签
        ctx.fillStyle = peer.active ? 'rgba(96, 165, 250, 0.7)' : 'rgba(148, 163, 184, 0.3)';
        ctx.font = '9px JetBrains Mono, monospace';
        ctx.textAlign = 'center';
        ctx.fillText(peer.label, px, py + 18);
      });

      // 绘制交易粒子
      for (let i = particles.length - 1; i >= 0; i--) {
        const p = particles[i];
        p.progress += 0.015;
        if (p.progress >= 1) { particles.splice(i, 1); continue; }

        const eased = 1 - Math.pow(1 - p.progress, 3);
        const ppx = p.sx + (p.ex - p.sx) * eased;
        const ppy = p.sy + (p.ey - p.sy) * eased;

        // 粒子拖尾
        ctx.fillStyle = `rgba(168, 85, 247, ${0.6 * (1 - p.progress)})`;
        ctx.beginPath(); ctx.arc(ppx, ppy, 3 * (1 - p.progress * 0.5), 0, Math.PI * 2); ctx.fill();

        // 发光
        const pGrad = ctx.createRadialGradient(ppx, ppy, 0, ppx, ppy, 10);
        pGrad.addColorStop(0, `rgba(168, 85, 247, ${0.3 * (1 - p.progress)})`);
        pGrad.addColorStop(1, 'transparent');
        ctx.fillStyle = pGrad;
        ctx.beginPath(); ctx.arc(ppx, ppy, 10, 0, Math.PI * 2); ctx.fill();
      }

      // 成交闪光
      for (let i = tradeFlashes.length - 1; i >= 0; i--) {
        const f = tradeFlashes[i];
        f.life -= 0.02;
        if (f.life <= 0) { tradeFlashes.splice(i, 1); continue; }
        const fGrad = ctx.createRadialGradient(f.x, f.y, 0, f.x, f.y, 30 * (1 - f.life));
        fGrad.addColorStop(0, `rgba(52, 211, 153, ${f.life * 0.4})`);
        fGrad.addColorStop(1, 'transparent');
        ctx.fillStyle = fGrad;
        ctx.beginPath(); ctx.arc(f.x, f.y, 30 * (1 - f.life), 0, Math.PI * 2); ctx.fill();
      }

      seedAnimFrame = requestAnimationFrame(animate);
    }
    animate();

    // 启动计时器
    seedUptimeInterval = setInterval(updateUptime, 1000);

    // 启动模拟数据流
    seedSimInterval = setInterval(() => {
      if (seedPaused) return;
      simulateSeedActivity();
    }, 3000 + Math.random() * 4000);

    // 初始模拟连接
    setTimeout(() => {
      document.getElementById('sdLatency').textContent = (60 + Math.floor(Math.random() * 80)) + ' ms';
      document.getElementById('sdPeerCount').textContent = peers.length;
      document.getElementById('seedStatusText').textContent = '等待 Peer 取种...';
    }, 1200);

    // 绑定按钮
    document.getElementById('btnSeedStop').onclick = () => {
      stopSeedingOverlay();
      const sSwitch = document.getElementById('seedingMasterSwitch');
      if (sSwitch) sSwitch.checked = false;
      const sPanel = document.getElementById('sandboxPanel');
      if (sPanel) sPanel.style.display = 'none';
      const mIndicator = document.getElementById('modeIndicator');
      if (mIndicator) mIndicator.innerHTML = '<div class="mode-dot gateway-mode"></div><span>私有网关模式</span>';
    };

    document.getElementById('btnSeedPause').onclick = () => {
      seedPaused = !seedPaused;
      const btn = document.getElementById('btnSeedPause');
      const pulse = document.querySelector('.seed-pulse');
      if (seedPaused) {
        btn.textContent = '▶ 恢复做种';
        pulse.classList.add('paused');
        pulse.classList.remove('active');
        document.getElementById('seedStatusText').textContent = '已手动暂停';
        document.getElementById('seedPauseBanner').style.display = 'flex';
        document.getElementById('seedPauseBannerText').textContent = '做种已暂停：用户手动暂停';
      } else {
        btn.textContent = '⏸ 暂停做种';
        pulse.classList.remove('paused');
        document.getElementById('seedStatusText').textContent = '等待 Peer 取种...';
        document.getElementById('seedPauseBanner').style.display = 'none';
      }
    };

    document.getElementById('btnSeedResume').onclick = () => {
      seedPaused = false;
      document.getElementById('btnSeedPause').textContent = '⏸ 暂停做种';
      document.querySelector('.seed-pulse').classList.remove('paused');
      document.getElementById('seedStatusText').textContent = '等待 Peer 取种...';
      document.getElementById('seedPauseBanner').style.display = 'none';
    };

    if (isTauri) {
      invoke('start_seeding').catch(console.error);
    }
  }

  function stopSeedingOverlay() {
    if (isTauri) {
      invoke('stop_seeding').catch(console.error);
    }
    const overlay = document.getElementById('seedingOverlay');
    overlay.classList.remove('active');
    if (seedAnimFrame) cancelAnimationFrame(seedAnimFrame);
    if (seedUptimeInterval) clearInterval(seedUptimeInterval);
    if (seedSimInterval) clearInterval(seedSimInterval);
    seedAnimFrame = null;
    peers.length = 0;
    particles.length = 0;
    tradeFlashes.length = 0;

    if (isTauri) {
      invoke('stop_seeding').catch(console.error);
    }
  }

  function initPeers() {
    peers.length = 0;
    const peerNames = ['Peer-A3F', 'Peer-7B2', 'Peer-E91', 'Peer-C5D', 'Peer-1F8', 'Peer-9A4'];
    peerNames.forEach((name, i) => {
      peers.push({
        label: name,
        angle: (Math.PI * 2 / peerNames.length) * i + Math.random() * 0.5,
        orbit: 100 + (i % 2) * 60,
        speed: 0.002 + Math.random() * 0.003,
        active: false,
        x: 0, y: 0,
      });
    });
  }

  function updateUptime() {
    if (!seedStartTime) return;
    const elapsed = Math.floor((Date.now() - seedStartTime) / 1000);
    const h = String(Math.floor(elapsed / 3600)).padStart(2, '0');
    const m = String(Math.floor((elapsed % 3600) / 60)).padStart(2, '0');
    const s = String(elapsed % 60).padStart(2, '0');
    document.getElementById('seedUptime').textContent = `运行时长 ${h}:${m}:${s}`;
  }

  function simulateSeedActivity() {
    // 随机选一个 peer 发起取种
    const peer = peers[Math.floor(Math.random() * peers.length)];
    peer.active = true;

    const canvas = document.getElementById('seedCanvas');
    const w = canvas.width / 4, h = canvas.height / 4;
    const cx = w, cy = h;

    // 状态: 有人来取种了
    const pulse = document.querySelector('.seed-pulse');
    pulse.classList.add('active');
    document.getElementById('seedStatusText').textContent = `${peer.label} 正在取种...`;

    // 发射交易粒子 (从中心到 peer)
    particles.push({
      sx: cx, sy: cy,
      ex: peer.x / 2, ey: peer.y / 2,
      progress: 0,
    });

    // 模拟 token 消耗和 karma 获取
    const inTok = Math.floor(500 + Math.random() * 3000);
    const outTok = Math.floor(200 + Math.random() * 5000);
    const karmaEarn = Math.floor(inTok * 0.005 + outTok * 0.015);

    seedSessionData.inputTokens += inTok;
    seedSessionData.outputTokens += outTok;
    seedSessionData.karma += karmaEarn;
    seedSessionData.swaps += 1;
    seedSessionData.served += 1;

    // 更新看板
    document.getElementById('sdSessionKarma').textContent = '+' + seedSessionData.karma.toLocaleString();
    document.getElementById('sdInputTokens').textContent = seedSessionData.inputTokens.toLocaleString();
    document.getElementById('sdOutputTokens').textContent = seedSessionData.outputTokens.toLocaleString();
    document.getElementById('sdSwapCount').textContent = seedSessionData.swaps;
    document.getElementById('sdServedCount').textContent = seedSessionData.served;

    // 随机更新网络指标
    document.getElementById('sdLatency').textContent = (40 + Math.floor(Math.random() * 100)) + ' ms';
    document.getElementById('sdUpBandwidth').textContent = (Math.random() * 50 + 10).toFixed(1) + ' KB/s';
    document.getElementById('sdDownBandwidth').textContent = (Math.random() * 20 + 5).toFixed(1) + ' KB/s';

    // 额度消耗模拟 (预留 1-3%)
    const reservePct = 1 + Math.floor(Math.random() * 3);
    const usedPct = Math.min(seedSessionData.served * 2, 100 - reservePct);
    const availPct = 100 - reservePct - usedPct;
    document.getElementById('sdReserveFill').style.width = Math.max(availPct, 0) + '%';
    document.getElementById('sdReserveZone').style.width = reservePct + '%';
    document.getElementById('sdAvailPct').textContent = Math.max(availPct, 0) + '%';
    document.getElementById('sdReservePct').textContent = reservePct + '%';
    document.getElementById('sdReserveRate').textContent = reservePct + '%';

    // 额度低告警 → 自动暂停
    if (availPct <= 5 && availPct > 0) {
      document.getElementById('sdQuotaRemain').textContent = '⚠️ 即将耗尽';
      document.getElementById('sdQuotaRemain').style.color = 'var(--warning)';
    }
    if (availPct <= 0) {
      seedPaused = true;
      document.getElementById('seedPauseBanner').style.display = 'flex';
      document.getElementById('seedPauseBannerText').textContent = '做种已暂停：额度已耗尽，预留缓冲保护生效';
      document.getElementById('seedStatusText').textContent = '额度耗尽，做种已自动暂停';
      document.querySelector('.seed-pulse').classList.add('paused');
      document.querySelector('.seed-pulse').classList.remove('active');
      document.getElementById('btnSeedPause').textContent = '▶ 恢复做种';
      return;
    }

    // 随机网络异常 (5%概率)
    if (Math.random() < 0.05) {
      const errors = ['上游 API 超时', '429 限速', 'SSL 握手失败', '连接被重置'];
      const err = errors[Math.floor(Math.random() * errors.length)];
      document.getElementById('sdLastError').textContent = err;
      document.getElementById('sdErrorRate').innerHTML = '<span class="tag tag-warning">' + (Math.random() * 5).toFixed(1) + '%</span>';

      // 故障率过高 → 自动暂停
      if (Math.random() < 0.3) {
        seedPaused = true;
        document.getElementById('seedPauseBanner').style.display = 'flex';
        document.getElementById('seedPauseBannerText').textContent = `做种已暂停：${err}`;
        document.getElementById('seedStatusText').textContent = '网络异常，做种已暂停';
        document.querySelector('.seed-pulse').classList.add('paused');
        document.querySelector('.seed-pulse').classList.remove('active');
        document.getElementById('btnSeedPause').textContent = '▶ 恢复做种';
        return;
      }
    }

    // 成交闪光
    setTimeout(() => {
      tradeFlashes.push({ x: cx, y: cy, life: 1 });
      // 显示浮动气泡
      showSeedBubble(`+${karmaEarn} Karma`);
    }, 800);

    // 2秒后恢复等待状态
    setTimeout(() => {
      peer.active = false;
      pulse.classList.remove('active');
      if (!seedPaused) {
        document.getElementById('seedStatusText').textContent = '等待 Peer 取种...';
      }
    }, 2500);
  }

  function showSeedBubble(text) {
    const bubble = document.getElementById('seedBubble');
    if (!bubble) return;
    bubble.textContent = text;
    bubble.style.display = 'block';
    bubble.style.top = '45%';
    bubble.style.left = '52%';
    bubble.style.animation = 'none';
    void bubble.offsetWidth; // reflow
    bubble.style.animation = 'bubblePop 2s ease-out forwards';
    setTimeout(() => { bubble.style.display = 'none'; }, 2100);
  }

  // ============================================================
  // Isolated Auth Window Logic
  // ============================================================
  const btnOpenIsolatedAuth = document.getElementById('btnOpenIsolatedAuth');
  if (btnOpenIsolatedAuth) {
    btnOpenIsolatedAuth.addEventListener('click', () => {
      const targetUrl = prompt("请输入要登录的服务入口地址：\n(如 https://grok.com, https://claude.ai/login)", "https://grok.com");
      if (!targetUrl) return;
      
      const accountName = prompt("请为这个隔离会话起一个标识名（例如 'grokbuild_acc_1'）：\nTokenNet 将根据此名称分配完全物理隔离的数据沙盒目录。", "grokbuild_acc_" + Math.floor(Math.random() * 1000));
      if (!accountName) return;

      if (isTauri) {
        invoke('open_isolated_auth_window', { targetUrl: targetUrl, accountName: accountName })
          .then(() => alert(`✅ 已成功拉起隔离容器：[${accountName}]。\n\n请在弹出的新窗口中完成独立登录，登录后打开开发者工具 (F12) 的 Application/Network 抓取所需的凭证内容。`))
          .catch(e => alert("拉起隔离环境失败：" + e));
      } else {
        alert("⚠️ 该功能需要 TokenNet 桌面端底层运行时支持。当前在浏览器页面预览，无法分离数据！");
      }
    });
  }

});
