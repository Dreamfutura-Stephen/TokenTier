use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::process::Child;
use thiserror::Error;
use tokio::sync::mpsc;

/// 组件错误类型
#[derive(Error, Debug)]
pub enum ComponentError {
    #[error("Component not found: {0}")]
    NotFound(String),
    
    #[error("Component already running: {0}")]
    AlreadyRunning(String),
    
    #[error("Component not running: {0}")]
    NotRunning(String),
    
    #[error("Failed to initialize component: {0}")]
    InitializationFailed(String),
    
    #[error("Process error: {0}")]
    ProcessError(String),
    
    #[error("Health check failed: {0}")]
    HealthCheckFailed(String),
    
    #[error("Update failed: {0}")]
    UpdateFailed(String),
    
    #[error("Configuration error: {0}")]
    ConfigError(String),
    
    #[error("IO error: {0}")]
    Io(#[from] std::io::Error),
    
    #[error("Serialization error: {0}")]
    Serialization(#[from] serde_json::Error),
}

/// 组件类型
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum ComponentType {
    /// 二进制可执行文件
    Binary,
    /// Docker 容器
    Docker,
    /// 系统服务
    Service,
}

/// 组件元数据
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ComponentMetadata {
    /// 唯一标识符
    pub id: String,
    /// 显示名称
    pub name: String,
    /// 当前版本
    pub version: String,
    /// 组件类型
    #[serde(rename = "type")]
    pub component_type: ComponentType,
    /// 上游仓库地址
    pub repository: String,
    /// 许可证
    pub license: String,
    /// 资源需求
    pub resources: ResourceRequirements,
    /// 网络配置
    pub network: NetworkConfig,
    /// 是否默认启用
    #[serde(default = "default_as_false")]
    pub default_enabled: bool,
    /// 是否内置组件
    #[serde(default = "default_as_false")]
    pub builtin: bool,
}

fn default_as_false() -> bool {
    false
}

/// 资源需求
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ResourceRequirements {
    /// 最小CPU核心数
    pub min_cpu: f32,
    /// 最小内存 (MB)
    pub min_memory: u32,
    /// 磁盘需求 (MB)
    pub disk_space: u32,
    /// 是否需要GPU
    #[serde(default)]
    pub gpu: bool,
}

/// 网络配置
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NetworkConfig {
    /// 默认端口
    pub port: u16,
    /// 协议类型
    pub protocol: String,
    /// 健康检查端点
    pub health_endpoint: String,
}

/// 组件配置
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ComponentConfig {
    /// 是否启用
    #[serde(default = "default_as_true")]
    pub enabled: bool,
    /// 是否自动启动
    #[serde(default = "default_as_true")]
    pub auto_start: bool,
    /// 日志级别
    #[serde(default = "default_log_level")]
    pub log_level: LogLevel,
    /// 数据目录
    pub data_dir: String,
    /// 配置目录
    pub config_dir: String,
    /// 日志目录
    pub log_dir: String,
    /// 主机地址
    #[serde(default = "default_host")]
    pub host: String,
    /// 端口
    pub port: u16,
    /// 内存限制 (MB)
    pub max_memory: Option<u32>,
    /// CPU限制 (%)
    pub max_cpu: Option<u32>,
    /// 组件特有配置
    #[serde(flatten)]
    pub extra: HashMap<String, serde_json::Value>,
}

fn default_as_true() -> bool {
    true
}

fn default_log_level() -> LogLevel {
    LogLevel::Info
}

fn default_host() -> String {
    "127.0.0.1".to_string()
}

/// 日志级别
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum LogLevel {
    Debug,
    Info,
    Warn,
    Error,
}

/// 健康状态
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum HealthStatus {
    Healthy,
    Degraded,
    Unhealthy,
    Down,
}

/// 健康检查结果
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct HealthReport {
    pub status: HealthStatus,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub details: Option<serde_json::Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    pub timestamp: chrono::DateTime<chrono::Utc>,
}

/// 组件版本信息
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ComponentVersion {
    pub current: String,
    pub latest: Option<String>,
    pub update_available: bool,
}

/// 更新信息
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct UpdateInfo {
    pub current: String,
    pub latest: String,
    pub download_url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub release_notes: Option<String>,
}

/// 组件事件
#[derive(Debug, Clone)]
pub enum ComponentEvent {
    Initialized,
    Started,
    Stopped,
    Restarted,
    Updated(String),  // 新版本号
    Error(String),
    Log { level: LogLevel, message: String },
    HealthChanged(HealthReport),
}

/// 进程信息
#[derive(Debug)]
pub struct ProcessInfo {
    pub child: Child,
    pub pid: u32,
    pub start_time: chrono::DateTime<chrono::Utc>,
    pub restart_count: u32,
}

/// 组件trait - 所有组件必须实现
#[async_trait::async_trait]
pub trait Component: Send + Sync {
    /// 获取组件元数据
    fn metadata(&self) -> &ComponentMetadata;
    
    /// 获取当前配置
    fn config(&self) -> &ComponentConfig;
    
    /// 初始化组件
    async fn initialize(&mut self, config: ComponentConfig) -> Result<(), ComponentError>;
    
    /// 启动组件
    async fn start(&mut self) -> Result<(), ComponentError>;
    
    /// 停止组件
    async fn stop(&mut self) -> Result<(), ComponentError>;
    
    /// 重启组件
    async fn restart(&mut self) -> Result<(), ComponentError> {
        self.stop().await?;
        tokio::time::sleep(tokio::time::Duration::from_secs(1)).await;
        self.start().await
    }
    
    /// 健康检查
    async fn health(&self) -> Result<HealthReport, ComponentError>;
    
    /// 检查更新
    async fn check_update(&self) -> Result<Option<UpdateInfo>, ComponentError>;
    
    /// 执行更新
    async fn update(&mut self, version: Option<&str>) -> Result<(), ComponentError>;
    
    /// 重新加载配置
    async fn reload_config(&mut self) -> Result<(), ComponentError>;
    
    /// 获取进程信息（如果正在运行）
    fn process_info(&self) -> Option<&ProcessInfo>;
    
    /// 订阅事件
    fn subscribe(&mut self) -> mpsc::Receiver<ComponentEvent>;
}

/// 组件注册信息
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ComponentRegistration {
    pub metadata: ComponentMetadata,
    pub config: ComponentConfig,
    pub status: ComponentRuntimeStatus,
}

/// 组件运行时状态
#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "snake_case")]
pub enum ComponentRuntimeStatus {
    #[default]
    Uninitialized,
    Initialized,
    Starting,
    Running,
    Stopping,
    Stopped,
    Error(String),
}
