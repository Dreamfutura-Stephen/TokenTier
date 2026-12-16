use crate::components::base::BaseComponent;
use crate::components::types::{
    Component, ComponentConfig, ComponentError, ComponentEvent, ComponentMetadata,
    ComponentRegistration, ComponentRuntimeStatus, ComponentType, ComponentVersion,
    HealthReport, LogLevel, ResourceRequirements, NetworkConfig,
};
use crate::components::supervisor::ProcessSupervisor;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use tokio::fs;
use tokio::sync::{mpsc, Mutex, RwLock};
use tokio::time::{interval, Duration};
use tracing::{debug, error, info, warn};

/// 组件管理器
pub struct ComponentManager {
    /// 注册的组件
    components: Arc<RwLock<HashMap<String, Arc<Mutex<Box<dyn Component + Send>>>>>>,
    /// 组件元数据
    metadata: Arc<RwLock<HashMap<String, ComponentMetadata>>>,
    /// 组件配置
    configs: Arc<RwLock<HashMap<String, ComponentConfig>>>,
    /// 进程监管器
    supervisor: Arc<ProcessSupervisor>,
    /// 全局配置目录
    base_dir: PathBuf,
    /// 事件广播
    event_broadcast: Arc<Mutex<mpsc::Sender<(String, ComponentEvent)>>>,
}

/// 组件注册表配置
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ComponentRegistry {
    pub components: Vec<ComponentRegistration>,
}

impl ComponentManager {
    /// 创建组件管理器
    pub async fn new(base_dir: impl AsRef<Path>) -> Result<Self, ComponentError> {
        let base = base_dir.as_ref().to_path_buf();
        
        // 确保基础目录存在
        if !base.exists() {
            fs::create_dir_all(&base).await.map_err(|e| {
                ComponentError::InitializationFailed(format!(
                    "Failed to create base directory: {}",
                    e
                ))
            })?;
        }

        let (event_tx, mut event_rx) = mpsc::channel(100);
        
        let manager = Self {
            components: Arc::new(RwLock::new(HashMap::new())),
            metadata: Arc::new(RwLock::new(HashMap::new())),
            configs: Arc::new(RwLock::new(HashMap::new())),
            supervisor: Arc::new(ProcessSupervisor::new()),
            base_dir: base,
            event_broadcast: Arc::new(Mutex::new(event_tx)),
        };

        // 启动事件处理任务
        let components = manager.components.clone();
        tokio::spawn(async move {
            while let Some((component_id, event)) = event_rx.recv().await {
                debug!("Event from {}: {:?}", component_id, event);
                // 可以在这里添加全局事件处理逻辑
            }
        });

        Ok(manager)
    }

    /// 注册组件
    pub async fn register(
        &self,
        metadata: ComponentMetadata,
        component: Arc<Mutex<Box<dyn Component + Send>>>,
    ) -> Result<(), ComponentError> {
        let id = metadata.id.clone();
        info!("Registering component: {}", id);

        // 保存元数据
        {
            let mut meta = self.metadata.write().await;
            meta.insert(id.clone(), metadata.clone());
        }

        // 加载或创建默认配置
        let config = self.load_or_create_config(&metadata).await?;
        
        {
            let mut configs = self.configs.write().await;
            configs.insert(id.clone(), config.clone());
        }

        // 保存组件
        {
            let mut comps = self.components.write().await;
            comps.insert(id.clone(), component);
        }

        // 初始化组件
        {
            let comps = self.components.read().await;
            if let Some(comp) = comps.get(&id) {
                let mut guard = comp.lock().await;
                guard.initialize(config).await?;
            }
        }

        info!("Component {} registered and initialized", id);
        Ok(())
    }

    /// 启动组件
    pub async fn start_component(&self, id: &str) -> Result<(), ComponentError> {
        let components = self.components.read().await;
        let component = components
            .get(id)
            .ok_or_else(|| ComponentError::NotFound(id.to_string()))?;

        let mut guard = component.lock().await;
        guard.start().await?;
        
        drop(guard);
        drop(components);

        info!("Component {} started", id);
        Ok(())
    }

    /// 停止组件
    pub async fn stop_component(&self, id: &str) -> Result<(), ComponentError> {
        let components = self.components.read().await;
        let component = components
            .get(id)
            .ok_or_else(|| ComponentError::NotFound(id.to_string()))?;

        let mut guard = component.lock().await;
        guard.stop().await?;
        
        drop(guard);
        drop(components);

        info!("Component {} stopped", id);
        Ok(())
    }

    /// 重启组件
    pub async fn restart_component(&self, id: &str) -> Result<(), ComponentError> {
        let components = self.components.read().await;
        let component = components
            .get(id)
            .ok_or_else(|| ComponentError::NotFound(id.to_string()))?;

        let mut guard = component.lock().await;
        guard.restart().await?;
        
        drop(guard);
        drop(components);

        info!("Component {} restarted", id);
        Ok(())
    }

    /// 获取组件健康状态
    pub async fn health_check(&self, id: &str) -> Result<HealthReport, ComponentError> {
        let components = self.components.read().await;
        let component = components
            .get(id)
            .ok_or_else(|| ComponentError::NotFound(id.to_string()))?;

        let guard = component.lock().await;
        let health = guard.health().await?;
        
        drop(guard);
        drop(components);

        Ok(health)
    }

    /// 健康检查所有组件
    pub async fn health_check_all(&self) -> HashMap<String, HealthReport> {
        let components = self.components.read().await;
        let mut results = HashMap::new();

        for (id, component) in components.iter() {
            let guard = component.lock().await;
            match guard.health().await {
                Ok(report) => {
                    results.insert(id.clone(), report);
                }
                Err(e) => {
                    results.insert(
                        id.clone(),
                        HealthReport {
                            status: crate::components::types::HealthStatus::Unhealthy,
                            details: None,
                            error: Some(e.to_string()),
                            timestamp: chrono::Utc::now(),
                        },
                    );
                }
            }
        }

        results
    }

    /// 检查组件更新
    pub async fn check_updates(&self) -> HashMap<String, Option<crate::components::types::UpdateInfo>> {
        let components = self.components.read().await;
        let mut results = HashMap::new();

        for (id, component) in components.iter() {
            let guard = component.lock().await;
            match guard.check_update().await {
                Ok(info) => {
                    results.insert(id.clone(), info);
                }
                Err(_) => {
                    results.insert(id.clone(), None);
                }
            }
        }

        results
    }

    /// 更新组件
    pub async fn update_component(&self, id: &str, version: Option<&str>) -> Result<(), ComponentError> {
        let components = self.components.read().await;
        let component = components
            .get(id)
            .ok_or_else(|| ComponentError::NotFound(id.to_string()))?;

        let mut guard = component.lock().await;
        guard.update(version).await?;
        
        drop(guard);
        drop(components);

        info!("Component {} updated", id);
        Ok(())
    }

    /// 获取组件配置
    pub async fn get_config(&self, id: &str) -> Result<ComponentConfig, ComponentError> {
        let configs = self.configs.read().await;
        configs
            .get(id)
            .cloned()
            .ok_or_else(|| ComponentError::NotFound(id.to_string()))
    }

    /// 更新组件配置
    pub async fn update_config(
        &self,
        id: &str,
        config: ComponentConfig,
    ) -> Result<(), ComponentError> {
        // 保存配置
        {
            let mut configs = self.configs.write().await;
            configs.insert(id.to_string(), config.clone());
        }

        // 保存到文件
        self.save_config(id, &config).await?;

        // 通知组件重新加载
        let components = self.components.read().await;
        if let Some(component) = components.get(id) {
            let mut guard = component.lock().await;
            guard.reload_config().await?;
        }

        info!("Component {} config updated", id);
        Ok(())
    }

    /// 启动所有标记为 auto_start 的组件
    pub async fn start_auto_start(&self) -> Vec<(String, Result<(), ComponentError>)> {
        let configs = self.configs.read().await;
        let mut results = Vec::new();

        for (id, config) in configs.iter() {
            if config.enabled && config.auto_start {
                let result = self.start_component(id).await;
                results.push((id.clone(), result));
            }
        }

        results
    }

    /// 停止所有组件
    pub async fn stop_all(&self) -> Vec<(String, Result<(), ComponentError>)> {
        let components = self.components.read().await;
        let mut results = Vec::new();

        for (id, _) in components.iter() {
            let result = self.stop_component(id).await;
            results.push((id.clone(), result));
        }

        results
    }

    /// 获取所有组件状态
    pub async fn get_all_status(&self) -> Vec<ComponentRegistration> {
        let metadata = self.metadata.read().await;
        let configs = self.configs.read().await;
        let components = self.components.read().await;

        let mut registrations = Vec::new();

        for (id, meta) in metadata.iter() {
            let config = configs.get(id).cloned().unwrap_or_else(|| ComponentConfig {
                enabled: false,
                auto_start: false,
                log_level: LogLevel::Info,
                data_dir: String::new(),
                config_dir: String::new(),
                log_dir: String::new(),
                host: "127.0.0.1".to_string(),
                port: 0,
                max_memory: None,
                max_cpu: None,
                extra: HashMap::new(),
            });

            let status = if let Some(comp) = components.get(id) {
                let guard = comp.lock().await;
                // 获取实际状态
                ComponentRuntimeStatus::Initialized
            } else {
                ComponentRuntimeStatus::Uninitialized
            };

            registrations.push(ComponentRegistration {
                metadata: meta.clone(),
                config,
                status,
            });
        }

        registrations
    }

    /// 订阅组件事件
    pub async fn subscribe(&self, id: &str) -> Result<mpsc::Receiver<ComponentEvent>, ComponentError> {
        let components = self.components.read().await;
        let component = components
            .get(id)
            .ok_or_else(|| ComponentError::NotFound(id.to_string()))?;

        let mut guard = component.lock().await;
        let receiver = guard.subscribe();
        
        drop(guard);
        drop(components);

        Ok(receiver)
    }

    /// 调用组件方法（泛型接口）
    pub async fn call<T, R>(
        &self,
        component_id: &str,
        method: impl FnOnce(&dyn Component) -> R,
    ) -> Result<R, ComponentError> {
        let components = self.components.read().await;
        let component = components
            .get(component_id)
            .ok_or_else(|| ComponentError::NotFound(component_id.to_string()))?;

        let guard = component.lock().await;
        // 注意：这里需要一个同步方法，可能需要调整 trait 设计
        // 暂时返回错误
        drop(guard);
        drop(components);

        Err(ComponentError::NotFound("Method call not implemented".to_string()))
    }

    // ============ 私有方法 ============

    /// 加载或创建默认配置
    async fn load_or_create_config(
        &self,
        metadata: &ComponentMetadata,
    ) -> Result<ComponentConfig, ComponentError> {
        let config_path = self.base_dir
            .join(&metadata.id)
            .join("config.yaml");

        if config_path.exists() {
            // 加载现有配置
            let content = fs::read_to_string(&config_path).await.map_err(|e| {
                ComponentError::ConfigError(format!("Failed to read config: {}", e))
            })?;

            let config: ComponentConfig = serde_yaml::from_str(&content).map_err(|e| {
                ComponentError::ConfigError(format!("Failed to parse config: {}", e))
            })?;

            return Ok(config);
        }

        // 创建默认配置
        let default_config = self.create_default_config(metadata);
        
        // 保存到文件
        self.save_config(&metadata.id, &default_config).await?;

        Ok(default_config)
    }

    /// 创建默认配置
    fn create_default_config(&self, metadata: &ComponentMetadata) -> ComponentConfig {
        let component_dir = self.base_dir.join(&metadata.id);

        ComponentConfig {
            enabled: metadata.default_enabled,
            auto_start: metadata.default_enabled,
            log_level: LogLevel::Info,
            data_dir: component_dir.join("data").to_string_lossy().to_string(),
            config_dir: component_dir.to_string_lossy().to_string(),
            log_dir: component_dir.join("logs").to_string_lossy().to_string(),
            host: "127.0.0.1".to_string(),
            port: metadata.network.port,
            max_memory: None,
            max_cpu: None,
            extra: HashMap::new(),
        }
    }

    /// 保存配置
    async fn save_config(&self, id: &str, config: &ComponentConfig) -> Result<(), ComponentError> {
        let config_path = self.base_dir.join(id);
        
        if !config_path.exists() {
            fs::create_dir_all(&config_path).await.map_err(|e| {
                ComponentError::Io(e)
            })?;
        }

        let config_file = config_path.join("config.yaml");
        let content = serde_yaml::to_string(config).map_err(|e| {
            ComponentError::Serialization(e)
        })?;

        fs::write(&config_file, content).await.map_err(|e| {
            ComponentError::Io(e)
        })?;

        Ok(())
    }

    /// 导出注册表
    pub async fn export_registry(&self) -> Result<ComponentRegistry, ComponentError> {
        let registrations = self.get_all_status().await;
        Ok(ComponentRegistry { components: registrations })
    }

    /// 导入注册表
    pub async fn import_registry(&self, registry: ComponentRegistry) -> Result<(), ComponentError> {
        // 这里可以实现批量注册逻辑
        // 需要配合具体的组件工厂
        info!("Importing registry with {} components", registry.components.len());
        Ok(())
    }
}

impl Default for ComponentManager {
    fn default() -> Self {
        panic!("ComponentManager requires a base directory")
    }
}
