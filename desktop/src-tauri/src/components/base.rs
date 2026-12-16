use crate::components::types::{
    Component, ComponentConfig, ComponentError, ComponentEvent, ComponentMetadata,
    ComponentRuntimeStatus, ComponentVersion, HealthReport, HealthStatus, LogLevel,
    ProcessInfo, UpdateInfo,
};
use crate::components::supervisor::{HealthCheckConfig, ProcessSupervisor, RestartPolicy};
use async_trait::async_trait;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use tokio::fs;
use tokio::io::{AsyncBufReadExt, BufReader};
use tokio::process::{Child, Command};
use tokio::sync::{mpsc, RwLock};
use tokio::time::{sleep, Duration, Instant};
use tracing::{debug, error, info, warn};

/// 组件基类
pub struct BaseComponent {
    /// 元数据
    metadata: ComponentMetadata,
    /// 配置
    config: RwLock<ComponentConfig>,
    /// 进程信息
    process_info: RwLock<Option<ProcessInfo>>,
    /// 运行时状态
    status: RwLock<ComponentRuntimeStatus>,
    /// 事件发送器
    event_sender: mpsc::Sender<ComponentEvent>,
    /// 事件接收器（由外部持有）
    event_receiver: RwLock<Option<mpsc::Receiver<ComponentEvent>>>,
    /// 二进制文件路径
    binary_path: RwLock<Option<PathBuf>>,
    /// 监管器引用
    supervisor: Option<ProcessSupervisor>,
}

impl BaseComponent {
    pub fn new(metadata: ComponentMetadata) -> (Self, mpsc::Receiver<ComponentEvent>) {
        let (event_sender, event_receiver) = mpsc::channel(100);
        
        let component = Self {
            metadata,
            config: RwLock::new(ComponentConfig {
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
            }),
            process_info: RwLock::new(None),
            status: RwLock::new(ComponentRuntimeStatus::Uninitialized),
            event_sender,
            event_receiver: RwLock::new(None),
            binary_path: RwLock::new(None),
            supervisor: None,
        };

        (component, event_receiver)
    }

    /// 获取组件ID
    pub fn id(&self) -> &str {
        &self.metadata.id
    }

    /// 获取元数据
    pub fn metadata(&self) -> &ComponentMetadata {
        &self.metadata
    }

    /// 获取配置
    pub async fn config(&self) -> ComponentConfig {
        self.config.read().await.clone()
    }

    /// 获取状态
    pub async fn status(&self) -> ComponentRuntimeStatus {
        self.status.read().await.clone()
    }

    /// 设置监管器
    pub fn set_supervisor(&mut self, supervisor: ProcessSupervisor) {
        self.supervisor = Some(supervisor);
    }

    /// 设置二进制路径
    pub async fn set_binary_path(&self, path: PathBuf) {
        let mut binary = self.binary_path.write().await;
        *binary = Some(path);
    }

    /// 获取二进制路径
    pub async fn binary_path(&self) -> Option<PathBuf> {
        self.binary_path.read().await.clone()
    }

    /// 确保目录存在
    pub async fn ensure_directories(&self, config: &ComponentConfig) -> Result<(), ComponentError> {
        let dirs = [
            &config.data_dir,
            &config.config_dir,
            &config.log_dir,
        ];

        for dir in &dirs {
            let path = PathBuf::from(shellexpand::tilde(dir).to_string());
            if !path.exists() {
                fs::create_dir_all(&path).await.map_err(|e| {
                    ComponentError::InitializationFailed(format!(
                        "Failed to create directory {}: {}",
                        path.display(),
                        e
                    ))
                })?;
                info!("Created directory: {}", path.display());
            }
        }

        Ok(())
    }

    /// 启动子进程
    pub async fn spawn_process(
        &self,
        binary: &Path,
        args: &[String],
        envs: Option<HashMap<String, String>>,
    ) -> Result<Child, ComponentError> {
        info!(
            "Spawning process: {} with args: {:?}",
            binary.display(),
            args
        );

        let mut cmd = Command::new(binary);
        cmd.args(args)
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);

        if let Some(env) = envs {
            cmd.envs(env);
        }

        let child = cmd.spawn().map_err(|e| {
            ComponentError::ProcessError(format!(
                "Failed to spawn process: {}",
                e
            ))
        })?;

        Ok(child)
    }

    /// 启动日志转发任务
    pub async fn start_log_forwarding(
        &self,
        stdout: Option<std::process::ChildStdout>,
        stderr: Option<std::process::ChildStderr>,
    ) {
        let sender = self.event_sender.clone();
        let component_id = self.metadata.id.clone();

        // 转发 stdout
        if let Some(stdout) = stdout {
            tokio::spawn(async move {
                let reader = BufReader::new(tokio::process::ChildStdout::from(stdout)?);
                let mut lines = reader.lines();

                while let Ok(Some(line)) = lines.next_line().await {
                    let _ = sender
                        .send(ComponentEvent::Log {
                            level: LogLevel::Info,
                            message: line,
                        })
                        .await;
                }
                
                Ok::<(), std::io::Error>(())
            });
        }

        // 转发 stderr
        if let Some(stderr) = stderr {
            let sender = self.event_sender.clone();
            tokio::spawn(async move {
                let reader = BufReader::new(tokio::process::ChildStderr::from(stderr)?);
                let mut lines = reader.lines();

                while let Ok(Some(line)) = lines.next_line().await {
                    let _ = sender
                        .send(ComponentEvent::Log {
                            level: LogLevel::Error,
                            message: line,
                        })
                        .await;
                }
                
                Ok::<(), std::io::Error>(())
            });
        }
    }

    /// 等待健康检查通过
    pub async fn wait_for_healthy(&self, timeout_secs: u64) -> Result<(), ComponentError> {
        let start = Instant::now();
        let timeout = Duration::from_secs(timeout_secs);

        while start.elapsed() < timeout {
            match self.health().await {
                Ok(report) if report.status == HealthStatus::Healthy => {
                    return Ok(());
                }
                _ => {
                    sleep(Duration::from_millis(500)).await;
                }
            }
        }

        Err(ComponentError::HealthCheckFailed(
            "Timeout waiting for healthy".to_string()
        ))
    }

    /// 发送事件
    pub async fn emit(&self, event: ComponentEvent) {
        let _ = self.event_sender.send(event).await;
    }

    /// 更新状态
    pub async fn set_status(&self, status: ComponentRuntimeStatus) {
        let mut s = self.status.write().await;
        *s = status.clone();
        
        let event = match status {
            ComponentRuntimeStatus::Initialized => ComponentEvent::Initialized,
            ComponentRuntimeStatus::Running => ComponentEvent::Started,
            ComponentRuntimeStatus::Stopped => ComponentEvent::Stopped,
            ComponentRuntimeStatus::Error(ref msg) => ComponentEvent::Error(msg.clone()),
            _ => return,
        };
        
        self.emit(event).await;
    }

    /// 注册到监管器
    pub async fn register_with_supervisor(
        &self,
        process_info: ProcessInfo,
    ) -> Result<(), ComponentError> {
        if let Some(ref supervisor) = self.supervisor {
            let restart_policy = RestartPolicy {
                auto_restart: self.config.read().await.auto_start,
                max_restarts: 5,
                restart_delay_secs: 5,
                reset_window_secs: 300,
            };

            let health_config = HealthCheckConfig {
                enabled: true,
                interval_secs: 30,
                timeout_secs: 10,
                failure_threshold: 3,
                success_threshold: 2,
            };

            supervisor.watch(
                self.metadata.id.clone(),
                process_info,
                restart_policy,
                health_config,
                self.event_sender.clone(),
            ).await?;
        }

        Ok(())
    }
}

#[async_trait]
impl Component for BaseComponent {
    fn metadata(&self) -> &ComponentMetadata {
        &self.metadata
    }

    fn config(&self) -> &ComponentConfig {
        // 这是一个同步方法，但在基类中我们需要处理异步的 RwLock
        // 实际的子类应该覆盖这个方法
        panic!("BaseComponent::config should be overridden")
    }

    async fn initialize(&mut self, config: ComponentConfig) -> Result<(), ComponentError> {
        info!("Initializing component: {}", self.metadata.id);
        
        // 保存配置
        {
            let mut cfg = self.config.write().await;
            *cfg = config.clone();
        }

        // 确保目录存在
        self.ensure_directories(&config).await?;

        // 设置状态
        self.set_status(ComponentRuntimeStatus::Initialized).await;

        info!("Component {} initialized", self.metadata.id);
        Ok(())
    }

    async fn start(&mut self) -> Result<(), ComponentError> {
        Err(ComponentError::ProcessError(
            "start() must be implemented by subclass".to_string()
        ))
    }

    async fn stop(&mut self) -> Result<(), ComponentError> {
        info!("Stopping component: {}", self.metadata.id);

        // 从监管器移除
        if let Some(ref supervisor) = self.supervisor {
            supervisor.unwatch(&self.metadata.id).await.ok();
        }

        // 停止进程
        let mut info = self.process_info.write().await;
        if let Some(ref mut p) = *info {
            if let Err(e) = p.child.kill().await {
                warn!("Failed to kill process: {}", e);
            }
        }
        *info = None;

        self.set_status(ComponentRuntimeStatus::Stopped).await;
        info!("Component {} stopped", self.metadata.id);
        
        Ok(())
    }

    async fn health(&self) -> Result<HealthReport, ComponentError> {
        // 子类应该覆盖这个方法
        let has_process = self.process_info.read().await.is_some();
        
        if has_process {
            Ok(HealthReport {
                status: HealthStatus::Healthy,
                details: None,
                error: None,
                timestamp: chrono::Utc::now(),
            })
        } else {
            Ok(HealthReport {
                status: HealthStatus::Down,
                details: None,
                error: Some("Process not running".to_string()),
                timestamp: chrono::Utc::now(),
            })
        }
    }

    async fn check_update(&self) -> Result<Option<UpdateInfo>, ComponentError> {
        // 默认实现：检查 GitHub releases
        // 子类可以覆盖
        Ok(None)
    }

    async fn update(&mut self, _version: Option<&str>) -> Result<(), ComponentError> {
        Err(ComponentError::UpdateFailed(
            "update() must be implemented by subclass".to_string()
        ))
    }

    async fn reload_config(&mut self) -> Result<(), ComponentError> {
        // 默认实现：向进程发送 SIGHUP 信号
        let info = self.process_info.read().await;
        if let Some(ref p) = *info {
            // 在 Unix 系统上发送 SIGHUP
            #[cfg(unix)]
            {
                use nix::sys::signal::{kill, Signal};
                use nix::unistd::Pid;
                
                if let Err(e) = kill(Pid::from_raw(p.pid as i32), Signal::SIGHUP) {
                    warn!("Failed to send SIGHUP: {}", e);
                }
            }
        }
        
        Ok(())
    }

    fn process_info(&self) -> Option<&ProcessInfo> {
        // 同步方法，返回静态引用
        // 注意：实际实现可能需要 Arc<RwLock<>>
        None
    }

    fn subscribe(&mut self) -> mpsc::Receiver<ComponentEvent> {
        // 返回一个新的接收器
        // 注意：这会导致原来的接收者失效
        let (tx, rx) = mpsc::channel(100);
        let mut receiver = self.event_receiver.blocking_write();
        *receiver = Some(rx);
        
        // 返回给调用者
        let (tx2, rx2) = mpsc::channel(100);
        rx2
    }
}
