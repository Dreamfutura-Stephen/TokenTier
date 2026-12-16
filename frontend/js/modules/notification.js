// ============================================================
// 通知弹窗模块 - NotificationPopup
// ============================================================

class NotificationPopup {
  constructor() {
    this.popup = null;
    this.currentNotification = null;
    this.init();
  }

  init() {
    this.popup = document.getElementById('notificationPopup');
    if (!this.popup) return;

    // 绑定关闭按钮事件
    const closeBtn = document.getElementById('notificationClose');
    if (closeBtn) {
      closeBtn.addEventListener('click', () => this.hide());
    }

    // 绑定按钮事件
    const primaryBtn = document.getElementById('notificationPrimaryBtn');
    const secondaryBtn = document.getElementById('notificationSecondaryBtn');
    
    if (primaryBtn) {
      primaryBtn.addEventListener('click', () => {
        if (this.currentNotification && this.currentNotification.onPrimary) {
          this.currentNotification.onPrimary();
        }
        this.hide();
      });
    }

    if (secondaryBtn) {
      secondaryBtn.addEventListener('click', () => {
        if (this.currentNotification && this.currentNotification.onSecondary) {
          this.currentNotification.onSecondary();
        }
        this.hide();
      });
    }

    // 点击背景关闭
    this.popup.addEventListener('click', (e) => {
      if (e.target === this.popup) {
        this.hide();
      }
    });

    // ESC键关闭
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.popup.classList.contains('active')) {
        this.hide();
      }
    });
  }

  show(options) {
    if (!this.popup) return;

    const {
      title = '系统提示',
      message = '',
      type = 'info', // info, warning, error, success
      primaryText = '确定',
      secondaryText = null,
      onPrimary = null,
      onSecondary = null,
      closable = true
    } = options;

    this.currentNotification = { onPrimary, onSecondary };

    // 设置内容
    const titleEl = document.getElementById('notificationTitle');
    const messageEl = document.getElementById('notificationMessage');
    const iconEl = document.getElementById('notificationIcon');
    const iconContainer = this.popup.querySelector('.notification-popup-icon');
    const primaryBtn = document.getElementById('notificationPrimaryBtn');
    const secondaryBtn = document.getElementById('notificationSecondaryBtn');
    const closeBtn = document.getElementById('notificationClose');

    if (titleEl) titleEl.textContent = title;
    if (messageEl) messageEl.textContent = message;
    if (primaryBtn) primaryBtn.textContent = primaryText;
    if (secondaryBtn) secondaryBtn.textContent = secondaryText;

    // 设置图标和颜色
    if (iconEl && iconContainer) {
      const iconMap = {
        info: 'info',
        warning: 'warning',
        error: 'error',
        success: 'check_circle'
      };
      
      iconEl.textContent = iconMap[type] || 'info';
      iconContainer.className = `notification-popup-icon ${type}`;
    }

    // 显示/隐藏按钮
    if (secondaryBtn) {
      secondaryBtn.style.display = secondaryText ? 'block' : 'none';
    }

    if (closeBtn) {
      closeBtn.style.display = closable ? 'flex' : 'none';
    }

    // 显示弹窗
    this.popup.classList.add('active');
  }

  hide() {
    if (!this.popup) return;
    this.popup.classList.remove('active');
    this.currentNotification = null;
  }

  // 预定义的通知类型
  showQuotaExceeded(options = {}) {
    this.show({
      title: '额度不足',
      message: '当前API额度已用完，建议切换到其他可用的API渠道继续使用。',
      type: 'warning',
      primaryText: '切换渠道',
      secondaryText: '稍后处理',
      onPrimary: () => {
        // 打开网关配置页面
        if (window.AccountModule) {
          window.AccountModule.openModal();
        }
      },
      ...options
    });
  }

  showNetworkError(options = {}) {
    this.show({
      title: '网络连接问题',
      message: '无法连接到当前API服务，请检查网络连接或尝试切换到其他可用的API渠道。',
      type: 'error',
      primaryText: '切换渠道',
      secondaryText: '重试',
      onPrimary: () => {
        // 打开网关配置页面
        if (window.AccountModule) {
          window.AccountModule.openModal();
        }
      },
      onSecondary: () => {
        // 重试逻辑可以在这里实现
        if (options.onRetry) {
          options.onRetry();
        }
      },
      ...options
    });
  }

  showChannelSwitched(channelName, options = {}) {
    this.show({
      title: '渠道已切换',
      message: `已成功切换到 ${channelName} 渠道，现在可以正常使用API服务。`,
      type: 'success',
      primaryText: '确定',
      secondaryText: null,
      ...options
    });
  }

  showApiError(errorMsg, options = {}) {
    this.show({
      title: 'API调用错误',
      message: `API调用失败：${errorMsg}。请检查配置或尝试其他渠道。`,
      type: 'error',
      primaryText: '查看配置',
      secondaryText: '忽略',
      onPrimary: () => {
        if (window.AccountModule) {
          window.AccountModule.openModal();
        }
      },
      ...options
    });
  }
}

// 导出模块
window.NotificationPopup = NotificationPopup;

// 初始化
document.addEventListener('DOMContentLoaded', () => {
  window.notificationPopup = new NotificationPopup();
});
