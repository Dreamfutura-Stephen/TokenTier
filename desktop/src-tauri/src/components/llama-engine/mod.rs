//! LLama.cpp Inference Engine Component
//! 
//! This is an optional component for local LLM inference.
//! Users must explicitly install and enable this component.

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
use tokio::process::Command;
use tokio::sync::{mpsc, RwLock};
use tokio::time::{sleep, Duration, Instant};
use tracing::{debug, error, info, warn};

/// LlamaEngine 组件
/// 
/// 注意：这是一个可选组件，默认不启用
pub struct LlamaEngineComponent {
    /// 基类
    base: BaseComponent,
    /// HTTP 客户端
    http_client: reqwest::Client,
    /// 运行时状态
    state: RwLock<EngineState>,
}

#[derive(Debug, Default)]
struct EngineState {
    last_health_check: Option<Instant>,
    consecutive_failures: u32,
    consecutive_successes: u32,
    loaded_model: Option<String>,
}

/// LlamaEngine 特有配置
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LlamaEngineExtraConfig {
    /// 模型文件目录
    #[serde(default = "default_model_path")]
    pub model_path: String,
    /// 默认加载的模型
    pub default_model: Option<String>,
    /// 上下文大小
    #[serde(default = "default_context_size")]
    pub context_size: u32,
    /// GPU 层数 (0=CPU, -1=全部GPU)
    #[serde(default = "default_gpu_layers")]
    pub gpu_layers: i32,
    /// 线程数
    #[serde(default = "default_threads")]
    pub threads: u32,
    /// 批处理大小
    #[serde(default = "default_batch_size")]
    pub batch_size: u32,
    /// 量化格式
    #[serde(default = "default_quantization")]
    pub quantization: String,
    /// 是否启用 Flash Attention
    #[serde(default = "default_as_false")]
    pub flash_attention: bool,
    /// 是否启用内存映射
    #[serde(default = "default_as_true")]
    pub mmap: bool,
    /// 是否锁定内存
    #[serde(default = "default_as_false")]
    pub mlock: bool,
}

fn default_model_path() -> String {
    "~/.tokennet/llama/models".to_string()
}

fn default_context_size() -> u32 {
    4096
}

fn default_gpu_layers() -> i32 {
    0
}

fn default_threads() -> u32 {
    4
}

fn default_batch_size() -> u32 {
    512
}

fn default_quantization() -> String {
    "Q4_K_M".to_string()
}

fn default_as_true() -> bool {
    true
}

fn default_as_false() -> bool {
    false
}

/// 模型信息
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModelInfo {
    pub id: String,
    pub name: String,
    pub path: String,
    pub size_mb: u64,
    pub quantization: String,
    pub parameters: Option<String>,
    pub context_size: u32,
}

impl LlamaEngineComponent {
    /// 创建 LlamaEngine 组件
    pub fn new() -> (Self, mpsc::Receiver<ComponentEvent>) {
        let metadata = ComponentMetadata {
            id: "llama-engine".to_string(),
            name: "LLama.cpp Inference Engine".to_string(),
            version: "0.0.0".to_string(), // 动态检测
            component_type: ComponentType::Binary,
            repository: "https://github.com/ggerganov/llama.cpp".to_string(),
            license: "MIT".to_string(),
            resources: ResourceRequirements {
                min_cpu: 2.0,
                min_memory: 4096,
                disk_space: 10240,
                gpu: true, // 可选 GPU
            },
            network: NetworkConfig {
                port: 8080,
                protocol: "http".to_string(),
                health_endpoint: "/health".to_string(),
            },
            default_enabled: false, // 默认不启用
            builtin: false, // 非内置
        };

        let (base, _receiver) = BaseComponent::new(metadata);
        
        let component = Self {
            base,
            http_client: reqwest::Client::new(),
            state: RwLock::new(EngineState::default()),
        };

        // 创建新的接收器
        let (tx, rx) = mpsc::channel(100);
        (component, rx)
    }

    /// 获取元数据
    pub fn metadata(&self) -> &ComponentMetadata {
        self.base.metadata()
    }

    /// 检查 llama.cpp 是否已安装
    pub async fn is_installed(&self) -> bool {
        self.get_binary_path().await.is_ok()
    }

    /// 获取二进制路径
    async fn get_binary_path(&self) -> Result<PathBuf, ComponentError> {
        // 检查组件目录
        let config = self.base.config().await;
        let component_dir = PathBuf::from(&config.data_dir);
        let binary_name = if cfg!(target_os = "windows") {
            "llama-server.exe"
        } else {
            "llama-server"
        };

        let binary_path = component_dir.join("bin").join(binary_name);
        
        if binary_path.exists() {
            return Ok(binary_path);
        }

        // 检查 PATH
        if let Ok(path) = which::which(binary_name) {
            return Ok(path);
        }

        Err(ComponentError::NotFound(
            format!("llama-server not found. Please install llama.cpp first.")
        ))
    }

    /// 列出可用模型
    pub async fn list_models(&self) -> Result<Vec<ModelInfo>, ComponentError> {
        let config = self.base.config().await;
        let extra: LlamaEngineExtraConfig = serde_json::from_value(
            serde_json::to_value(&config.extra).unwrap_or_default()
        ).unwrap_or_default();

        let model_dir = PathBuf::from(shellexpand::tilde(&extra.model_path).to_string());
        
        if !model_dir.exists() {
            return Ok(vec![]);
        }

        let mut models = Vec::new();
        let mut entries = fs::read_dir(&model_dir).await.map_err(ComponentError::Io)?;

        while let Some(entry) = entries.next_entry().await.ok().flatten() {
            let path = entry.path();
            
            if path.extension().map(|e| e == "gguf").unwrap_or(false) {
                let filename = path.file_stem()
                    .map(|s| s.to_string_lossy().to_string())
                    .unwrap_or_default();
                
                // 解析模型信息
                let quantization = Self::detect_quantization(&filename);
                
                let metadata = fs::metadata(&path).await.ok();
                let size_mb = metadata
                    .map(|m| m.len() / 1024 / 1024)
                    .unwrap_or(0);

                models.push(ModelInfo {
                    id: filename.clone(),
                    name: filename.clone(),
                    path: path.to_string_lossy().to_string(),
                    size_mb,
                    quantization,
                    parameters: Self::detect_parameters(&filename),
                    context_size: extra.context_size,
                });
            }
        }

        Ok(models)
    }

    /// 检测量化格式
    fn detect_quantization(filename: &str) -> String {
        let patterns = [
            ("Q8_0", "Q8_0"),
            ("Q6_K", "Q6_K"),
            ("Q5_K_M", "Q5_K_M"),
            ("Q5_K_S", "Q5_K_S"),
            ("Q4_K_M", "Q4_K_M"),
            ("Q4_K_S", "Q4_K_S"),
            ("Q3_K_M", "Q3_K_M"),
            ("Q2_K", "Q2_K"),
            ("IQ4_XS", "IQ4_XS"),
            ("IQ3_M", "IQ3_M"),
            ("IQ3_XXS", "IQ3_XXS"),
            ("IQ2_XXS", "IQ2_XXS"),
            ("F16", "F16"),
            ("F32", "F32"),
        ];

        for (pattern, name) in &patterns {
            if filename.to_uppercase().contains(pattern) {
                return name.to_string();
            }
        }

        "unknown".to_string()
    }

    /// 检测参数量
    fn detect_parameters(filename: &str) -> Option<String> {
        let patterns = [
            ("70b", "70B"),
            ("65b", "65B"),
            ("34b", "34B"),
            ("30b", "30B"),
            ("13b", "13B"),
            ("8b", "8B"),
            ("7b", "7B"),
            ("3b", "3B"),
            ("1b", "1B"),
        ];

        let upper = filename.to_lowercase();
        for (pattern, name) in &patterns {
            if upper.contains(pattern) {
                return Some(name.to_string());
            }
        }

        None
    }

    /// 加载指定模型
    pub async fn load_model(&mut self, model_id: &str) -> Result<(), ComponentError> {
        // 先停止当前运行
        let _ = self.stop().await;

        // 更新配置
        let mut config = self.base.config().await;
        config.extra.insert(
            "default_model".to_string(),
            serde_json::Value::String(model_id.to_string()),
        );

        // 重新启动
        self.start().await?;

        info!("Model {} loaded", model_id);
        Ok(())
    }

    /// 构建启动参数
    fn build_args(&self, config: &ComponentConfig, extra: &LlamaEngineExtraConfig) -> Vec<String> {
        let mut args = Vec::new();

        // 模型文件
        if let Some(ref model) = extra.default_model {
            let model_path = PathBuf::from(shellexpand::tilde(&extra.model_path).to_string())
                .join(format!("{}.gguf", model));
            
            args.push("--model".to_string());
            args.push(model_path.to_string_lossy().to_string());
        }

        // 网络配置
        args.push("--host".to_string());
        args.push(config.host.clone());
        args.push("--port".to_string());
        args.push(config.port.to_string());

        // 上下文大小
        args.push("--ctx-size".to_string());
        args.push(extra.context_size.to_string());

        // 线程数
        args.push("--threads".to_string());
        args.push(extra.threads.to_string());

        // 批处理大小
        args.push("--batch-size".to_string());
        args.push(extra.batch_size.to_string());

        // GPU 层数
        if extra.gpu_layers != 0 {
            args.push("--gpu-layers".to_string());
            args.push(extra.gpu_layers.to_string());
        }

        // 内存映射
        if extra.mmap {
            args.push("--mmap".to_string());
        }

        // 内存锁定
        if extra.mlock {
            args.push("--mlock".to_string());
        }

        // Flash Attention
        if extra.flash_attention {
            args.push("--flash-attn".to_string());
        }

        // 并行请求数（限制为1，通过上层排队）
        args.push("--parallel".to_string());
        args.push("1".to_string());

        // 聊天模板
        if let Some(ref model) = extra.default_model {
            let template = Self::detect_chat_template(model);
            if !template.is_empty() {
                args.push("--chat-template".to_string());
                args.push(template);
            }
        }

        args
    }

    /// 检测聊天模板
    fn detect_chat_template(model_name: &str) -> String {
        let lower = model_name.to_lowercase();
        
        if lower.contains("llama") {
            if lower.contains("3") || lower.contains("3.1") {
                return "llama3".to_string();
            }
            return "llama2".to_string();
        }
        
        if lower.contains("qwen") || lower.contains("qwen2") {
            return "qwen2".to_string();
        }
        
        if lower.contains("phi") {
            return "phi3".to_string();
        }
        
        if lower.contains("gemma") {
            return "gemma".to_string();
        }
        
        if lower.contains("mistral") || lower.contains("mixtral") {
            return "mistral".to_string();
        }
        
        String::new()
    }

    /// 执行健康检查
    async fn check_health(&self) -> Result<HealthReport, ComponentError> {
        let config = self.base.config().await;
        let url = format!("http://{}:{}/health", config.host, config.port);
        
        match self.http_client
            .get(&url)
            .timeout(Duration::from_secs(5))
            .send()
            .await 
        {
            Ok(response) => {
                if response.status().is_success() {
                    let body: serde_json::Value = response.json().await.ok().unwrap_or_default();
                    
                    let mut state = self.state.write().await;
                    state.consecutive_successes += 1;
                    state.consecutive_failures = 0;
                    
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

    /// 获取 API 基础 URL
    pub async fn base_url(&self) -> String {
        let config = self.base.config().await;
        format!("http://{}:{}", config.host, config.port)
    }
}

#[async_trait]
impl Component for LlamaEngineComponent {
    fn metadata(&self) -> &ComponentMetadata {
        self.base.metadata()
    }

    fn config(&self) -> &ComponentConfig {
        panic!("Use async config() method instead")
    }

    async fn initialize(&mut self, config: ComponentConfig) -> Result<(), ComponentError> {
        info!("Initializing LlamaEngine component");

        // 检查是否已安装
        if !self.is_installed().await {
            return Err(ComponentError::InitializationFailed(
                "llama.cpp is not installed. Please install it first.".to_string()
            ));
        }

        // 确保目录
        self.base.ensure_directories(&config).await?;

        // 确保模型目录存在
        let extra: LlamaEngineExtraConfig = serde_json::from_value(
            serde_json::to_value(&config.extra).unwrap_or_default()
        ).unwrap_or_default();
        
        let model_dir = PathBuf::from(shellexpand::tilde(&extra.model_path).to_string());
        if !model_dir.exists() {
            fs::create_dir_all(&model_dir).await.map_err(ComponentError::Io)?;
        }

        // 初始化基类
        self.base.initialize(config).await?;

        info!("LlamaEngine component initialized");
        Ok(())
    }

    async fn start(&mut self) -> Result<(), ComponentError> {
        info!("Starting LlamaEngine component");

        let config = self.base.config().await;
        let extra: LlamaEngineExtraConfig = serde_json::from_value(
            serde_json::to_value(&config.extra).unwrap_or_default()
        ).unwrap_or_default();

        // 检查是否有默认模型
        if extra.default_model.is_none() {
            return Err(ComponentError::InitializationFailed(
                "No default model configured".to_string()
            ));
        }

        let binary_path = self.get_binary_path().await?;
        let args = self.build_args(&config, &extra);

        info!("Starting llama-server with args: {:?}", args);

        // 启动进程
        let child = Command::new(&binary_path)
            .args(&args)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| ComponentError::ProcessError(format!(
                "Failed to spawn llama-server: {}", e
            )))?;

        let pid = child.id().unwrap_or(0);
        info!("Llama-server process started with PID: {}", pid);

        // 等待健康检查
        let start_time = Instant::now();
        let timeout = Duration::from_secs(60); // 模型加载可能需要较长时间

        while start_time.elapsed() < timeout {
            match self.check_health().await {
                Ok(report) if report.status == HealthStatus::Healthy => {
                    info!("LlamaEngine is healthy");
                    
                    // 更新状态
                    {
                        let mut state = self.state.write().await;
                        state.loaded_model = extra.default_model.clone();
                    }
                    
                    break;
                }
                _ => {
                    sleep(Duration::from_millis(1000)).await;
                }
            }
        }

        // 更新状态
        self.base.set_status(crate::components::types::ComponentRuntimeStatus::Running).await;

        info!("LlamaEngine component started successfully");
        Ok(())
    }

    async fn stop(&mut self) -> Result<(), ComponentError> {
        info!("Stopping LlamaEngine component");
        self.base.stop().await?;
        
        {
            let mut state = self.state.write().await;
            state.loaded_model = None;
        }
        
        info!("LlamaEngine component stopped");
        Ok(())
    }

    async fn restart(&mut self) -> Result<(), ComponentError> {
        info!("Restarting LlamaEngine component");
        self.stop().await?;
        sleep(Duration::from_secs(2)).await;
        self.start().await?;
        info!("LlamaEngine component restarted");
        Ok(())
    }

    async fn health(&self) -> Result<HealthReport, ComponentError> {
        self.check_health().await
    }

    async fn check_update(&self) -> Result<Option<UpdateInfo>, ComponentError> {
        // 检查 llama.cpp 的最新版本
        // 可以通过 GitHub API 查询 releases
        
        let url = "https://api.github.com/repos/ggerganov/llama.cpp/releases/latest";
        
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
                        let latest = tag_name.to_string();
                        let current = "b0".to_string(); // 需要动态获取当前版本
                        
                        if latest != current {
                            return Ok(Some(UpdateInfo {
                                current,
                                latest,
                                download_url: release
                                    .get("html_url")
                                    .and_then(|u| u.as_str())
                                    .unwrap_or("")
                                    .to_string(),
                                release_notes: release
                                    .get("body")
                                    .and_then(|b| b.as_str())
                                    .map(|s| s.to_string()),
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

    async fn update(&mut self, _version: Option<&str>) -> Result<(), ComponentError> {
        // llama.cpp 更新需要重新编译或下载预编译二进制
        // 这里简化处理
        warn!("LlamaEngine update not yet implemented");
        Ok(())
    }

    async fn reload_config(&mut self) -> Result<(), ComponentError> {
        // llama-server 需要重启才能重新加载配置
        self.restart().await
    }

    fn process_info(&self) -> Option<&crate::components::types::ProcessInfo> {
        None
    }

    fn subscribe(&mut self) -> mpsc::Receiver<ComponentEvent> {
        let (tx, rx) = mpsc::channel(100);
        rx
    }
}

/// 创建 LlamaEngine 组件
pub fn create_llama_engine() -> (LlamaEngineComponent, mpsc::Receiver<ComponentEvent>) {
    LlamaEngineComponent::new()
}

/// 检查 llama.cpp 是否可用
pub async fn check_llama_availability() -> bool {
    let binary_name = if cfg!(target_os = "windows") {
        "llama-server.exe"
    } else {
        "llama-server"
    };
    
    which::which(binary_name).is_ok()
}
