//! TokenNet Component System
//! 
//! A modular component architecture for managing external services.
//! All third-party solutions are isolated as independent components.

pub mod base;
pub mod gateway;
pub mod llama_engine;
pub mod manager;
pub mod supervisor;
pub mod types;

pub use base::BaseComponent;
pub use gateway::{create_default_gateway, GatewayComponent};
pub use llama_engine::{create_llama_engine, LlamaEngineComponent, check_llama_availability};
pub use manager::{ComponentManager, ComponentRegistry};
pub use supervisor::{HealthCheckConfig, ProcessSupervisor, ProcessStatus, RestartPolicy};
pub use types::*;

use std::path::PathBuf;
use tokio::sync::mpsc;

/// 创建完整的组件系统
/// 
/// 默认包含 Gateway 组件，可选 LlamaEngine
pub async fn create_component_system(
    base_dir: impl AsRef<std::path::Path>,
) -> Result<(ComponentManager, mpsc::Receiver<(String, ComponentEvent)>), ComponentError> {
    let base = base_dir.as_ref().to_path_buf();
    let manager = ComponentManager::new(&base).await?;
    
    // 创建全局事件接收器
    let (tx, rx) = mpsc::channel(100);
    
    // 注册 Gateway 组件（默认内置）
    let (gateway, mut gateway_rx) = create_default_gateway();
    let gateway_arc = std::sync::Arc::new(tokio::sync::Mutex::new(
        Box::new(gateway) as Box<dyn Component + Send>
    ));
    
    manager.register(
        ComponentMetadata {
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
        },
        gateway_arc,
    ).await?;
    
    // 转发 Gateway 事件到全局接收器
    let tx_clone = tx.clone();
    tokio::spawn(async move {
        while let Some(event) = gateway_rx.recv().await {
            let _ = tx_clone.send(("gateway".to_string(), event)).await;
        }
    });
    
    // 检查并注册 LlamaEngine 组件（可选）
    if check_llama_availability().await {
        info!("llama.cpp detected, registering LlamaEngine component");
        
        let (llama, mut llama_rx) = create_llama_engine();
        let llama_arc = std::sync::Arc::new(tokio::sync::Mutex::new(
            Box::new(llama) as Box<dyn Component + Send>
        ));
        
        manager.register(
            ComponentMetadata {
                id: "llama-engine".to_string(),
                name: "LLama.cpp Inference Engine".to_string(),
                version: "0.0.0".to_string(),
                component_type: ComponentType::Binary,
                repository: "https://github.com/ggerganov/llama.cpp".to_string(),
                license: "MIT".to_string(),
                resources: ResourceRequirements {
                    min_cpu: 2.0,
                    min_memory: 4096,
                    disk_space: 10240,
                    gpu: true,
                },
                network: NetworkConfig {
                    port: 8080,
                    protocol: "http".to_string(),
                    health_endpoint: "/health".to_string(),
                },
                default_enabled: false,
                builtin: false,
            },
            llama_arc,
        ).await?;
        
        // 转发 LlamaEngine 事件
        let tx_clone = tx.clone();
        tokio::spawn(async move {
            while let Some(event) = llama_rx.recv().await {
                let _ = tx_clone.send(("llama-engine".to_string(), event)).await;
            }
        });
    } else {
        info!("llama.cpp not detected, skipping LlamaEngine registration");
    }
    
    Ok((manager, rx))
}

/// 初始化日志
fn init_logging() {
    use tracing_subscriber::{layer::SubscriberExt, util::SubscriberInitExt};
    
    tracing_subscriber::registry()
        .with(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "tokennet_components=info".into()),
        )
        .with(tracing_subscriber::fmt::layer())
        .init();
}

#[macro_export]
macro_rules! component_info {
    ($($arg:tt)*) => {
        tracing::info!($($arg)*)
    };
}

#[macro_export]
macro_rules! component_warn {
    ($($arg:tt)*) => {
        tracing::warn!($($arg)*)
    };
}

#[macro_export]
macro_rules! component_error {
    ($($arg:tt)*) => {
        tracing::error!($($arg)*)
    };
}

#[macro_export]
macro_rules! component_debug {
    ($($arg:tt)*) => {
        tracing::debug!($($arg)*)
    };
}
