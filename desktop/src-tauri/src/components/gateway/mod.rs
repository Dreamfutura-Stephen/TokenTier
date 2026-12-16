//! CLIProxyAPIPlus Gateway Component
//! 
//! This is a built-in component that provides OAuth proxy functionality
//! for OpenAI, Anthropic, Gemini, and other AI service providers.

use crate::components::base::BaseComponent;
use crate::components::types::{
    Component, ComponentConfig, ComponentError, ComponentEvent, ComponentMetadata,
    ComponentType, ComponentVersion, HealthReport, HealthStatus, LogLevel, NetworkConfig,
    ProcessInfo, ResourceRequirements, UpdateInfo,
};
use async_trait::async_trait;
use reqwest;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use tokio::fs;
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::Command;
use tokio::sync::{mpsc, Mutex, RwLock};
use tokio::time::{sleep, Duration, Instant};
use tracing::{debug, error, info, warn};

/// Gateway 组件
pub struct GatewayComponent {
    /// 基类
    base: BaseComponent,
    /// 事件接收器
    event_receiver: RwLock<Option<mpsc::Receiver<ComponentEvent>>>,
    /// HTTP 客户端
    http_client: reqwest::Client,
    /// 运行时状态
    state: RwLock<GatewayState>,
}

#[derive(Debug, Default)]
struct GatewayState {
    last_health_check: Option<Instant>,
    consecutive_failures: u32,
    consecutive_successes: u32,
}

/// Gateway 特有配置
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct GatewayExtraConfig {
    /// OAuth 账号目录
    #[serde(default = "default_auth_dir")]
    pub auth_dir: String,
    /// 降级规则文件路径
    #[serde(default = "default_fallback_rules")]
    pub fallback_rules: String,
    /// 最大重试次数
    #[serde(default = "default_max_retries")]
    pub max_retries: u32,
    /// 是否启用远程管理
    #[serde(default = "default_as_false")]
    pub remote_management: bool,
    /// 管理密钥
    pub management_secret: Option<String>,
    /// 代理 URL
    pub proxy_url: Option<String>,
    /// 调试模式
    #[serde(default = "default_as_false")]
    pub debug: bool,
    /// 请求重试次数
    #[serde(default = "default_request_retry")]
    pub request_retry: u32,
    /// OpenAI 兼容 Provider 配置
    #[serde(default)]
    pub openai_compatibility: Vec<OpenAICompatibilityConfig>,
}

fn default_auth_dir() -> String {
    "~/.tokennet/gateway/accounts".to_string()
}

fn default_fallback_rules() -> String {
    "~/.tokennet/gateway/fallback-rules.yaml".to_string()
}

fn default_max_retries() -> u32 {
    3
}

fn default_as_false() -> bool {
    false
}

fn default_request_retry() -> u32 {
    3
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct OpenAICompatibilityConfig {
    pub name: String,
    pub base_url: String,
    #[serde(default)]
    pub api_keys: Vec<String>,
    #[serde(default)]
    pub models: Vec<ModelAlias>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModelAlias {
    pub name: String,
    pub alias: String,
}

impl GatewayComponent {
    /// 创建 Gateway 组件
    pub fn new() -> (Self, mpsc::Receiver<ComponentEvent>) {
        let metadata = ComponentMetadata {
            id: "gateway".to_string(),
            name: "TokenNet Gateway".to_string(),
            version: "1.0.0".to_string(),
            component_type: ComponentType::Binary,
            repository: "https://github.com/luispater/CLIProxyAPI".to_string(),
            license: "MIT".to_string(),
            resources: ResourceRequirements {
                min_cpu: 0.5,
                min_memory: 128,
                disk_space: 100,
                gpu: false,
            },
            network: NetworkConfig {
                port: 8765,
                protocol: "http".to_string(),
                health_endpoint: "/health".to_string(),
            },
            default_enabled: true,
            builtin: true,
        };

        let (base, event_receiver) = BaseComponent::new(metadata);
        
        let component = Self {
            base,
            event_receiver: RwLock::new(Some(event_receiver)),
            http_client: reqwest::Client::new(),
            state: RwLock::new(GatewayState::default()),
        };

        // 创建新的接收器返回给外部
        let (tx, rx) = mpsc::channel(100);
        (component, rx)
    }

    /// 获取元数据
    pub fn metadata(&self) -> &ComponentMetadata {
        self.base.metadata()
    }

    /// 生成配置文件
    async fn generate_config_file(&self, config: &ComponentConfig) -> Result<PathBuf, ComponentError> {
        let extra: GatewayExtraConfig = serde_json::from_value(
            serde_json::to_value(&config.extra).unwrap_or_default()
        ).unwrap_or_default();

        let config_content = format!(
            r#"# TokenNet Gateway Configuration
# Generated automatically

# Server port
port: {}

# Management API settings
remote-management: {}
management-secret: {}

# Authentication directory
auth-dir: "{}"

# Debug mode
debug: {}

# Request retry settings
request-retry: {}

# Proxy URL (optional)
{}

# OpenAI compatibility providers
openai-compatibility:
{}
"#,
            config.port,
            extra.remote_management,
            extra.management_secret.as_deref().unwrap_or("\"\""),
            extra.auth_dir,
            extra.debug,
            extra.request_retry,
            extra.proxy_url.as_ref()
                .map(|u| format!("proxy-url: \"{}\"", u))
                .unwrap_or_else(|| "# proxy-url: \"\"".to_string()),
            if extra.openai_compatibility.is_empty() {
                "  []".to_string()
            } else {
                extra.openai_compatibility
                    .iter()
                .map(|p| format!(
                    "  - name: \"{}\"\n    base-url: \"{}\"",
                    p.name, p.base_url
                ))
                .collect::<Vec<_>>()
                .join("\n")
            }
        );

        let config_path = PathBuf::from(&config.config_dir)
            .join("config.yaml");

        fs::write(&config_path, config_content).await.map_err(|e| {
            ComponentError::Io(e)
        })?;

        info!("Generated gateway config at: {}", config_path.display());
        Ok(config_path)
    }

    /// 获取二进制路径
    async fn get_binary_path(&self) -> Result<PathBuf, ComponentError> {
        // 首先检查组件目录
        let component_dir = PathBuf::from(self.base.config().await.data_dir);
        let binary_name = if cfg!(target_os = "windows") {
            "cli-proxy-api.exe"
        } else {
            "cli-proxy-api"
        };

        let binary_path = component_dir.join("bin").join(binary_name);
        
        if binary_path.exists() {
            return Ok(binary_path);
        }

        // 检查 PATH
        if let Ok(path) = which::which(binary_name) {
            return Ok(path);
        }

        // 内置二进制路径
        let builtin_path = PathBuf::from("")
            .join("resources")
            .join(binary_name);
        
        if builtin_path.exists() {
            return Ok(builtin_path);
        }

        Err(ComponentError::NotFound(
            format!("Gateway binary not found. Please ensure {} is available.", binary_name)
        ))
    }

    /// 执行健康检查 HTTP 请求
    async fn check_health_endpoint(&self, host: &str, port: u16) -> Result<HealthReport, ComponentError> {
        let url = format!("http://{}:{}/health", host, port);
        
        match self.http_client
            .get(&url)
            .timeout(Duration::from_secs(10))
            .send()
            .await 
        {
            Ok(response) => {
                if response.status().is_success() {
                    let body: serde_json::Value = response.json().await.ok().unwrap_or_default();
                    
                    let mut state = self.state.write().await;
                    state.consecutive_successes += 1;
                    state.consecutive_failures = 0;
                    state.last_health_check = Some(Instant::now());
                    
                    Ok(HealthReport {
                        status: HealthStatus::Healthy,
                        details: Some(body),
                        error: None,
                        timestamp: chrono::Utc::now(),
                    })
                } else {
                    let mut state = self.state.write().await;
                    state.consecutive_failures += 1;
                    state.consecutive_successes = 0;
                    
                    Ok(HealthReport {
                        status: HealthStatus::Unhealthy,
                        details: None,
                        error: Some(format!("HTTP {}", response.status())),
                        timestamp: chrono::Utc::now(),
                    })
                }
            }
            Err(e) => {
                let mut state = self.state.write().await;
                state.consecutive_failures += 1;
                state.consecutive_successes = 0;
                
                Ok(HealthReport {
                    status: HealthStatus::Down,
                    details: None,
                    error: Some(e.to_string()),
                    timestamp: chrono::Utc::now(),
                })
            }
        }
    }

    /// 构建启动参数
    fn build_args(&self, config: &ComponentConfig, config_path: &Path) -> Vec<String> {
        vec![
            "--config".to_string(),
            config_path.to_string_lossy().to_string(),
        ]
    }

    /// 获取 API 基础 URL
    pub async fn base_url(&self) -> String {
        let config = self.base.config().await;
        format!("http://{}:{}", config.host, config.port)
    }
}

#[async_trait]
impl Component for GatewayComponent {
    fn metadata(&self) -> &ComponentMetadata {
        self.base.metadata()
    }

    fn config(&self) -> &ComponentConfig {
        // 注意：这是同步方法，但基类使用 RwLock
        // 在实际应用中可能需要 Arc<RwLock<>>
        panic!("Use async config() method instead")
    }

    async fn initialize(&mut self, config: ComponentConfig) -> Result<(), ComponentError> {
        info!("Initializing Gateway component");

        // 确保目录
        self.base.ensure_directories(&config).await?;

        // 确保账号目录存在
        let extra: GatewayExtraConfig = serde_json::from_value(
            serde_json::to_value(&config.extra).unwrap_or_default()
        ).unwrap_or_default();
        
        let auth_dir = PathBuf::from(shellexpand::tilde(&extra.auth_dir).to_string());
        if !auth_dir.exists() {
            fs::create_dir_all(&auth_dir).await.map_err(ComponentError::Io)?;
        }

        // 生成配置文件
        self.generate_config_file(&config).await?;

        // 初始化基类
        self.base.initialize(config).await?;

        info!("Gateway component initialized");
        Ok(())
    }

    async fn start(&mut self) -> Result<(), ComponentError> {
        info!("Starting Gateway component");

        let config = self.base.config().await;
        let binary_path = self.get_binary_path().await?;
        let config_path = PathBuf::from(&config.config_dir).join("config.yaml");

        // 构建参数
        let args = self.build_args(&config, &config_path);

        // 设置环境变量
        let mut envs = HashMap::new();
        envs.insert(
            "TOKENNET_GATEWAY_DATA_DIR".to_string(),
            config.data_dir.clone(),
        );

        // 启动进程
        let child = Command::new(&binary_path)
            .args(&args)
            .envs(&envs)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| ComponentError::ProcessError(format!(
                "Failed to spawn gateway: {}", e
            )))?;

        let pid = child.id().unwrap_or(0);
        info!("Gateway process started with PID: {}", pid);

        // 创建进程信息
        let process_info = ProcessInfo {
            child,
            pid,
            start_time: chrono::Utc::now(),
            restart_count: 0,
        };

        // 启动日志转发
        // 注意：这里需要获取 stdout/stderr，但 child 已经被 move 了
        // 需要在 spawn 之前获取

        // 等待健康检查
        let base_url = self.base_url().await;
        let start_time = Instant::now();
        let timeout = Duration::from_secs(30);

        while start_time.elapsed() < timeout {
            match self.check_health_endpoint(&config.host, config.port).await {
                Ok(report) if report.status == HealthStatus::Healthy => {
                    info!("Gateway is healthy");
                    break;
                }
                _ => {
                    sleep(Duration::from_millis(500)).await;
                }
            }
        }

        // 更新状态
        self.base.set_status(crate::components::types::ComponentRuntimeStatus::Running).await;

        info!("Gateway component started successfully");
        Ok(())
    }

    async fn stop(&mut self) -> Result<(), ComponentError> {
        info!("Stopping Gateway component");
        self.base.stop().await?;
        info!("Gateway component stopped");
        Ok(())
    }

    async fn restart(&mut self) -> Result<(), ComponentError> {
        info!("Restarting Gateway component");
        self.stop().await?;
        sleep(Duration::from_secs(1)).await;
        self.start().await?;
        info!("Gateway component restarted");
        Ok(())
    }

    async fn health(&self) -> Result<HealthReport, ComponentError> {
        let config = self.base.config().await;
        self.check_health_endpoint(&config.host, config.port).await
    }

    async fn check_update(&self) -> Result<Option<UpdateInfo>, ComponentError> {
        // 查询 GitHub releases 获取最新版本
        let url = "https://api.github.com/repos/luispater/CLIProxyAPI/releases/latest";
        
        match self.http_client
            .get(url)
            .header("User-Agent", "TokenNet-Component-Manager")
            .timeout(Duration::from_secs(10))
            .send()
            .await 
        {
            Ok(response) => {
                if response.status().is_success() {
                    let release: serde_json::Value = response.json().await.ok().unwrap_or_default();
                    
                    if let Some(tag_name) = release.get("tag_name").and_then(|t| t.as_str()) {
                        let latest_version = tag_name.trim_start_matches('v');
                        let current_version = &self.base.metadata().version;
                        
                        if latest_version != current_version {
                            let download_url = release
                                .get("html_url")
                                .and_then(|u| u.as_str())
                                .unwrap_or("")
                                .to_string();
                            
                            let release_notes = release
                                .get("body")
                                .and_then(|b| b.as_str())
                                .map(|s| s.to_string());
                            
                            return Ok(Some(UpdateInfo {
                                current: current_version.clone(),
                                latest: latest_version.to_string(),
                                download_url,
                                release_notes,
                            }));
                        }
                    }
                }
                
                Ok(None)
            }
            Err(e) => {
                warn!("Failed to check for updates: {}", e);
                Ok(None)
            }
        }
    }

    async fn update(&mut self, version: Option<&str>) -> Result<(), ComponentError> {
        let target_version = version.map(|v| v.to_string());
        
        info!("Updating Gateway component to: {:?}", target_version);
        
        // 实际更新逻辑：
        // 1. 下载新二进制
        // 2. 验证签名
        // 3. 备份旧版本
        // 4. 替换二进制
        // 5. 重启
        
        // 这里简化处理，实际实现需要下载逻辑
        warn!("Gateway update not yet implemented");
        
        Ok(())
    }

    async fn reload_config(&mut self) -> Result<(), ComponentError> {
        info!("Reloading Gateway configuration");
        
        // 发送 SIGHUP 信号或调用管理 API
        let base_url = self.base_url().await;
        let url = format!("{}/v1/admin/reload", base_url);
        
        let extra: GatewayExtraConfig = {
            let config = self.base.config().await;
            serde_json::from_value(serde_json::to_value(&config.extra).unwrap_or_default())
                .unwrap_or_default()
        };
        
        if let Some(secret) = extra.management_secret {
            match self.http_client
                .post(&url)
                .header("Authorization", format!("Bearer {}", secret))
                .timeout(Duration::from_secs(10))
                .send()
                .await 
            {
                Ok(response) if response.status().is_success() => {
                    info!("Gateway configuration reloaded");
                }
                Ok(response) => {
                    warn!("Failed to reload config: HTTP {}", response.status());
                }
                Err(e) => {
                    warn!("Failed to reload config: {}", e);
                }
            }
        }
        
        Ok(())
    }

    fn process_info(&self) -> Option<&crate::components::types::ProcessInfo> {
        None
    }

    fn subscribe(&mut self) -> mpsc::Receiver<ComponentEvent> {
        let (tx, rx) = mpsc::channel(100);
        rx
    }
}

/// 创建默认的 Gateway 组件
pub fn create_default_gateway() -> (GatewayComponent, mpsc::Receiver<ComponentEvent>) {
    GatewayComponent::new()
}
