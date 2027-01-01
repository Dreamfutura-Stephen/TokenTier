#![allow(unexpected_cfgs)]
#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]

#[cfg(any(windows, test))]
mod tray_behavior;
#[cfg(windows)]
mod windows_tray;

mod app_update;
mod tray_language;
mod agent_channels;
mod agent_installations;
mod billing_config;
mod official_purchases;
mod channel_balance;
mod relay_quota;
mod reset_feeds;
mod system_notification;
mod island_notification;
mod island_plans;
mod island_quota;
mod local_calls;
mod local_channels;
mod local_usage;
mod storage;
mod quota_history;
mod media_usage;
mod price_sheet;
mod provider_models;
mod report_agent;
mod report_cli;
mod usage_poster;
mod usage_parser;

use local_usage::sources;
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::Manager;
#[cfg(not(windows))]
use tauri::{SystemTray, SystemTrayEvent};

#[cfg(target_os = "macos")]
#[allow(unexpected_cfgs)]
fn set_macos_dock_icon() {
    use cocoa::appkit::NSApp;
    use cocoa::base::{id, nil};
    use objc::{class, msg_send, sel, sel_impl};

    let bytes = include_bytes!("../icons/dock-icon.png");

    unsafe {
        let data: id = msg_send![class!(NSData), dataWithBytes: bytes.as_ptr() length: bytes.len()];
        let image: id = msg_send![class!(NSImage), alloc];
        let image: id = msg_send![image, initWithData: data];

        if image != nil {
            let app = NSApp();
            let _: () = msg_send![app, setApplicationIconImage: image];
        }
    }
}

#[cfg(not(target_os = "macos"))]
fn set_macos_dock_icon() {}

fn num_cpus_approx() -> usize {
    std::process::Command::new("sysctl")
        .args(["-n", "hw.logicalcpu"])
        .output()
        .ok()
        .and_then(|o| String::from_utf8(o.stdout).ok())
        .and_then(|s| s.trim().parse::<usize>().ok())
        .unwrap_or(8)
}

// 系统监控数据结构
#[derive(Serialize, Deserialize, Clone)]
pub struct SystemStats {
    pub cpu_usage: f64,
    pub memory_usage: f64,
    pub network_speed: f64,
    pub disk_usage: f64,
}

#[cfg(target_os = "macos")]
fn get_system_stats_internal() -> Result<SystemStats, Box<dyn std::error::Error>> {
    use std::process::Command;

    // CPU使用率 — 用 ps 瞬时采样，避免 top -l 1 的 1~2 秒阻塞
    let cpu_usage = {
        let ps_output = Command::new("ps").args(["-A", "-o", "%cpu"]).output().ok();
        ps_output
            .and_then(|o| String::from_utf8(o.stdout).ok())
            .map(|s| {
                let total: f64 = s
                    .lines()
                    .skip(1)
                    .filter_map(|l| l.trim().parse::<f64>().ok())
                    .sum();
                // 除以逻辑核心数得到归一化百分比，最多100
                let cores = num_cpus_approx();
                (total / cores as f64).min(100.0)
            })
            .unwrap_or(45.0)
    };

    // 内存使用率
    let memory_output = Command::new("vm_stat").output()?;

    let memory_str = String::from_utf8(memory_output.stdout)?;
    let parse_vm_pages = |label: &str| -> u64 {
        memory_str
            .lines()
            .find(|line| line.contains(label))
            .and_then(|line| line.split(':').nth(1))
            .map(|num| num.trim().trim_end_matches('.').replace('.', ""))
            .and_then(|num| num.parse::<u64>().ok())
            .unwrap_or(0)
    };
    let free_memory = memory_str
        .lines()
        .find(|line| line.contains("page size of"))
        .and_then(|line| line.split("page size of").nth(1))
        .and_then(|part| part.split("bytes").next())
        .and_then(|num| num.trim().parse::<u64>().ok())
        .map(|page_size| parse_vm_pages("Pages free") * page_size)
        .unwrap_or_else(|| parse_vm_pages("Pages free") * 4096);

    let inactive_memory = memory_str
        .lines()
        .find(|line| line.contains("page size of"))
        .and_then(|line| line.split("page size of").nth(1))
        .and_then(|part| part.split("bytes").next())
        .and_then(|num| num.trim().parse::<u64>().ok())
        .map(|page_size| parse_vm_pages("Pages inactive") * page_size)
        .unwrap_or_else(|| parse_vm_pages("Pages inactive") * 4096);

    let total_memory = Command::new("sysctl")
        .args(["-n", "hw.memsize"])
        .output()
        .ok()
        .and_then(|o| String::from_utf8(o.stdout).ok())
        .and_then(|s| s.trim().parse::<u64>().ok())
        .unwrap_or(16 * 1024 * 1024 * 1024);
    let used_memory = total_memory.saturating_sub(free_memory.saturating_add(inactive_memory));
    let memory_usage = (used_memory as f64 / total_memory as f64) * 100.0;

    // 网络速度 (简化版本)
    let network_speed = 1.2 + (cpu_usage / 100.0) * 2.0; // 模拟网络速度

    // 磁盘使用率
    let disk_output = Command::new("df").arg("-h").arg("/").output()?;

    let disk_str = String::from_utf8(disk_output.stdout)?;
    let disk_usage = disk_str
        .lines()
        .nth(1)
        .and_then(|line| line.split_whitespace().nth(4))
        .and_then(|percent| percent.trim_end_matches('%').parse::<f64>().ok())
        .unwrap_or(78.0);

    Ok(SystemStats {
        cpu_usage,
        memory_usage,
        network_speed,
        disk_usage,
    })
}

#[cfg(not(target_os = "macos"))]
fn get_system_stats_internal() -> Result<SystemStats, Box<dyn std::error::Error>> {
    // 非macOS平台返回模拟数据
    Ok(SystemStats {
        cpu_usage: 45.0,
        memory_usage: 62.0,
        network_speed: 1.2,
        disk_usage: 78.0,
    })
}

#[tauri::command]
async fn get_system_stats() -> Result<SystemStats, String> {
    tauri::async_runtime::spawn_blocking(|| get_system_stats_internal().map_err(|e| e.to_string()))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
fn resize_island(app: tauri::AppHandle, expanded: bool) -> Result<(), String> {
    if expanded { island_expand(app) } else { island_collapse(app) }
}

#[cfg(target_os = "macos")]
fn send_island_ipc(cmd: &str) -> Result<(), String> {
    send_island_ipc_payload(&format!("{{\"cmd\":\"{}\"}}", cmd))
}

#[cfg(target_os = "macos")]
fn send_island_ipc_payload(payload: &str) -> Result<(), String> {
    use std::io::Write;
    use std::os::unix::net::UnixStream;
    match UnixStream::connect("/tmp/tokennet-island.sock") {
        Ok(mut stream) => stream
            .write_all(format!("{}\n", payload).as_bytes())
            .map_err(|e| e.to_string()),
        Err(e) => Err(format!("IPC connect failed: {}", e)),
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct IslandSystemSnapshot {
    cpu_pct: u32,
    mem_pct: u32,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct IslandSnapshot {
    lang: &'static str,
    cmd: &'static str,
    local_allowed: bool,
    quota_allowed: bool,
    usage_allowed: bool,
    system: IslandSystemSnapshot,
    active_agent_ids: Vec<&'static str>,
    recent_local_ids: Vec<&'static str>,
    local_calls: Vec<&'static str>,
    quota: island_quota::Quota,
    agent_plans: Vec<island_plans::Plan>,
    plan_activity: Vec<local_usage::PlanActivity>,
    balances: Vec<channel_balance::IslandBalance>,
    #[serde(skip_serializing_if = "Option::is_none")]
    usage: Option<local_usage::IslandUsage>,
}

const ISLAND_ACTIVITY_SECS: u64 = 5 * 60;

fn island_agent_id(agent_type: &str) -> Option<&'static str> {
    match agent_type {
        "codex_desktop" => Some("codex"),
        "claudecode" | "claudecode_desktop" => Some("claude"),
        "hermes_desktop" => Some("hermes_agent"),
        _ => [
            "codex",
            "claude",
            "minimax",
            "mmx",
            "dsh",
            "cursor",
            "opencode",
            "openclaw",
            "windsurf",
            "hermes_agent",
            "trae",
            "kimi",
            "codearts",
            "vscode",
        ]
        .into_iter()
        .chain(agent_channels::MANUAL_CLIENTS.iter().map(|pair| pair.0))
        .find(|id| *id == agent_type),
    }
}

fn island_active_ids(
    active_at: std::collections::BTreeMap<&'static str, u64>,
    now: u64,
) -> Vec<&'static str> {
    let mut recent: Vec<_> = active_at
        .into_iter()
        .filter(|&(_, at)| at > 0 && at <= now && now - at <= ISLAND_ACTIVITY_SECS)
        .collect();
    recent.sort_by_key(|&(_, at)| std::cmp::Reverse(at));
    recent.into_iter().map(|(id, _)| id).collect()
}

fn island_short_name(agent: &Agent) -> String {
    if let Some((_, name)) = agent_channels::MANUAL_CLIENTS.iter().find(|(id, _)| *id == agent.agent_type) {
        return name.to_string();
    }
    match agent.agent_type.as_str() {
        "cursor" => "Cursor".to_string(),
        "windsurf" => "Windsurf".to_string(),
        "codex" => "Codex".to_string(),
        "codex_desktop" => "Codex Desktop".to_string(),
        "claudecode" => "ClaudeCode".to_string(),
        "claudecode_desktop" => "ClaudeCode Desktop".to_string(),
        "vscode" => "Visual Studio Code".to_string(),
        "opencode" => "OpenCode".to_string(),
        "openclaw" => "OpenClaw".to_string(),
        "hermes_agent" => "Hermes Agent".to_string(),
        "hermes_desktop" => "Hermes Desktop".to_string(),
        _ if !agent.name.trim().is_empty() => agent.name.clone(),
        other => other.to_string(),
    }
}

fn build_island_snapshot_from(
    state: &AppState,
    system: &mut Option<(Instant, SystemStats)>,
    quota: island_quota::Quota,
    api_quotas: &island_plans::ApiQuotas,
    current: &local_usage::IslandUsage,
    send_usage: bool,
    local_calls: Vec<&'static str>,
) -> Result<IslandSnapshot, String> {
    // Rapid start/finish events must not spawn new system probes for every request.
    let system_stats = match system {
        Some((at, stats)) if at.elapsed() < Duration::from_secs(5) => stats,
        _ => &mut system.insert((Instant::now(), get_system_stats_internal().map_err(|e| e.to_string())?)).1,
    };
    let now = unix_timestamp();
    let quota_allowed = sources::quota_allowed();
    let local_allowed = sources::local_allowed();
    let (agent_plans, balances) = if quota_allowed {
        let list = state.channels.lock().map_err(|e| e.to_string())?;
        let agent_list = state.agents.lock().map_err(|e| e.to_string())?;
        api_quotas.rows(&list, &agent_list, &quota, now)
    } else { (vec![], vec![]) };
    let recent = if local_allowed { island_active_ids(current.active_at.clone(), now) } else { vec![] };
    let usage_allowed = sources::usage_allowed();
    let plan_activity = if quota_allowed && local_allowed && usage_allowed {
        current.calling_activity(&quota, &local_calls, now)
    } else { vec![] };
    Ok(IslandSnapshot {
        lang: tray_language::current(),
        cmd: "update_data",
        local_allowed,
        quota_allowed,
        usage_allowed,
        recent_local_ids: recent.clone(),
        local_calls,
        active_agent_ids: recent,
        quota: if quota_allowed { quota } else { Default::default() },
        agent_plans,
        plan_activity,
        balances,
        usage: (usage_allowed && send_usage).then(|| current.clone()),
        system: IslandSystemSnapshot {
            cpu_pct: system_stats.cpu_usage.round().clamp(0.0, 100.0) as u32,
            mem_pct: system_stats.memory_usage.round().clamp(0.0, 100.0) as u32,
        },
    })
}

#[cfg(target_os = "macos")]
fn publish_island_snapshot(_: &tauri::AppHandle, snapshot: IslandSnapshot) -> Result<(), String> {
    let payload = serde_json::to_string(&snapshot).map_err(|e| e.to_string())?;
    send_island_ipc_payload(&payload)
}

#[cfg(not(target_os = "macos"))]
fn publish_island_snapshot(app: &tauri::AppHandle, snapshot: IslandSnapshot) -> Result<(), String> {
    if let Some(window) = app.get_window("floating-island") {
        window
            .emit("island-data", snapshot)
            .map_err(|e| e.to_string())
    } else {
        Err("island window not found".to_string())
    }
}

#[tauri::command]
fn set_island_lang(app: tauri::AppHandle, lang: String) -> Result<(), String> {
    if !tray_language::change(&lang) { return Ok(()); }
    #[cfg(windows)]
    return windows_tray::sync_language(&app);
    #[cfg(not(windows))]
    {
        #[cfg(target_os = "macos")]
        // The helper can still be starting. Every snapshot also carries the language.
        let _ = send_island_ipc_payload(&json!({"cmd":"set_lang","lang":tray_language::current()}).to_string());
        app.tray_handle().set_menu(tray_language::menu()).map_err(|e| e.to_string())
    }
}

// Launch the Swift Dynamic Island subprocess.
#[cfg(target_os = "macos")]
fn launch_island_process() {
    use std::process::Command;
    let resource_dir = std::env::current_exe().ok()
        .and_then(|exe| exe.parent()?.parent().map(|p| p.join("Resources/target/island")))
        .filter(|dir| dir.join("TokenNetIsland").is_file())
        .unwrap_or_else(|| std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("target/island"));
    let path = resource_dir.join("TokenNetIsland");
    let parent_pid = std::process::id().to_string();
    if let Err(err) = Command::new(&path)
        .env("TOKENNET_PARENT_PID", parent_pid)
        .env("TOKENTIER_ISLAND_RESOURCE_DIR", resource_dir)
        .spawn()
    {
        eprintln!("[RUST] Failed to launch Swift island ({}): {}", path.display(), err);
    }
}

#[cfg(not(target_os = "macos"))]
fn launch_island_process() {}

// --- State Definitions ---

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ChannelExecutionPolicy {
    #[serde(default)]
    pub request_jitter_ms: u64,
    #[serde(default = "default_true")]
    pub strip_client_metadata: bool,
}

impl Default for ChannelExecutionPolicy {
    fn default() -> Self {
        Self {
            request_jitter_ms: 0,
            strip_client_metadata: true,
        }
    }
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Channel {
    #[serde(flatten)]
    pub quota: channel_balance::Quota,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub plan_type: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub billing_account_id: Option<String>,
    pub id: usize,
    pub name: String,
    pub vendor_type: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub provider_id: Option<String>,
    pub models: Vec<String>,
    pub weight: u32,
    pub status: String,
    #[serde(default)]
    pub is_seeding: bool, // 做种标记
    #[serde(default)]
    pub api_key: String,
    #[serde(default)]
    pub base_url: String,
    #[serde(default)]
    pub agent_types: Vec<String>,
    // Older channels used an empty agent list as a wildcard.
    #[serde(default)]
    pub explicit_agent_selection: bool,
    #[serde(default)]
    pub execution_policy: ChannelExecutionPolicy,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct OpenModel {
    pub id: usize,
    pub name: String,
    pub runtime: String,
    pub endpoint: String,
    pub api_key: String,
    pub model_name: String,
    pub context_window: u32,
    pub qps_limit: u32,
    pub quota_limit: u64,
    pub quota_used: u64,
    pub avg_latency_ms: u32,
    pub status: String,
    pub is_enabled: bool,
    pub is_shared: bool,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Token {
    pub id: usize,
    pub name: String,
    pub key: String,
    pub limit: u64,
    pub used: u64,
    pub status: String,
}

#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct Agent {
    pub id: usize,
    pub name: String,
    pub agent_type: String,
    pub route_path: String,
    pub model_map: std::collections::HashMap<String, String>,
    pub provider: String,
    pub is_enabled: bool,
    pub base_url: String,
    pub api_key: String,
    pub default_model: String,
    pub model_preferences: Vec<AgentModelPreference>,

    // ── CodingPlan quota (optional, only present when plan == "CodingPlan") ──
    #[serde(default)]
    pub plan: String, // "" | "CodingPlan"
    #[serde(default)]
    pub daily_quota_limit: u64, // 0 = unlimited
    #[serde(default)]
    pub daily_quota_used: u64,
    #[serde(default)]
    pub daily_reset_at: String, // ISO-8601 or ""
    #[serde(default)]
    pub weekly_quota_limit: u64,
    #[serde(default)]
    pub weekly_quota_used: u64,
    #[serde(default)]
    pub weekly_reset_at: String,

    // Preserve old settings when saving provider metadata. No routing is performed.
    #[serde(skip)]
    last_success_at: u64,
    #[serde(default)]
    pub status: String, // "Running" | "Idle" | "Offline"
    #[serde(default)]
    pub session_time_secs: u64, // seconds since last activation
    #[serde(default)]
    pub session_tokens_used: u64,
    #[serde(default)]
    pub gateway_ok: bool,
    #[serde(default)]
    pub execution_policy: ChannelExecutionPolicy,
}

#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct AgentModelPreference {
    pub channel_id: usize,
    pub channel_name: String,
    pub model: String,
    #[serde(default = "default_source_type")]
    pub source_type: String,
    pub priority_type: String,
    pub rank: usize,
}

#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct AgentStrategyEntry {
    pub channel_id: usize,
    pub channel_name: String,
    pub model: String,
    #[serde(default)]
    pub tool_model: String,
    #[serde(default)]
    pub upstream_model: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default)]
    pub priority: usize,
    #[serde(default = "default_weight")]
    pub weight: u32,
}

#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct AgentStrategy {
    pub agent_type: String,
    #[serde(default = "default_call_mode")]
    pub mode: String,
    #[serde(default)]
    pub entries: Vec<AgentStrategyEntry>,
    #[serde(default)]
    pub updated_at: String,
}

#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct AgentConfigBackup {
    pub id: String,
    pub agent_type: String,
    pub created_at: String,
    pub reason: String,
    #[serde(default)]
    pub strategy: Option<AgentStrategy>,
    #[serde(default)]
    pub agents: Vec<Agent>,
}

#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct AgentInstallationStatus {
    pub agent_type: String,
    pub installed: bool,
}

fn default_true() -> bool {
    true
}

fn default_weight() -> u32 {
    1
}

fn default_call_mode() -> String {
    "sequential".to_string()
}

fn default_source_type() -> String {
    "CHANNEL".to_string()
}

// --- State Management with Disk Persistence ---

#[cfg_attr(test, derive(Default))]
pub struct AppState {
    pub channels: Arc<Mutex<Vec<Channel>>>,
    pub open_models: Arc<Mutex<Vec<OpenModel>>>,
    pub tokens: Arc<Mutex<Vec<Token>>>,
    pub agents: Arc<Mutex<Vec<Agent>>>,
    pub agent_strategies: Arc<Mutex<Vec<AgentStrategy>>>,
    pub agent_config_backups: Arc<Mutex<Vec<AgentConfigBackup>>>,
}

#[derive(Serialize, Deserialize, Clone)]
pub struct ConfigData {
    pub channels: Vec<Channel>,
    #[serde(default)]
    pub open_models: Vec<OpenModel>,
    pub tokens: Vec<Token>,
    pub agents: Vec<Agent>,
    #[serde(default)]
    pub agent_strategies: Vec<AgentStrategy>,
    #[serde(default)]
    pub agent_config_backups: Vec<AgentConfigBackup>,
}

fn get_config_path() -> std::path::PathBuf {
    let mut path = std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|| std::path::PathBuf::from("."));
    path.push(".config");
    path.push("TokenNet");
    std::fs::create_dir_all(&path).ok();
    path.push("tokennet_config.json");
    path
}

fn load_config() -> ConfigData {
    let config_path = get_config_path();
    // Try loading from persistent path first
    if let Ok(data) = std::fs::read_to_string(&config_path) {
        if let Ok(config) = serde_json::from_str::<ConfigData>(&data) {
            return config;
        }
    }
    // Migrate from old relative path if exists
    if let Ok(data) = std::fs::read_to_string("tokennet_config.json") {
        if let Ok(config) = serde_json::from_str::<ConfigData>(&data) {
            // Save to new location and remove old file
            if let Ok(json_str) = serde_json::to_string_pretty(&config) {
                let _ = std::fs::write(&config_path, json_str);
            }
            let _ = std::fs::remove_file("tokennet_config.json");
            return config;
        }
    }
    default_config()
}

fn default_config() -> ConfigData {
    ConfigData {
        channels: vec![Channel {
            quota: channel_balance::Quota::default(),
            plan_type: None,
            billing_account_id: None,
            id: 1,
            name: "OpenAI 官方".to_string(),
            vendor_type: "OpenAI".to_string(),
            provider_id: None,
            models: vec!["gpt-4o".to_string()],
            weight: 10,
            status: "ACTIVE".to_string(),
            is_seeding: false,
            api_key: String::new(),
            base_url: String::new(),
            agent_types: vec![],
            explicit_agent_selection: true,
            execution_policy: ChannelExecutionPolicy::default(),
        }],
        open_models: vec![],
        tokens: vec![],
        agents: vec![],
        agent_strategies: vec![],
        agent_config_backups: vec![],
    }
}

fn config_snapshot(
    state: &AppState,
    channels: &[Channel],
    agents: &[Agent],
    strategies: &[AgentStrategy],
) -> ConfigData {
    ConfigData {
        channels: channels.to_vec(),
        open_models: state.open_models.lock().unwrap().clone(),
        tokens: state.tokens.lock().unwrap().clone(),
        agents: agents.to_vec(),
        agent_strategies: strategies.to_vec(),
        agent_config_backups: state.agent_config_backups.lock().unwrap().clone(),
    }
}

fn unix_timestamp() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

fn unix_timestamp_string() -> String {
    unix_timestamp().to_string()
}

fn atomic_write_with_rollback(
    path: &std::path::Path,
    bytes: &[u8],
    backup_path: Option<&std::path::Path>,
) -> Result<(), String> {
    atomic_write_with_rollback_inner(path, bytes, backup_path, false)
}

fn atomic_write_with_rollback_inner(
    path: &std::path::Path,
    bytes: &[u8],
    backup_path: Option<&std::path::Path>,
    force_rename_failure: bool,
) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create config dir {}: {}", parent.display(), e))?;
    }

    let file_name = path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("config");
    let tmp_path = path.with_file_name(format!(
        ".{}.tokentier.tmp.{}",
        file_name,
        unix_timestamp_string()
    ));
    {
        let mut options = std::fs::OpenOptions::new();
        options.write(true).create_new(true);
        #[cfg(unix)]
        std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
        let mut file = options
            .open(&tmp_path)
            .map_err(|e| format!("Failed to create temp config {}: {}", tmp_path.display(), e))?;
        use std::io::Write;
        file.write_all(bytes)
            .map_err(|e| format!("Failed to write temp config {}: {}", tmp_path.display(), e))?;
        file.sync_all()
            .map_err(|e| format!("Failed to sync temp config {}: {}", tmp_path.display(), e))?;
    }

    let rename_result = if force_rename_failure {
        Err(std::io::Error::other("forced atomic replace failure"))
    } else {
        std::fs::rename(&tmp_path, path)
    };

    if let Err(write_error) = rename_result {
        let _ = std::fs::remove_file(&tmp_path);
        if let Some(backup) = backup_path {
            let _ = std::fs::copy(backup, path);
        }
        return Err(format!(
            "Failed to atomically replace {}: {}",
            path.display(),
            write_error
        ));
    }

    Ok(())
}

fn home_dir_path() -> Result<std::path::PathBuf, String> {
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(std::path::PathBuf::from)
        .ok_or_else(|| "Cannot determine HOME directory".to_string())
}

#[cfg(not(windows))]
fn hide_main_window(app: &tauri::AppHandle) {
    // Dock activation can unhide an application, but not an ordered-out window.
    #[cfg(target_os = "macos")]
    let _ = app.hide();
    #[cfg(not(target_os = "macos"))]
    if let Some(window) = app.get_window("main") {
        let _ = window.hide();
    }
}

fn restore_main_window(app: &tauri::AppHandle) {
    #[cfg(target_os = "macos")]
    let _ = app.show();
    if let Some(window) = app.get_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

fn navigate_main_window(app: &tauri::AppHandle, page: Option<&str>) {
    restore_main_window(app);

    if let Some(window) = app.get_window("main") {
        if let Some(page) = page {
            let normalized = page.trim_matches('/');
            if normalized.is_empty() {
                return;
            }

            let _ = window.emit("show-page", normalized);
            let legacy_event = match normalized {
                "stats" | "status" => Some("show-status"),
                "agents" => Some("show-agents"),
                "settings" => Some("show-settings"),
                "about" => Some("show-about"),
                _ => None,
            };
            if let Some(event) = legacy_event {
                let _ = window.emit(event, ());
            }
        }
    }
}

#[tauri::command]
fn open_main_window(app: tauri::AppHandle, page: Option<String>) -> Result<(), String> {
    #[cfg(windows)]
    windows_tray::hide(&app);
    navigate_main_window(&app, page.as_deref());
    Ok(())
}

#[cfg(target_os = "macos")]
fn start_desktop_ipc_server(app: tauri::AppHandle) {
    use std::io::Read;
    use std::os::unix::net::UnixListener;
    use std::thread;

    const SOCKET_PATH: &str = "/tmp/tokentier-desktop.sock";
    let _ = std::fs::remove_file(SOCKET_PATH);

    thread::spawn(move || {
        let listener = match UnixListener::bind(SOCKET_PATH) {
            Ok(listener) => listener,
            Err(e) => {
                eprintln!("[RUST] Failed to bind desktop IPC socket: {}", e);
                return;
            }
        };

        println!("[RUST] Desktop IPC listening on {}", SOCKET_PATH);

        for stream in listener.incoming() {
            let mut stream = match stream {
                Ok(stream) => stream,
                Err(e) => {
                    eprintln!("[RUST] Desktop IPC accept failed: {}", e);
                    continue;
                }
            };

            let mut payload = String::new();
            if let Err(e) = stream.read_to_string(&mut payload) {
                eprintln!("[RUST] Desktop IPC read failed: {}", e);
                continue;
            }

            for line in payload.lines() {
                let Ok(json) = serde_json::from_str::<serde_json::Value>(line.trim()) else {
                    continue;
                };
                let cmd = json.get("cmd").and_then(|v| v.as_str()).unwrap_or_default();
                if cmd == "open_main" || cmd == "open_main_window" {
                    let page = json.get("page").and_then(|v| v.as_str());
                    navigate_main_window(&app, page);
                } else if cmd == "refresh_quota" {
                    if let Some(wake) = app.try_state::<Arc<tokio::sync::Notify>>() {
                        wake.notify_one();
                    }
                }
            }
        }
    });
}

#[cfg(not(target_os = "macos"))]
fn start_desktop_ipc_server(_app: tauri::AppHandle) {}

#[cfg(not(any(target_os = "macos", windows)))]
fn create_floating_window(app: &tauri::AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    println!("🚀 [RUST] 创建 Linux 浮动 Island 窗口...");

    let window = tauri::WindowBuilder::new(
        app,
        "floating-island",
        tauri::WindowUrl::App("floating-island.html".into()),
    )
    .title("TokenNet Island")
    // Panel is always expanded size; HTML JS controls visual size
    .inner_size(480.0, 360.0)
    // Center horizontally, pin to screen top
    .position(0.0, 0.0) // repositioned below via set_position
    .decorations(false)
    .transparent(true)
    .always_on_top(true)
    .skip_taskbar(true)
    .resizable(true) // must be true so JS drag-move works
    .minimizable(false)
    .maximizable(false)
    .closable(false)
    .visible(true)
    .build()?;

    // Center horizontally at screen top
    if let Ok(monitor) = window.current_monitor() {
        if let Some(monitor) = monitor {
            let size = monitor.size();
            let scale = monitor.scale_factor();
            let sw = size.width as f64 / scale;
            let x = (sw - 480.0) / 2.0;
            let _ = window.set_position(tauri::PhysicalPosition::new((x * scale) as i32, 0_i32));
        }
    }

    println!("✅ [RUST] Linux Island 浮动窗口创建成功");
    Ok(())
}

// ── Island expand / collapse commands (Windows/Linux via Tauri events) ──

#[tauri::command]
fn island_expand(#[allow(unused_variables)] app: tauri::AppHandle) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    return send_island_ipc("expand");
    #[cfg(not(target_os = "macos"))]
    {
        if let Some(w) = app.get_window("floating-island") {
            w.emit("island-expand", ()).map_err(|e| e.to_string())
        } else {
            Err("island window not found".into())
        }
    }
}

#[tauri::command]
fn island_collapse(#[allow(unused_variables)] app: tauri::AppHandle) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    return send_island_ipc("collapse");
    #[cfg(not(target_os = "macos"))]
    {
        if let Some(w) = app.get_window("floating-island") {
            w.emit("island-collapse", ()).map_err(|e| e.to_string())
        } else {
            Err("island window not found".into())
        }
    }
}

#[tauri::command]
fn close_main_window(app: tauri::AppHandle) {
    #[cfg(windows)]
    windows_tray::close_main(&app);
    #[cfg(target_os = "macos")]
    app.exit(0);
    #[cfg(not(any(windows, target_os = "macos")))]
    let _ = app;
}

#[tauri::command]
#[cfg_attr(not(windows), allow(unused_variables))]
fn set_island_visible(
    app: tauri::AppHandle,
    visible: bool,
    start_in_tray: Option<bool>,
    close_to_tray: Option<bool>,
    tray_visible: Option<bool>,
) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        island_notification::set_enabled(visible);
        send_island_ipc(if visible { "show" } else { "hide" })
    }
    #[cfg(windows)]
    {
        windows_tray::configure(&app, tray_behavior::TrayPolicy {
            visible: tray_visible.unwrap_or(true),
            quick_view: visible,
            start_in_tray: start_in_tray.unwrap_or(false),
            close_to_tray: close_to_tray.unwrap_or(true),
        })
    }
    #[cfg(not(any(target_os = "macos", windows)))]
    {
        if let Some(w) = app.get_window("floating-island") {
            if visible {
                w.show().map_err(|e| e.to_string())
            } else {
                w.hide().map_err(|e| e.to_string())
            }
        } else {
            Ok(())
        }
    }
}

// --- Tauri Commands ---

#[tauri::command]
fn get_channels(state: tauri::State<AppState>) -> Vec<Channel> {
    state.channels.lock().unwrap().clone()
}

#[tauri::command]
async fn get_agent_installation_statuses() -> Vec<AgentInstallationStatus> {
    agent_installations::statuses()
}

#[tauri::command]
fn save_channels(state: tauri::State<AppState>, channels: Vec<Channel>) -> Result<bool, String> {
    let mut current = state.channels.lock().map_err(|_| "busy")?;
    let config = config_snapshot(
        &state,
        &channels,
        &state.agents.lock().map_err(|_| "busy")?,
        &state.agent_strategies.lock().map_err(|_| "busy")?,
    );
    let bytes = serde_json::to_vec_pretty(&config).map_err(|_| "invalid_config")?;
    atomic_write_with_rollback(&get_config_path(), &bytes, None)?;
    *current = channels;
    Ok(true)
}

// --- Custom Provider Management ---

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct CustomProviderModel {
    pub name: String,
    pub category: String,
    pub context: String,
    pub price: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct CustomProvider {
    pub id: String,
    pub name: String,
    pub desc: String,
    #[serde(rename = "type")]
    pub provider_type: String,
    #[serde(rename = "baseUrl", alias = "base_url")]
    pub base_url: String,
    pub models: Vec<CustomProviderModel>,
}

// Store custom providers in a separate JSON file
fn get_custom_providers_path() -> std::path::PathBuf {
    let mut path = std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(std::path::PathBuf::from)
        .unwrap_or_else(|| std::path::PathBuf::from("."));
    path.push(".config");
    path.push("TokenNet");
    std::fs::create_dir_all(&path).ok();
    path.push("custom_providers.json");
    path
}

#[tauri::command]
fn get_custom_providers() -> Result<Vec<CustomProvider>, String> {
    let path = get_custom_providers_path();
    if !path.exists() {
        return Ok(vec![]);
    }
    let data = std::fs::read_to_string(&path)
        .map_err(|e| format!("Failed to read custom providers: {}", e))?;
    let providers: Vec<CustomProvider> = serde_json::from_str(&data)
        .map_err(|e| format!("Failed to parse custom providers: {}", e))?;
    Ok(providers)
}

#[tauri::command]
fn save_custom_providers(providers: Vec<CustomProvider>) -> Result<(), String> {
    let path = get_custom_providers_path();
    let data = serde_json::to_string_pretty(&providers)
        .map_err(|e| format!("Failed to serialize custom providers: {}", e))?;
    std::fs::write(&path, data).map_err(|e| format!("Failed to write custom providers: {}", e))?;
    Ok(())
}

#[cfg(not(windows))]
fn desktop_builder() -> tauri::Builder<tauri::Wry> {
    let system_tray = SystemTray::new().with_menu(tray_language::menu());

    tauri::Builder::default()
        .system_tray(system_tray)
        .on_system_tray_event(|app, event| match event {
            SystemTrayEvent::LeftClick {
                position: _,
                size: _,
                ..
            } => {
                if let Some(window) = app.get_window("main") {
                    if window.is_visible().unwrap_or(false) && !window.is_minimized().unwrap_or(false) {
                        hide_main_window(app);
                    } else {
                        restore_main_window(app);
                    }
                }
            }
            SystemTrayEvent::MenuItemClick { id, .. } => {
                match id.as_str() {
                    "show" => restore_main_window(app),
                    "hide" => hide_main_window(app),
                    "status" => {
                        navigate_main_window(app, Some("stats"));
                    }
                    "agents" => {
                        navigate_main_window(app, Some("agents"));
                    }
                    "settings" => {
                        navigate_main_window(app, Some("settings"));
                    }
                    "about" => {
                        navigate_main_window(app, Some("about"));
                    }
                    "restart" => {
                        // 重启应用
                        println!("🔄 Restarting TokenNet...");
                        report_cli::shutdown();
                        app.restart();
                    }
                    "quit" => {
                        report_cli::shutdown();
                        app.exit(0);
                    }
                    _ => {}
                }
            }
            _ => {}
        })
}

// --- Main Application ---

fn main() {
    // Claude Code launches a short-lived helper on each status-line update.
    // Skip the desktop runtime, preferences migration and window initialization.
    if std::env::args_os().nth(1).is_some_and(|arg| arg == "--claude-quota-statusline") {
        island_quota::claude::statusline();
        return;
    }
    run_desktop();
}

#[tokio::main]
async fn run_desktop() {
    #[cfg(target_os = "macos")]
    app_update::macos::wait_for_previous_app();
    let initial_data = load_config();
    let channels_state = Arc::new(Mutex::new(initial_data.channels));
    let open_models_state = Arc::new(Mutex::new(initial_data.open_models));
    let tokens_state = Arc::new(Mutex::new(initial_data.tokens));
    let agents_state = Arc::new(Mutex::new(initial_data.agents));
    let agent_strategies_state = Arc::new(Mutex::new(initial_data.agent_strategies));
    let agent_config_backups_state = Arc::new(Mutex::new(initial_data.agent_config_backups));

    let initial_state = AppState {
        channels: channels_state.clone(),
        open_models: open_models_state.clone(),
        tokens: tokens_state.clone(),
        agents: agents_state.clone(),
        agent_strategies: agent_strategies_state.clone(),
        agent_config_backups: agent_config_backups_state.clone(),
    };

    let context = tauri::generate_context!();
    // The macOS island runs in Swift. A second hidden webview would keep the
    // process alive after the main window is destroyed.
    #[cfg(target_os = "macos")]
    let context = {
        let mut context = context;
        context.config_mut().tauri.windows.retain(|w| w.label != "dynamic-island");
        context
    };
    #[cfg(not(windows))]
    let builder = desktop_builder();
    #[cfg(windows)]
    let builder = tauri::Builder::default()
        .manage(windows_tray::Tray::new(context.system_tray_icon().cloned()))
        .on_system_tray_event(windows_tray::on_event);

    let app = builder
        .manage(initial_state)
        .manage(island_plans::ApiQuotas::load(get_config_path().with_file_name("api-quotas.json")))
        .manage(local_usage::UsageStore::default())
        .setup(move |app| {
            set_macos_dock_icon();
            let app_handle = app.handle();
            storage::recover_interrupted(&app_handle).map_err(std::io::Error::other)?;
            start_desktop_ipc_server(app_handle.clone());

            if let Some(page_arg) = std::env::args()
                .collect::<Vec<_>>()
                .windows(2)
                .find_map(|pair| (pair[0] == "--tokentier-open-page").then(|| pair[1].clone()))
            {
                let app_for_nav = app_handle.clone();
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(tokio::time::Duration::from_millis(700)).await;
                    navigate_main_window(&app_for_nav, Some(&page_arg));
                });
            }

            #[cfg(not(windows))]
            restore_main_window(&app_handle);
            #[cfg(windows)]
            windows_tray::setup(&app_handle);

            if let Ok(config) = billing_config::load_billing_config(app_handle.clone()) {
                app.state::<island_plans::ApiQuotas>().update_relays(&config);
            }
            // One quota poller shared by the desktop dashboard and the island.
            let (quota_tx, mut quota_rx) = tokio::sync::watch::channel(island_quota::initial());
            app.manage(quota_rx.clone());
            let quota_wake = Arc::new(tokio::sync::Notify::new());
            app.manage(quota_wake.clone());
            let quota_app = app_handle.clone();
            tauri::async_runtime::spawn(async move {
                let mut changes = sources::subscribe();
                let mut revision = *changes.borrow();
                let mut next_refresh = tokio::time::Instant::now();
                'poll: loop {
                    let latest = *changes.borrow_and_update();
                    if latest != revision {
                        revision = latest;
                        quota_tx.send_replace(island_quota::initial());
                    }
                    if !sources::quota_allowed() {
                        if changes.changed().await.is_err() { break; }
                        continue;
                    }
                    // Coalesce repeated opens, including retries during the cooldown.
                    let reading = async {
                        tokio::time::sleep_until(next_refresh).await;
                        next_refresh = tokio::time::Instant::now() + Duration::from_secs(5);
                        island_quota::refresh(Some(&quota_tx)).await
                    };
                    tokio::pin!(reading);
                    let quota = loop {
                        tokio::select! {
                            biased;
                            _ = changes.changed() => continue 'poll,
                            result = &mut reading => break result,
                            _ = quota_wake.notified() => continue,
                        }
                    };
                    if !sources::quota_allowed() { continue; }
                    // Keep the local history continuous while the user is on another page.
                    if let Some(main) = quota_app.get_window("main") {
                        let _ = main.emit(
                            "quota-checked",
                            json!({ "codexMode": quota.mode, "quota": quota }),
                        );
                    }
                    if quota_tx.send(quota).is_err() {
                        break;
                    }
                    tokio::select! {
                        _ = changes.changed() => {},
                        _ = tokio::time::sleep(Duration::from_secs(180)) => {},
                        _ = quota_wake.notified() => {},
                    }
                }
            });

            let mut usage_rx = local_usage::island_updates(app_handle.clone(), quota_rx.clone());
            tauri::async_runtime::spawn(async move {
                #[cfg(not(windows))]
                tokio::time::sleep(Duration::from_secs(1)).await;
                #[cfg(target_os = "macos")]
                launch_island_process();
                #[cfg(not(any(target_os = "macos", windows)))]
                if let Err(e) = create_floating_window(&app_handle) {
                    eprintln!("[RUST] Failed to create island window: {}", e);
                }

                #[cfg(not(windows))]
                tokio::time::sleep(Duration::from_millis(800)).await;
                #[cfg(windows)]
                let tray = app_handle.state::<windows_tray::Tray>();
                // Deliver the history on startup, after each refresh or if delivery failed.
                // The faster system counters need only a small update in between.
                let mut retry = true;
                let api_quotas = app_handle.state::<island_plans::ApiQuotas>();
                let state = app_handle.state::<AppState>();
                let mut system = None;
                // Keep deadlines live when the OS throttles hidden WebView timers.
                let mut tick = Instant::now();
                let mut backup_tick = Instant::now();
                loop {
                    if backup_tick.elapsed() >= Duration::from_secs(1800) {
                        backup_tick = Instant::now();
                        if let Some(main) = app_handle.get_window("main") {
                            let _ = main.emit("backup-tick", ());
                        }
                    }
                    if tick.elapsed() >= Duration::from_secs(30) {
                        tick = Instant::now();
                        if sources::quota_allowed() {
                            if let Some(main) = app_handle.get_window("main") {
                                let _ = main.emit("notification-tick", ());
                            }
                        }
                    }
                    let calls = local_calls::current();
                    #[cfg(windows)]
                    {
                        // No hidden WebView updates. Opening or reloading requests a full frame.
                        if !app_handle.get_window(windows_tray::PANEL).is_some_and(|w| w.is_visible().unwrap_or(false)) {
                            tokio::select! {
                                _ = tray.refresh.notified() => {},
                                _ = tokio::time::sleep(Duration::from_secs(10)) => {},
                            }
                            retry = true;
                            continue;
                        }
                    }
                    // Refresh recent badges on the small status frames as well.
                    let result = {
                        let current = usage_rx.borrow_and_update();
                        build_island_snapshot_from(
                            &state,
                            &mut system,
                            quota_rx.borrow_and_update().clone(),
                            &api_quotas,
                            &current,
                            retry || current.has_changed(),
                            calls,
                        )
                    }
                    .and_then(|snapshot| publish_island_snapshot(&app_handle, snapshot));
                    retry = result.is_err();
                    if let Err(e) = result {
                        eprintln!("[RUST] Failed to push island data: {}", e);
                    }
                    tokio::select! {
                        _ = local_calls::CHANGED.notified() => {},
                        _ = api_quotas.changed.notified() => {},
                        result = usage_rx.changed() => if result.is_err() { break } else { retry = true },
                        result = quota_rx.changed() => if result.is_err() { break },
                        _ = async {
                            #[cfg(windows)]
                            tray.refresh.notified().await;
                            #[cfg(not(windows))]
                            std::future::pending::<()>().await;
                        } => retry = true,
                        _ = tokio::time::sleep(Duration::from_secs(5)) => {},
                    }
                }
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            app_update::check_app_update,
            app_update::install_app_update,
            billing_config::load_billing_config,
            official_purchases::fetch_aliyun_purchases,
            official_purchases::query_aliyun_balance,
            price_sheet::fetch_price_sheet,
            provider_models::fetch_provider_models,
            billing_config::save_billing_config,
            channel_balance::get_deepseek_balance,
            channel_balance::query_official_balance,
            relay_quota::query_relay_quota,
            system_notification::notification_permission,
            system_notification::send_system_notification,
            get_channels,
            get_agent_installation_statuses,
            report_cli::report_clis,
            report_cli::run_report_cli,
            report_cli::cancel_report_cli,
            report_agent::report_apps,
            report_agent::open_report_agent,
            usage_poster::save_usage_poster,
            usage_poster::share_usage_poster,
            save_channels,
            get_system_stats,
            get_custom_providers,
            save_custom_providers,
            storage::backup_status,
            storage::backup_data,
            storage::restore_data,
            storage::clear_temporary_cache,
            storage::open_backup_folder,
            quota_history::load_quota_history,
            quota_history::append_quota_history,
            local_usage::get_local_usage,
            local_usage::sources::get_usage_sources,
            local_usage::sources::set_usage_sources,
            island_plans::get_api_quota,
            island_plans::set_api_quota,
            island_quota::get_local_channels,
            island_quota::refresh_local_quota,
            island_quota::claude::claude_quota_command,
            reset_feeds::fetch_reset_feeds,
            local_usage::get_session_messages,
            open_main_window,
            resize_island,
            island_expand,
            island_collapse,
            set_island_visible,
            island_notification::publish_island_notification,
            close_main_window,
            set_island_lang,
        ])
        .build(context)
        .expect("error while building TokenNet");

    app.run(move |app_handle, event| {
        if matches!(event, tauri::RunEvent::Exit) {
            report_cli::shutdown();
        }
        if let tauri::RunEvent::WindowEvent { label, event, .. } = event {
            #[cfg(windows)]
            match (label.as_str(), event) {
                ("main", tauri::WindowEvent::CloseRequested { api, .. }) => {
                    api.prevent_close();
                    windows_tray::close_main(app_handle);
                }
                (windows_tray::PANEL, tauri::WindowEvent::CloseRequested { api, .. }) => {
                    api.prevent_close();
                    windows_tray::hide(app_handle);
                }
                (windows_tray::PANEL, tauri::WindowEvent::Focused(false)) => windows_tray::blur(app_handle),
                _ => {}
            }
            #[cfg(not(windows))]
            if label == "main" && matches!(event, tauri::WindowEvent::CloseRequested { .. }) {
                report_cli::shutdown();
                app_handle.exit(0);
            }
        }
    });
}

#[cfg(test)]
mod agent_config_tests {
    use super::*;

    #[test]
    fn preserves_legacy_local_models_without_creating_new_ones() {
        let mut config = serde_json::to_value(default_config()).unwrap();
        let legacy = json!([{
            "id": 17, "name": "Legacy", "runtime": "Ollama", "endpoint": "",
            "apiKey": "", "modelName": "test", "contextWindow": 8192,
            "qpsLimit": 2, "quotaLimit": 100, "quotaUsed": 20, "avgLatencyMs": 240,
            "status": "ACTIVE", "isEnabled": true, "isShared": false
        }]);
        config["open_models"] = legacy.clone();
        let restored: ConfigData = serde_json::from_value(config).unwrap();
        assert_eq!(serde_json::to_value(restored.open_models).unwrap(), legacy);
        assert!(default_config().open_models.is_empty());
    }

    fn temp_config_path(name: &str) -> std::path::PathBuf {
        let mut path = std::env::temp_dir();
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        let unique = format!(
            "tokentier-agent-config-test-{}-{}-{}-{}",
            std::process::id(),
            unix_timestamp_string(),
            nanos,
            name
        );
        path.push(unique);
        path
    }

    #[test]
    fn island_activity_merges_families_and_expires_between_usage_frames() {
        let now = 1_800_000_000;
        let local = std::collections::BTreeMap::from([
            ("claude", now - 30),
            ("codex", now - 180),
            ("minimax", now - 300),
            ("workbuddy", now + 1_000),
        ]);
        assert_eq!(island_active_ids(local.clone(), now), ["claude", "codex", "minimax"]);
        assert_eq!(island_active_ids(local.clone(), now + 121), ["claude"]);
        assert!(island_active_ids(local, now + 301).is_empty());
        assert_eq!(island_agent_id("codex_desktop"), Some("codex"));
        assert_eq!(island_agent_id("claudecode_desktop"), Some("claude"));
        assert!(island_agent_id("private-key").is_none());
    }

    #[test]
    fn atomic_write_restores_backup_when_replace_fails() {
        let path = temp_config_path("rollback.json");
        let backup_path = temp_config_path("rollback-backup.json");
        std::fs::write(&path, "original").unwrap();
        std::fs::write(&backup_path, "backup").unwrap();

        let result =
            atomic_write_with_rollback_inner(&path, b"next", Some(&backup_path), true);
        let content = std::fs::read_to_string(&path).unwrap();

        let _ = std::fs::remove_file(&path);
        let _ = std::fs::remove_file(&backup_path);

        assert!(result.is_err());
        assert_eq!(content, "backup");
    }

}
