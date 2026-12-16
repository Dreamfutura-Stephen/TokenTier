use crate::components::types::{ComponentError, ComponentEvent, HealthReport, HealthStatus, LogLevel, ProcessInfo};
use std::collections::HashMap;
use std::process::{Child, ExitStatus};
use std::sync::Arc;
use tokio::sync::{mpsc, Mutex, RwLock};
use tokio::time::{duration, interval, sleep, Duration, Instant};
use tracing::{debug, error, info, warn};

/// 被监管的进程信息
#[derive(Debug)]
struct SupervisedProcess {
    component_id: String,
    process_info: Arc<RwLock<ProcessInfo>>,
    restart_policy: RestartPolicy,
    health_check_config: HealthCheckConfig,
    last_health_check: Arc<RwLock<Instant>>,
    consecutive_failures: Arc<RwLock<u32>>,
    event_sender: mpsc::Sender<ComponentEvent>,
    shutdown_tx: Option<mpsc::Sender<()>>,
}

/// 重启策略
#[derive(Debug, Clone)]
pub struct RestartPolicy {
    /// 是否自动重启
    pub auto_restart: bool,
    /// 最大重启次数
    pub max_restarts: u32,
    /// 重启间隔（秒）
    pub restart_delay_secs: u64,
    /// 重置重启计数的窗口期（秒）
    pub reset_window_secs: u64,
}

impl Default for RestartPolicy {
    fn default() -> Self {
        Self {
            auto_restart: true,
            max_restarts: 5,
            restart_delay_secs: 5,
            reset_window_secs: 300, // 5分钟
        }
    }
}

/// 健康检查配置
#[derive(Debug, Clone)]
pub struct HealthCheckConfig {
    /// 是否启用健康检查
    pub enabled: bool,
    /// 检查间隔（秒）
    pub interval_secs: u64,
    /// 超时时间（秒）
    pub timeout_secs: u64,
    /// 连续失败多少次后判定为不健康
    pub failure_threshold: u32,
    /// 成功多少次后判定为健康
    pub success_threshold: u32,
}

impl Default for HealthCheckConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            interval_secs: 30,
            timeout_secs: 10,
            failure_threshold: 3,
            success_threshold: 2,
        }
    }
}

/// 进程监管器
pub struct ProcessSupervisor {
    /// 被监管的进程
    processes: Arc<RwLock<HashMap<String, SupervisedProcess>>>,
    /// 监管任务句柄
    supervision_handles: Arc<Mutex<HashMap<String, tokio::task::JoinHandle<()>>>>,
    /// 全局停止信号
    shutdown_tx: Arc<Mutex<Option<mpsc::Sender<()>>>>,
}

impl ProcessSupervisor {
    pub fn new() -> Self {
        Self {
            processes: Arc::new(RwLock::new(HashMap::new())),
            supervision_handles: Arc::new(Mutex::new(HashMap::new())),
            shutdown_tx: Arc::new(Mutex::new(None)),
        }
    }

    /// 开始监管一个进程
    pub async fn watch(
        &self,
        component_id: String,
        process_info: ProcessInfo,
        restart_policy: RestartPolicy,
        health_check_config: HealthCheckConfig,
        event_sender: mpsc::Sender<ComponentEvent>,
    ) -> Result<(), ComponentError> {
        let mut processes = self.processes.write().await;
        
        if processes.contains_key(&component_id) {
            return Err(ComponentError::AlreadyRunning(component_id));
        }

        let (shutdown_tx, mut shutdown_rx) = mpsc::channel(1);

        let supervised = SupervisedProcess {
            component_id: component_id.clone(),
            process_info: Arc::new(RwLock::new(process_info)),
            restart_policy,
            health_check_config,
            last_health_check: Arc::new(RwLock::new(Instant::now())),
            consecutive_failures: Arc::new(RwLock::new(0)),
            event_sender: event_sender.clone(),
            shutdown_tx: Some(shutdown_tx),
        };

        processes.insert(component_id.clone(), supervised);
        drop(processes); // 释放锁

        // 启动监管任务
        let processes_clone = self.processes.clone();
        let handles_clone = self.supervision_handles.clone();
        
        let handle = tokio::spawn(async move {
            Self::supervision_loop(
                component_id.clone(),
                processes_clone,
                handles_clone,
                shutdown_rx,
            )
            .await;
        });

        let mut handles = self.supervision_handles.lock().await;
        handles.insert(component_id, handle);

        info!("Started supervising component: {}", component_id);
        Ok(())
    }

    /// 停止监管一个进程
    pub async fn unwatch(&self, component_id: &str) -> Result<(), ComponentError> {
        // 1. 发送停止信号
        {
            let processes = self.processes.read().await;
            if let Some(process) = processes.get(component_id) {
                if let Some(tx) = &process.shutdown_tx {
                    let _ = tx.send(()).await;
                }
            }
        }

        // 2. 等待监管任务结束
        let mut handles = self.supervision_handles.lock().await;
        if let Some(handle) = handles.remove(component_id) {
            // 给监管任务一些时间来清理
            tokio::time::timeout(Duration::from_secs(5), handle)
                .await
                .ok();
        }

        // 3. 强制终止进程
        {
            let mut processes = self.processes.write().await;
            if let Some(process) = processes.remove(component_id) {
                let mut info = process.process_info.write().await;
                if let Err(e) = info.child.kill() {
                    warn!("Failed to kill process {}: {}", component_id, e);
                }
            }
        }

        info!("Stopped supervising component: {}", component_id);
        Ok(())
    }

    /// 监管主循环
    async fn supervision_loop(
        component_id: String,
        processes: Arc<RwLock<HashMap<String, SupervisedProcess>>>,
        _handles: Arc<Mutex<HashMap<String, tokio::task::JoinHandle<()>>>>,
        mut shutdown_rx: mpsc::Receiver<()>,
    ) {
        let mut health_check_interval = interval(Duration::from_secs(30));
        let mut restart_attempts = 0u32;
        let mut last_restart = Instant::now();

        loop {
            tokio::select! {
                // 健康检查定时器
                _ = health_check_interval.tick() => {
                    if let Err(e) = Self::perform_health_check(&component_id, &processes).await {
                        warn!("Health check failed for {}: {}", component_id, e);
                        
                        // 检查是否需要重启
                        let should_restart = {
                            let processes_guard = processes.read().await;
                            if let Some(process) = processes_guard.get(&component_id) {
                                let failures = *process.consecutive_failures.read().await;
                                let policy = &process.restart_policy;
                                
                                // 重置计数器逻辑
                                if last_restart.elapsed().as_secs() > policy.reset_window_secs {
                                    restart_attempts = 0;
                                }
                                
                                policy.auto_restart && 
                                failures >= policy.failure_threshold &&
                                restart_attempts < policy.max_restarts
                            } else {
                                false
                            }
                        };

                        if should_restart {
                            warn!("Attempting to restart component: {}", component_id);
                            
                            if let Err(e) = Self::restart_process(&component_id, &processes).await {
                                error!("Failed to restart {}: {}", component_id, e);
                            } else {
                                restart_attempts += 1;
                                last_restart = Instant::now();
                            }
                        }
                    }
                }

                // 进程退出监控
                _ = Self::check_process_exit(&component_id, &processes) => {
                    warn!("Process {} exited unexpectedly", component_id);
                    
                    // 发送错误事件
                    let processes_guard = processes.read().await;
                    if let Some(process) = processes_guard.get(&component_id) {
                        let _ = process.event_sender.send(ComponentEvent::Error(
                            "Process exited unexpectedly".to_string()
                        )).await;
                    }
                    drop(processes_guard);

                    // 尝试自动重启
                    let should_restart = {
                        let processes_guard = processes.read().await;
                        if let Some(process) = processes_guard.get(&component_id) {
                            let policy = &process.restart_policy;
                            
                            if last_restart.elapsed().as_secs() > policy.reset_window_secs {
                                restart_attempts = 0;
                            }
                            
                            policy.auto_restart && restart_attempts < policy.max_restarts
                        } else {
                            false
                        }
                    };

                    if should_restart {
                        sleep(Duration::from_secs(5)).await;
                        
                        if let Err(e) = Self::restart_process(&component_id, &processes).await {
                            error!("Failed to restart {}: {}", component_id, e);
                            break;
                        }
                        
                        restart_attempts += 1;
                        last_restart = Instant::now();
                    } else {
                        break;
                    }
                }

                // 停止信号
                _ = shutdown_rx.recv() => {
                    info!("Received shutdown signal for {}", component_id);
                    break;
                }
            }
        }

        info!("Supervision loop ended for {}", component_id);
    }

    /// 执行健康检查
    async fn perform_health_check(
        component_id: &str,
        processes: &Arc<RwLock<HashMap<String, SupervisedProcess>>>,
    ) -> Result<(), ComponentError> {
        let processes_guard = processes.read().await;
        let process = processes_guard
            .get(component_id)
            .ok_or_else(|| ComponentError::NotFound(component_id.to_string()))?;

        let health_config = process.health_check_config.clone();
        
        if !health_config.enabled {
            return Ok(());
        }

        // 检查进程是否还在运行
        let mut info = process.process_info.write().await;
        match info.child.try_wait() {
            Ok(None) => {
                // 进程仍在运行，可以尝试HTTP健康检查
            }
            Ok(Some(_status)) => {
                return Err(ComponentError::ProcessError(
                    "Process has exited".to_string()
                ));
            }
            Err(e) => {
                return Err(ComponentError::ProcessError(format!(
                    "Failed to check process status: {}",
                    e
                )));
            }
        }
        drop(info);
        drop(processes_guard);

        // TODO: 对于支持HTTP健康检查的组件，可以在这里执行HTTP检查
        // 这需要组件暴露其网络配置

        Ok(())
    }

    /// 检查进程是否退出
    async fn check_process_exit(
        component_id: &str,
        processes: &Arc<RwLock<HashMap<String, SupervisedProcess>>>,
    ) {
        loop {
            let processes_guard = processes.read().await;
            if let Some(process) = processes_guard.get(component_id) {
                let mut info = process.process_info.write().await;
                match info.child.try_wait() {
                    Ok(Some(_)) => return, // 进程已退出
                    Ok(None) => {
                        // 进程仍在运行
                        drop(info);
                        drop(processes_guard);
                        sleep(Duration::from_secs(1)).await;
                    }
                    Err(_) => return,
                }
            } else {
                return;
            }
        }
    }

    /// 重启进程
    async fn restart_process(
        component_id: &str,
        processes: &Arc<RwLock<HashMap<String, SupervisedProcess>>>,
    ) -> Result<(), ComponentError> {
        let mut processes_guard = processes.write().await;
        let process = processes_guard
            .get_mut(component_id)
            .ok_or_else(|| ComponentError::NotFound(component_id.to_string()))?;

        // 停止旧进程
        {
            let mut info = process.process_info.write().await;
            if let Err(e) = info.child.kill() {
                warn!("Failed to kill old process: {}", e);
            }
            
            // 等待进程完全退出
            let _ = tokio::time::timeout(Duration::from_secs(10), async {
                loop {
                    match info.child.try_wait() {
                        Ok(Some(_)) => break,
                        _ => sleep(Duration::from_millis(100)).await,
                    }
                }
            })
            .await;
        }

        // 更新重启计数
        {
            let mut info = process.process_info.write().await;
            info.restart_count += 1;
        }

        // 发送重启事件
        let _ = process
            .event_sender
            .send(ComponentEvent::Restarted)
            .await;

        info!("Process {} restarted", component_id);
        Ok(())
    }

    /// 获取进程状态
    pub async fn get_process_status(&self, component_id: &str) -> Option<ProcessStatus> {
        let processes = self.processes.read().await;
        processes.get(component_id).map(|p| {
            let info = p.process_info.blocking_read();
            ProcessStatus {
                pid: info.pid,
                restart_count: info.restart_count,
                start_time: info.start_time,
                last_health_check: *p.last_health_check.blocking_read(),
                consecutive_failures: *p.consecutive_failures.blocking_read(),
            }
        })
    }

    /// 停止所有监管
    pub async fn stop_all(&self) {
        let process_ids: Vec<String> = {
            let processes = self.processes.read().await;
            processes.keys().cloned().collect()
        };

        for id in process_ids {
            if let Err(e) = self.unwatch(&id).await {
                error!("Failed to stop supervising {}: {}", id, e);
            }
        }
    }
}

/// 进程状态信息
#[derive(Debug, Clone)]
pub struct ProcessStatus {
    pub pid: u32,
    pub restart_count: u32,
    pub start_time: chrono::DateTime<chrono::Utc>,
    pub last_health_check: Instant,
    pub consecutive_failures: u32,
}

impl Default for ProcessSupervisor {
    fn default() -> Self {
        Self::new()
    }
}
