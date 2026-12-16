// ============================================================
// 全局状态管理
// ============================================================

const AppState = {
  // Tauri 相关
  isTauri: typeof window.__TAURI__ !== 'undefined',
  invoke: typeof window.__TAURI__ !== 'undefined' ? window.__TAURI__.invoke : null,

  // 语言设置
  currentLang: localStorage.getItem('tokennet_language') || 'en',
  hasSelectedLang: localStorage.getItem('tokennet_has_selected_lang') === 'true',

  // 页面标题映射
  pageTitles: {
    agents: '智能体配置',
    gateway: '网关服务',
    models: '本地模型管理',
    sharing: '算力共享与 Karma',
    stats: '数据统计',
    logs: '调用日志',
    terminal: '本地终端',
  },

  pageActions: {
    agents: { text: '+ 新增网关', show: true },
    gateway: { text: 'API配置', show: true },
    models: { text: '+ 配置本地实例', show: true },
    sharing: { text: '', show: false },
    stats: { text: '', show: false },
    logs: { text: '', show: false },
    terminal: { text: '', show: false },
  },

  // 网关数据
  channels: [],
  tokens: [],
  currentChannelFilter: 'ALL',

  // 模型数据
  openModels: [],
  currentEditingOpenModelId: null,

  // 智能体数据
  agents: [],
  selectedAgentType: 'claude-code',
  currentEditingAgentId: null,
  currentMappings: [],
  agentCatalog: [],
  agentModelPool: [],
  agentWorkBench: [],

  // 共享数据
  seeds: [],
  marketData: null,
  karmaData: null,

  // 账号登录凭证 { openai: [{id,label,mode,apiKey,session,status,addedAt},...], ... }
  acctAccounts: { openai: [], anthropic: [], gemini: [] },
  acctTokens: {},

  // 统计数据
  stats: {
    totalRequests: 0,
    successRate: 0,
    avgLatency: 0
  }
};

// 多语言文本定义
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
    agentTypeLabel: 'Agent Selection',
    modelPoolLabel: 'Model Pool',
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
    agentTypeLabel: '智能体选择',
    modelPoolLabel: '模型池管理',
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
    agentTypeLabel: '智能體選擇',
    modelPoolLabel: '模型池管理',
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
    agentTypeLabel: 'エージェント選択',
    modelPoolLabel: 'モデルプール管理',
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
    agentTypeLabel: '에이전트 선택',
    modelPoolLabel: '모델 풀 관리',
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
    agentTypeLabel: 'Selección de Agente',
    modelPoolLabel: 'Pool de Modelos',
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
    agentTypeLabel: 'Sélection Agent',
    modelPoolLabel: 'Pool de Modèles',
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

// 导出全局变量
window.AppState = AppState;
window.translations = translations;
window.langCodes = langCodes;
