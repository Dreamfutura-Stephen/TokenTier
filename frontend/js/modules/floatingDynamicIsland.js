// ============================================================
// 浮动灵动岛模块 - 禁用JavaScript窗口创建，只使用Rust自动创建
// ============================================================

class FloatingDynamicIsland {
  constructor() {
    this.isEnabled = false;
    this.islandWindow = null;
    this.config = {
      enabled: false,
      position: 'center',
      autoHide: false,
      showOnHover: true
    };
    
    console.log('[FloatingDynamicIsland] 已初始化，使用Rust自动创建窗口');
  }

  // 禁用所有窗口创建相关方法
  init() {
    console.log('[FloatingDynamicIsland] init() 已禁用，使用Rust自动创建');
    return;
  }

  setupFloatingIsland() {
    console.log('[FloatingDynamicIsland] setupFloatingIsland() 已禁用，使用Rust自动创建');
    return;
  }
}

// 禁用诊断函数
window.diagnoseWebviewWindow = function() {
  console.log('[Diagnosis] 已禁用，使用Rust自动创建');
  return;
};

// 禁用所有窗口创建函数
window.createDesktopFloatingWindow = function() {
  console.log('[DesktopWindow] 已禁用，使用Rust自动创建');
  return false;
};

window.createTauri15Window = function() {
  console.log('[DesktopWindow] 已禁用，使用Rust自动创建');
  return false;
};

// 初始化
document.addEventListener('DOMContentLoaded', () => {
  console.log('[DesktopWindow] DOM加载完成，初始化...');
  window.floatingDynamicIsland = new FloatingDynamicIsland();
});

// 导出模块
window.FloatingDynamicIsland = FloatingDynamicIsland;
