// ============================================================
// TokenNet Desktop - Main Entry Point
// 模块化架构入口
// ============================================================

console.log('[App] TokenNet Desktop loading...');

// ── View loader ────────────────────────────────────────────
// Fetches a view HTML fragment and appends it to .main-content.
// Guards against double-loading by checking for the root element id.
async function loadView(name, rootId, container) {
  if (document.getElementById(rootId)) return; // already in DOM
  try {
    const bust = Date.now();
    const res = await fetch(`views/${name}.html?v=${bust}`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const html = await res.text();
    const host = document.createElement('div');
    host.innerHTML = html;
    while (host.firstChild) container.appendChild(host.firstChild);
  } catch (e) {
    console.error(`[App] Failed to load views/${name}.html:`, e);
  }
}

// 全局应用初始化
document.addEventListener('DOMContentLoaded', async () => {
  console.log('[App] DOMContentLoaded fired');
  console.log('[App] isTauri:', AppState.isTauri);

  // 1. 初始化状态管理（已在 state.js 中自动加载）
  console.log('[App] State loaded, currentLang:', AppState.currentLang);

  // 1b. 加载所有视图 HTML 片段到 .main-content
  const mainContent = document.querySelector('.main-content');
  if (mainContent) {
    await Promise.all([
      loadView('agents',   'view-agents',   mainContent),
      loadView('gateway',  'view-gateway',  mainContent),
      loadView('models',   'view-models',   mainContent),
      loadView('sharing',  'view-sharing',  mainContent),
      loadView('stats',    'view-stats',    mainContent),
      loadView('logs',     'view-logs',     mainContent),
      loadView('terminal', 'view-terminal', mainContent),
    ]);
    console.log('[App] All views loaded');
  }

  // 2. 初始化 UI 基础功能
  if (window.UIModule) {
    UIModule.init();
  }
  if (window.AccountModule) {
    AccountModule.loadTokens();
  }

  // 3. 初始化语言切换
  if (window.LanguageModule) {
    LanguageModule.init();
  }

  // 4. 初始化导航
  if (window.NavigationModule) {
    NavigationModule.init();
    NavigationModule.setupShortcuts();
  }

  // 5. 初始化各功能模块（网关和本地模型先于智能体，确保数据已加载）

  // 网关配置
  if (window.GatewayModule) {
    GatewayModule.init();
  }

  // 本地模型
  if (window.ModelsModule) {
    ModelsModule.init();
  }

  // 智能体配置（依赖 channels & openModels 已加载）
  if (window.AgentsModule) {
    AgentsModule.init();
  }

  // 算力共享
  if (window.SharingModule) {
    SharingModule.init();
  }

  // 数据统计
  if (window.StatsModule) {
    StatsModule.init();
  }

  // 加载设置页 HTML，再初始化相关模块
  await loadSettingsView();
  if (window.ConfirmDialog) ConfirmDialog.init();
  if (window.SettingsModule) SettingsModule.init();

  // 更新强调
  if (window.UpdateBadge) {
    UpdateBadge.init();
  }

  console.log('[App] All modules initialized successfully!');
  console.log('[App] TokenNet Desktop ready');
});

// 全局错误处理
window.addEventListener('error', (e) => {
  console.error('[App] Global error:', e.message, e.filename, e.lineno);
});

window.addEventListener('unhandledrejection', (e) => {
  console.error('[App] Unhandled promise rejection:', e.reason);
});
