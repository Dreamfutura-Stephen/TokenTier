// ============================================================
// 数据统计模块
// ============================================================

const StatsModule = {
  init() {
    console.log('[Stats] Initializing...');
    this.loadData();
    this.render();
    console.log('[Stats] Initialized successfully!');
  },

  loadData() {
    const saved = localStorage.getItem('tokennet_stats');
    if (saved) {
      AppState.stats = JSON.parse(saved);
    }
    console.log('[Stats] Loaded:', AppState.stats);
  },

  render() {
    const totalEl = document.getElementById('totalRequests');
    const rateEl = document.getElementById('successRate');
    const latencyEl = document.getElementById('avgLatency');

    if (totalEl) totalEl.textContent = AppState.stats.totalRequests.toLocaleString();
    if (rateEl) rateEl.textContent = AppState.stats.successRate + '%';
    if (latencyEl) latencyEl.textContent = AppState.stats.avgLatency + 'ms';

    console.log('[Stats] Rendered statistics');
  },

  updateStats(data) {
    AppState.stats = { ...AppState.stats, ...data };
    this.persist();
    this.render();
  },

  persist() {
    localStorage.setItem('tokennet_stats', JSON.stringify(AppState.stats));
  }
};

window.StatsModule = StatsModule;
