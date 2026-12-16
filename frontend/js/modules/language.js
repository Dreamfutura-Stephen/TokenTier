// ============================================================
// 语言切换模块
// ============================================================

const LanguageModule = {
  langSwitcher: null,
  langDropdown: null,

  init() {
    this.langSwitcher = document.getElementById('btnLangSwitcher');
    this.langDropdown = document.getElementById('langDropdown');

    console.log('[Lang] Initializing...');

    if (!this.langSwitcher || !this.langDropdown) {
      console.error('[Lang] Elements missing!');
      return;
    }

    // 初始化页面文本
    this.updatePageText(AppState.currentLang);

    // 绑定事件
    this.bindEvents();

    console.log('[Lang] Initialized successfully!');
  },

  bindEvents() {
    // 切换下拉菜单
    this.langSwitcher.onclick = (e) => {
      e.stopPropagation();
      this.langDropdown.classList.toggle('active');
    };

    // 选择语言
    this.langDropdown.querySelectorAll('.lang-option').forEach(option => {
      option.onclick = (e) => {
        e.stopPropagation();
        const lang = option.dataset.lang;
        this.switchLanguage(lang);
      };
    });

    // 点击外部关闭
    document.onclick = (e) => {
      if (!this.langSwitcher.contains(e.target) && !this.langDropdown.contains(e.target)) {
        this.langDropdown.classList.remove('active');
      }
    };
  },

  switchLanguage(lang) {
    AppState.currentLang = lang;
    localStorage.setItem('tokennet_language', lang);

    if (this.langDropdown) {
      this.langDropdown.classList.remove('active');
      this.langDropdown.querySelectorAll('.lang-option').forEach(opt => {
        opt.classList.toggle('active', opt.dataset.lang === lang);
      });
    }

    // 更新页面文本
    this.updatePageText(lang);
  },

  updatePageText(lang) {
    const t = translations[lang] || translations['en'];

    // 页面标题和描述
    const pageTitle = document.querySelector('.view-title');
    const pageDesc = document.querySelector('.view-description');
    if (pageTitle) pageTitle.textContent = t.pageTitle;
    if (pageDesc) pageDesc.textContent = t.pageDesc;

    // 导航菜单 - 只更新文本，不改变结构
    const navItems = document.querySelectorAll('.sidebar .nav-menu .nav-item, .sidebar .sidebar-footer .nav-item');
    navItems.forEach(item => {
      const target = item.dataset.target;
      if (!target) return;

      // 找到所有非图标的 span
      const allSpans = item.querySelectorAll('span');
      let textSpan = null;

      for (const span of allSpans) {
        // 跳过图标 span 和 material symbols
        if (span.classList.contains('nav-icon') ||
            span.classList.contains('material-symbols-outlined') ||
            span.closest('.nav-icon')) {
          continue;
        }
        // 第一个非图标 span 就是文本 span
        textSpan = span;
        break;
      }

      if (textSpan) {
        const key = 'nav' + target.charAt(0).toUpperCase() + target.slice(1);
        if (t[key]) {
          textSpan.textContent = t[key];
        }
      }
    });

    // 智能体选择标签
    const labelLine = document.querySelector('.section-label-vertical .label-line');
    if (labelLine && t.agentTypeLabel) {
      labelLine.textContent = t.agentTypeLabel;
    }

    // 模型池标签
    const modelPoolLabel = document.querySelector('.section-label');
    if (modelPoolLabel && t.modelPoolLabel) {
      modelPoolLabel.textContent = t.modelPoolLabel;
    }

    // 活跃模型数
    const activeModelsBadge = document.getElementById('modelCountBadge');
    if (activeModelsBadge) {
      const count = activeModelsBadge.textContent.match(/\d+/)?.[0] || '8';
      activeModelsBadge.textContent = count + ' ' + t.activeModels;
    }

    // 更新设置页面的语言选择器显示值
    const settingsLangSelect = document.querySelector('#select-language');
    if (settingsLangSelect) settingsLangSelect.value = lang;

    // 更新设置页面内的文字
    const overlay = document.getElementById('settingsOverlay');
    if (overlay && t.settings) {
      const s = t.settings;
      // 通用面板
      overlay.querySelectorAll('[data-i18n]').forEach(el => {
        const key = el.getAttribute('data-i18n');
        if (s[key] !== undefined) el.textContent = s[key];
      });
    }

    console.log('[Lang] Page updated to:', lang);
  }
};

window.LanguageModule = LanguageModule;
