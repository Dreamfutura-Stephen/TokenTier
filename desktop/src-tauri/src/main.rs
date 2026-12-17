#![allow(unexpected_cfgs)]
#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]

#[cfg(any(windows, test))]
mod tray_behavior;
#[cfg(windows)]
mod windows_tray;

mod agent_channels;
mod agent_installations;
mod billing_config;
mod channel_balance;
mod gateway_listener;
mod gateway_response;
mod island_calls;
mod island_plans;
mod island_quota;
mod local_calls;
mod local_channels;
mod local_usage;
mod media_usage;
mod price_sheet;
mod provider_models;
mod report_agent;
mod usage_parser;

use serde::{Deserialize, Serialize};
use serde_json::json;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::Manager;
#[cfg(not(windows))]
use tauri::{CustomMenuItem, SystemTray, SystemTrayEvent, SystemTrayMenu, SystemTrayMenuItem, WindowUrl};
use toml_edit::{value as toml_value, DocumentMut, Item, Table};
use warp::http::{Response, StatusCode};
use warp::Filter;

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

#[derive(Debug)]
struct ScreenSize {
    width: f64,
    height: f64,
}

#[cfg(target_os = "macos")]
fn get_screen_size() -> Result<ScreenSize, Box<dyn std::error::Error>> {
    use std::process::Command;

    let output = Command::new("system_profiler")
        .arg("SPDisplaysDataType")
        .arg("-json")
        .output()?;

    let output_str = String::from_utf8(output.stdout)?;

    // 简单解析JSON获取屏幕分辨率
    if let Some(start) = output_str.find("\"spdisplays_resolution\"") {
        let resolution_start = output_str[start..].find(":").unwrap() + start + 1;
        let resolution_end = output_str[resolution_start..]
            .find(",")
            .unwrap_or(output_str[resolution_start..].len());
        let resolution_str = &output_str[resolution_start..resolution_start + resolution_end];

        // 解析 "1920 x 1080" 格式
        if let Some(x_pos) = resolution_str.find(" x ") {
            let width_str = resolution_str[..x_pos].trim().trim_matches('"');
            let height_str = resolution_str[x_pos + 3..].trim().trim_matches('"');

            if let (Ok(width), Ok(height)) = (width_str.parse::<f64>(), height_str.parse::<f64>()) {
                return Ok(ScreenSize { width, height });
            }
        }
    }

    // 如果解析失败，返回默认值
    Ok(ScreenSize {
        width: 1920.0,
        height: 1080.0,
    })
}

#[cfg(not(target_os = "macos"))]
fn get_screen_size() -> Result<ScreenSize, Box<dyn std::error::Error>> {
    // 非macOS平台返回默认值
    Ok(ScreenSize {
        width: 1920.0,
        height: 1080.0,
    })
}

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
    network_ok: bool,
    cpu_pct: u32,
    mem_pct: u32,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct IslandAgentSnapshot {
    id: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    channel_id: Option<usize>,
    agent_type: String,
    name: String,
    short_name: String,
    status: String,
    description: String,
    session_time: String,
    session_tokens_used: u64,
    gateway_ok: bool,
    network_ok: bool,
    plan: String,
    quota_unit: String,
    daily_limit: u64,
    daily_used: u64,
    daily_reset_at: String,
    weekly_limit: u64,
    weekly_used: u64,
    weekly_reset_at: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct IslandSnapshot {
    cmd: &'static str,
    system: IslandSystemSnapshot,
    active_agent_ids: Vec<&'static str>,
    recent_local_ids: Vec<&'static str>,
    local_calls: Vec<&'static str>,
    gateway_calls: Vec<island_calls::GatewayCall>,
    agents: Vec<IslandAgentSnapshot>,
    quota: island_quota::Quota,
    agent_plans: Vec<island_plans::Plan>,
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
    agents: &[Agent],
    mut active_at: std::collections::BTreeMap<&'static str, u64>,
    now: u64,
) -> Vec<&'static str> {
    // A persisted "Running" flag can survive a restart. Only count actual recent calls.
    for agent in agents
        .iter()
        .filter(|a| a.is_enabled && (1..=now).contains(&a.last_success_at))
    {
        if let Some(id) = island_agent_id(&agent.agent_type) {
            let last = active_at.entry(id).or_default();
            *last = (*last).max(agent.last_success_at);
        }
    }
    let mut recent: Vec<_> = active_at
        .into_iter()
        .filter(|&(_, at)| at > 0 && at <= now && now - at <= ISLAND_ACTIVITY_SECS)
        .collect();
    recent.sort_by_key(|&(_, at)| std::cmp::Reverse(at));
    recent.into_iter().map(|(id, _)| id).collect()
}

fn format_island_duration(secs: u64) -> String {
    if secs >= 86_400 {
        format!("{}d", secs / 86_400)
    } else if secs >= 3_600 {
        format!("{}h", secs / 3_600)
    } else if secs >= 60 {
        format!("{}m", secs / 60)
    } else {
        format!("{}s", secs)
    }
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

fn island_display_name(agent: &Agent) -> String {
    let name = agent.name.trim();
    if name.is_empty() {
        format!("{} Agent", island_short_name(agent))
    } else if name.to_lowercase().contains("agent") {
        name.to_string()
    } else {
        format!("{} Agent", name)
    }
}

fn quota_unit_for(agent: &Agent) -> String {
    if !agent.plan.eq_ignore_ascii_case("CodingPlan") {
        return "tokens".to_string();
    }
    let provider = agent.provider.to_lowercase();
    if provider.contains("anthropic") || agent.agent_type == "windsurf" {
        "credits".to_string()
    } else {
        "tokens".to_string()
    }
}

fn build_island_snapshot_from(
    state: &AppState,
    system: &mut Option<(Instant, SystemStats)>,
    quota: island_quota::Quota,
    api_quotas: &island_plans::ApiQuotas,
    usage: Option<local_usage::IslandUsage>,
    active_at: std::collections::BTreeMap<&'static str, u64>,
) -> Result<IslandSnapshot, String> {
    // Rapid start/finish events must not spawn new system probes for every request.
    let system_stats = match system {
        Some((at, stats)) if at.elapsed() < Duration::from_secs(5) => stats,
        _ => &mut system.insert((Instant::now(), get_system_stats_internal().map_err(|e| e.to_string())?)).1,
    };
    let now = unix_timestamp();
    let agent_list = state.agents.lock().map_err(|e| e.to_string())?.clone();
    let (active, agent_plans, balances, channel_ids) = {
        let list = state.channels.lock().map_err(|e| e.to_string())?;
        let active = list.iter().any(|channel| channel.status == "ACTIVE");
        let (plans, balances) = api_quotas.rows(&list, &agent_list, &quota, now);
        let ids: Vec<_> = agent_list.iter().map(|agent| billing_config::for_agent(agent, &list).channel_id).collect();
        (active, plans, balances, ids)
    };
    let network_ok = active || agent_list.iter().any(|agent| agent.gateway_ok);

    Ok(IslandSnapshot {
        cmd: "update_data",
        recent_local_ids: island_active_ids(&[], active_at.clone(), now),
        local_calls: local_calls::current(),
        gateway_calls: state.gateway_calls.snapshot(now),
        active_agent_ids: island_active_ids(&agent_list, active_at, now),
        quota,
        agent_plans,
        balances,
        usage,
        system: IslandSystemSnapshot {
            network_ok,
            cpu_pct: system_stats.cpu_usage.round().clamp(0.0, 100.0) as u32,
            mem_pct: system_stats.memory_usage.round().clamp(0.0, 100.0) as u32,
        },
        agents: agent_list
            .into_iter()
            .zip(channel_ids)
            .map(|(agent, channel_id)| {
                let status = if !agent.is_enabled {
                    "Offline".to_string()
                } else if agent.status.trim().is_empty() {
                    "Idle".to_string()
                } else {
                    agent.status.clone()
                };
                let provider = if agent.provider.trim().is_empty() {
                    "Gateway"
                } else {
                    agent.provider.trim()
                };
                let model = if agent.default_model.trim().is_empty() {
                    "未配置模型"
                } else {
                    agent.default_model.trim()
                };

                IslandAgentSnapshot {
                    id: agent.id,
                    channel_id,
                    name: island_display_name(&agent),
                    short_name: island_short_name(&agent),
                    status,
                    description: format!("Via {} · {}", provider, model),
                    session_time: format_island_duration(agent.session_time_secs),
                    session_tokens_used: agent.session_tokens_used,
                    gateway_ok: agent.is_enabled && agent.gateway_ok,
                    network_ok,
                    plan: agent.plan.clone(),
                    quota_unit: quota_unit_for(&agent),
                    daily_limit: agent.daily_quota_limit,
                    daily_used: agent.daily_quota_used,
                    daily_reset_at: agent.daily_reset_at.clone(),
                    weekly_limit: agent.weekly_quota_limit,
                    weekly_used: agent.weekly_quota_used,
                    weekly_reset_at: agent.weekly_reset_at.clone(),
                    agent_type: if island_agent_id(&agent.agent_type).is_some() {
                        agent.agent_type
                    } else {
                        String::new()
                    },
                }
            })
            .collect(),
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
fn set_island_lang(lang: String) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    return send_island_ipc_payload(&format!("{{\"cmd\":\"set_lang\",\"lang\":\"{}\"}}", lang));
    #[cfg(not(target_os = "macos"))]
    Ok(())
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

const CENTRAL_GATEWAY: &str = "http://127.0.0.1:8080";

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

    // ── Runtime stats (pushed by gateway on each request) ──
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

#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct AgentRequiredField {
    pub key: String,
    pub label: String,
    #[serde(default)]
    pub secret: bool,
}

#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct AgentToolAdapter {
    pub agent_type: String,
    pub display_name: String,
    pub config_path: String,
    pub protocols: Vec<String>,
    pub supports_model_config: bool,
    pub launch_command: String,
    pub write_mode: String,
    pub connection_mode: String,
    pub required_fields: Vec<AgentRequiredField>,
    pub default_tool_model: String,
    pub upstream_model_examples: Vec<String>,
}

#[derive(Clone, Copy, PartialEq, Eq)]
enum AgentConfigFormat {
    Json,
    CodexToml,
    MetadataOnly,
}

#[derive(Clone, Copy)]
struct AgentConfigWriteProfile {
    format: AgentConfigFormat,
    base_url_key: Option<&'static str>,
    api_key_key: Option<&'static str>,
    model_key: Option<&'static str>,
    codex_provider_id: Option<&'static str>,
    codex_env_key: Option<&'static str>,
}

#[derive(Clone, Debug)]
struct AgentConfigWriteTarget {
    base_url: String,
    api_key: String,
    model: String,
    connection_mode: String,
    codex_env_key: String,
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
    gateway_calls: Arc<island_calls::GatewayCalls>,
    pub channels: Arc<Mutex<Vec<Channel>>>,
    pub open_models: Arc<Mutex<Vec<OpenModel>>>,
    pub tokens: Arc<Mutex<Vec<Token>>>,
    pub agents: Arc<Mutex<Vec<Agent>>>,
    pub request_logs: Arc<Mutex<Vec<RequestLog>>>,
    pub agent_strategies: Arc<Mutex<Vec<AgentStrategy>>>,
    pub agent_config_backups: Arc<Mutex<Vec<AgentConfigBackup>>>,
    pub seeding_active: Arc<AtomicBool>,
    pub session_token: Arc<Mutex<String>>,
    pub outbound_proxy: Arc<Mutex<Option<String>>>,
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
        agents: vec![Agent {
            id: 1,
            name: "Cursor".to_string(),
            agent_type: "cursor".to_string(),
            route_path: "/v1/cursor".to_string(),
            model_map: [("gpt-4".to_string(), "gpt-4o".to_string())]
                .iter()
                .cloned()
                .collect(),
            provider: "Default".to_string(),
            is_enabled: true,
            base_url: "https://api.openai.com/v1".to_string(),
            api_key: "".to_string(),
            default_model: "gpt-4o".to_string(),
            model_preferences: vec![],
            ..Default::default()
        }],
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

fn save_config(state: &AppState) {
    // Serialize writes with channel linking so an older snapshot cannot overwrite a new link.
    let channels = state.channels.lock().unwrap();
    let config = config_snapshot(
        state,
        &channels,
        &state.agents.lock().unwrap(),
        &state.agent_strategies.lock().unwrap(),
    );
    if let Ok(json_str) = serde_json::to_string_pretty(&config) {
        let _ = std::fs::write(get_config_path(), json_str);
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

fn backup_changed_agent_strategies(
    state: &tauri::State<AppState>,
    next_strategies: &[AgentStrategy],
    reason: &str,
) {
    let current_strategies = state.agent_strategies.lock().unwrap().clone();
    let current_agents = state.agents.lock().unwrap().clone();
    let now = unix_timestamp_string();
    let mut changed_agent_types = std::collections::BTreeSet::new();

    for next in next_strategies {
        let current = current_strategies
            .iter()
            .find(|strategy| strategy.agent_type == next.agent_type);
        let current_json = current.and_then(|strategy| serde_json::to_value(strategy).ok());
        let next_json = serde_json::to_value(next).ok();
        if current_json != next_json {
            changed_agent_types.insert(next.agent_type.clone());
        }
    }

    for current in &current_strategies {
        if !next_strategies
            .iter()
            .any(|strategy| strategy.agent_type == current.agent_type)
        {
            changed_agent_types.insert(current.agent_type.clone());
        }
    }

    if changed_agent_types.is_empty() {
        return;
    }

    let mut backups = state.agent_config_backups.lock().unwrap();
    for agent_type in changed_agent_types {
        let strategy = current_strategies
            .iter()
            .find(|strategy| strategy.agent_type == agent_type)
            .cloned();
        let agents = current_agents
            .iter()
            .filter(|agent| {
                normalize_agent_route(&agent.route_path) == agent_type
                    || agent.agent_type == agent_type
            })
            .cloned()
            .collect::<Vec<_>>();

        backups.push(AgentConfigBackup {
            id: format!("{}-{}", agent_type, now),
            agent_type,
            created_at: now.clone(),
            reason: reason.to_string(),
            strategy,
            agents,
        });
    }

    const MAX_AGENT_CONFIG_BACKUPS: usize = 40;
    if backups.len() > MAX_AGENT_CONFIG_BACKUPS {
        let remove_count = backups.len() - MAX_AGENT_CONFIG_BACKUPS;
        backups.drain(0..remove_count);
    }
}

fn backup_external_agent_config(
    agent_type: &str,
    config_path: &std::path::Path,
) -> Result<Option<std::path::PathBuf>, String> {
    let backup_root = get_config_path()
        .parent()
        .map(std::path::Path::to_path_buf)
        .unwrap_or_else(|| std::path::PathBuf::from("."))
        .join("agent_config_backups");
    backup_external_agent_config_to_dir(agent_type, config_path, &backup_root)
}

fn backup_external_agent_config_to_dir(
    agent_type: &str,
    config_path: &std::path::Path,
    backup_root: &std::path::Path,
) -> Result<Option<std::path::PathBuf>, String> {
    if !config_path.exists() {
        return Ok(None);
    }

    let mut backup_dir = backup_root.to_path_buf();
    backup_dir.push(agent_type);
    std::fs::create_dir_all(&backup_dir)
        .map_err(|e| format!("Failed to create agent config backup dir: {}", e))?;

    let file_name = config_path
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("config");
    let backup_path = backup_dir.join(format!("{}-{}.bak", unix_timestamp_string(), file_name));
    std::fs::copy(config_path, &backup_path)
        .map_err(|e| format!("Failed to backup {}: {}", config_path.display(), e))?;
    Ok(Some(backup_path))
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
        Err(std::io::Error::new(
            std::io::ErrorKind::Other,
            "forced atomic replace failure",
        ))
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

fn write_json_config_safely(
    agent_type: &str,
    config_path: &std::path::Path,
    value: &serde_json::Value,
) -> Result<Option<std::path::PathBuf>, String> {
    let backup_path = backup_external_agent_config(agent_type, config_path)?;
    let serialized = serde_json::to_vec_pretty(value)
        .map_err(|e| format!("Failed to serialize {} config: {}", agent_type, e))?;
    atomic_write_with_rollback(config_path, &serialized, backup_path.as_deref())?;
    Ok(backup_path)
}

fn read_json_config_or_empty(config_path: &std::path::Path) -> Result<serde_json::Value, String> {
    if !config_path.exists() {
        return Ok(serde_json::json!({}));
    }
    let content = std::fs::read_to_string(config_path)
        .map_err(|e| format!("Failed to read {}: {}", config_path.display(), e))?;
    serde_json::from_str::<serde_json::Value>(&content).map_err(|e| {
        format!(
            "Refusing to overwrite invalid JSON config {}: {}",
            config_path.display(),
            e
        )
    })
}

fn read_toml_config_or_empty(config_path: &std::path::Path) -> Result<DocumentMut, String> {
    if !config_path.exists() {
        return Ok(DocumentMut::new());
    }
    let content = std::fs::read_to_string(config_path)
        .map_err(|e| format!("Failed to read {}: {}", config_path.display(), e))?;
    content.parse::<DocumentMut>().map_err(|e| {
        format!(
            "Refusing to overwrite invalid TOML config {}: {}",
            config_path.display(),
            e
        )
    })
}

fn write_toml_config_safely(
    agent_type: &str,
    config_path: &std::path::Path,
    document: &DocumentMut,
) -> Result<Option<std::path::PathBuf>, String> {
    let backup_path = backup_external_agent_config(agent_type, config_path)?;
    let serialized = document.to_string();
    atomic_write_with_rollback(config_path, serialized.as_bytes(), backup_path.as_deref())?;
    Ok(backup_path)
}

fn backup_status_text(backup_path: Option<std::path::PathBuf>) -> String {
    backup_path
        .map(|path| format!("已备份: {}", path.display()))
        .unwrap_or_else(|| "原配置不存在，已安全创建".to_string())
}

fn agent_config_write_profile(agent_type: &str) -> AgentConfigWriteProfile {
    match agent_type {
        "claudecode" | "claudecode_desktop" => AgentConfigWriteProfile {
            format: AgentConfigFormat::Json,
            base_url_key: Some("customBaseUrl"),
            api_key_key: Some("primaryApiKey"),
            model_key: Some("model"),
            codex_provider_id: None,
            codex_env_key: None,
        },
        "cursor" => AgentConfigWriteProfile {
            format: AgentConfigFormat::Json,
            base_url_key: Some("cursor.general.apiBaseUrl"),
            api_key_key: Some("cursor.general.apiKey"),
            model_key: Some("cursor.general.model"),
            codex_provider_id: None,
            codex_env_key: None,
        },
        "windsurf" => AgentConfigWriteProfile {
            format: AgentConfigFormat::Json,
            base_url_key: Some("windsurf.general.apiBaseUrl"),
            api_key_key: Some("windsurf.general.apiKey"),
            model_key: Some("windsurf.general.model"),
            codex_provider_id: None,
            codex_env_key: None,
        },
        "vscode" => AgentConfigWriteProfile {
            format: AgentConfigFormat::Json,
            base_url_key: Some("tokentier.proxy.baseUrl"),
            api_key_key: Some("tokentier.proxy.apiKey"),
            model_key: Some("tokentier.proxy.model"),
            codex_provider_id: None,
            codex_env_key: None,
        },
        "opencode" | "openclaw" | "hermes_agent" | "hermes_desktop" => AgentConfigWriteProfile {
            format: AgentConfigFormat::Json,
            base_url_key: Some("tokentier.openaiCompatible.baseUrl"),
            api_key_key: Some("tokentier.openaiCompatible.apiKey"),
            model_key: Some("tokentier.openaiCompatible.model"),
            codex_provider_id: None,
            codex_env_key: None,
        },
        "codex" | "codex_desktop" => AgentConfigWriteProfile {
            format: AgentConfigFormat::CodexToml,
            base_url_key: None,
            api_key_key: None,
            model_key: Some("model"),
            codex_provider_id: Some("tokentier"),
            codex_env_key: Some("TOKENTIER_API_KEY"),
        },
        _ => AgentConfigWriteProfile {
            format: AgentConfigFormat::MetadataOnly,
            base_url_key: None,
            api_key_key: None,
            model_key: None,
            codex_provider_id: None,
            codex_env_key: None,
        },
    }
}

fn default_tool_model_for_adapter(adapter: &AgentToolAdapter, fallback_model: &str) -> String {
    if adapter.default_tool_model.trim().is_empty() {
        fallback_model.to_string()
    } else {
        adapter.default_tool_model.clone()
    }
}

fn safe_tool_model_for_adapter(adapter: &AgentToolAdapter, upstream_model: &str) -> String {
    if adapter.supports_model_config && adapter.connection_mode != "proxy" {
        upstream_model.to_string()
    } else {
        default_tool_model_for_adapter(adapter, upstream_model)
    }
}

fn build_proxy_write_target(
    adapter: &AgentToolAdapter,
    route_path: &str,
) -> AgentConfigWriteTarget {
    let normalized_route = if route_path.starts_with('/') {
        route_path.to_string()
    } else {
        format!("/{}", route_path)
    };
    AgentConfigWriteTarget {
        base_url: format!("http://127.0.0.1:18080{}", normalized_route),
        api_key: "tk-dummy".to_string(),
        model: default_tool_model_for_adapter(adapter, "gpt-4o"),
        connection_mode: "proxy".to_string(),
        codex_env_key: "TOKENTIER_API_KEY".to_string(),
    }
}

fn adapter_supports_direct_write(adapter: &AgentToolAdapter) -> bool {
    adapter.connection_mode == "direct"
        || (adapter.connection_mode == "direct-or-proxy"
            && adapter
                .protocols
                .iter()
                .any(|protocol| protocol == "openai-compatible"))
}

fn build_direct_write_target(
    adapter: &AgentToolAdapter,
    base_url: &str,
    api_key: &str,
    model: Option<&str>,
) -> Result<AgentConfigWriteTarget, String> {
    if !adapter_supports_direct_write(adapter) {
        return Err(format!(
            "{} does not support direct config writes (connectionMode: {})",
            adapter.display_name, adapter.connection_mode
        ));
    }

    let base_url = base_url.trim();
    if base_url.is_empty() {
        return Err("Direct config writes require a provider base URL".to_string());
    }

    let api_key = api_key.trim();
    if api_key.is_empty() {
        return Err("Direct config writes require a provider API key".to_string());
    }

    let model = model
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_string)
        .unwrap_or_else(|| default_tool_model_for_adapter(adapter, "gpt-4o"));

    Ok(AgentConfigWriteTarget {
        base_url: base_url.trim_end_matches('/').to_string(),
        api_key: api_key.to_string(),
        model,
        connection_mode: "direct".to_string(),
        codex_env_key: "OPENAI_API_KEY".to_string(),
    })
}

fn resolve_agent_config_write_target(
    adapter: &AgentToolAdapter,
    route_path: &str,
    direct_base_url: Option<&str>,
    direct_api_key: Option<&str>,
    direct_model: Option<&str>,
) -> Result<AgentConfigWriteTarget, String> {
    let has_direct_request = direct_base_url
        .map(|value| !value.trim().is_empty())
        .unwrap_or(false)
        || direct_api_key
            .map(|value| !value.trim().is_empty())
            .unwrap_or(false);

    if has_direct_request {
        return build_direct_write_target(
            adapter,
            direct_base_url.unwrap_or_default(),
            direct_api_key.unwrap_or_default(),
            direct_model,
        );
    }

    Ok(build_proxy_write_target(adapter, route_path))
}

fn apply_json_agent_config(
    mut config: serde_json::Value,
    profile: AgentConfigWriteProfile,
    adapter: &AgentToolAdapter,
    target: &AgentConfigWriteTarget,
) -> serde_json::Value {
    if let Some(key) = profile.base_url_key {
        config[key] = json!(target.base_url.clone());
    }
    if let Some(key) = profile.api_key_key {
        config[key] = json!(target.api_key.clone());
    }
    if adapter.supports_model_config {
        if let Some(key) = profile.model_key {
            config[key] = json!(target.model.clone());
        }
    }
    config
}

fn apply_codex_toml_config(
    mut document: DocumentMut,
    profile: AgentConfigWriteProfile,
    adapter: &AgentToolAdapter,
    target: &AgentConfigWriteTarget,
) -> Result<DocumentMut, String> {
    let provider_id = profile
        .codex_provider_id
        .ok_or_else(|| "Codex write profile is missing provider id".to_string())?;

    document["model_provider"] = toml_value(provider_id);
    if adapter.supports_model_config {
        document["model"] = toml_value(target.model.clone());
    }

    if !document["model_providers"].is_table() {
        document["model_providers"] = Item::Table(Table::new());
    }

    let providers = document["model_providers"]
        .as_table_mut()
        .ok_or_else(|| "Unable to prepare Codex model_providers table".to_string())?;
    if !providers.contains_key(provider_id) || !providers[provider_id].is_table() {
        providers[provider_id] = Item::Table(Table::new());
    }

    let provider = providers[provider_id]
        .as_table_mut()
        .ok_or_else(|| "Unable to prepare Codex TokenTier provider table".to_string())?;
    provider["name"] = toml_value("TokenTier");
    provider["base_url"] = toml_value(target.base_url.clone());
    provider["env_key"] = toml_value(target.codex_env_key.clone());
    provider["wire_api"] = toml_value("responses");

    Ok(document)
}

fn write_agent_config_for_adapter(
    adapter: &AgentToolAdapter,
    route_path: &str,
    direct_base_url: Option<&str>,
    direct_api_key: Option<&str>,
    direct_model: Option<&str>,
) -> Result<String, String> {
    let profile = agent_config_write_profile(&adapter.agent_type);
    let _ = profile.codex_env_key;
    if profile.format == AgentConfigFormat::MetadataOnly {
        return Err(format!(
            "{} has no supported config writer yet (writeMode: {})",
            adapter.display_name, adapter.write_mode
        ));
    }

    let config_path = resolve_agent_config_path(&adapter.agent_type)?;
    let target = resolve_agent_config_write_target(
        adapter,
        route_path,
        direct_base_url,
        direct_api_key,
        direct_model,
    )?;
    let backup_text = match profile.format {
        AgentConfigFormat::Json => {
            let config = read_json_config_or_empty(&config_path)?;
            let config = apply_json_agent_config(config, profile, adapter, &target);
            backup_status_text(write_json_config_safely(
                &adapter.agent_type,
                &config_path,
                &config,
            )?)
        }
        AgentConfigFormat::CodexToml => {
            let document = read_toml_config_or_empty(&config_path)?;
            let document = apply_codex_toml_config(document, profile, adapter, &target)?;
            backup_status_text(write_toml_config_safely(
                &adapter.agent_type,
                &config_path,
                &document,
            )?)
        }
        AgentConfigFormat::MetadataOnly => unreachable!(),
    };

    Ok(format!(
        "成功写入 {} 配置 | mode={} | format={} | path={} | baseUrl={} | model={} | {}",
        adapter.display_name,
        target.connection_mode,
        adapter.write_mode,
        config_path.display(),
        target.base_url,
        target.model,
        backup_text
    ))
}

fn home_dir_path() -> Result<std::path::PathBuf, String> {
    std::env::var_os("HOME")
        .or_else(|| std::env::var_os("USERPROFILE"))
        .map(std::path::PathBuf::from)
        .ok_or_else(|| "Cannot determine HOME directory".to_string())
}

fn resolve_agent_config_path(agent_type: &str) -> Result<std::path::PathBuf, String> {
    let home = home_dir_path()?;
    let path = match agent_type.to_lowercase().as_str() {
        "claudecode" | "claudecode_desktop" => home.join(".claude.json"),
        "cursor" => {
            if cfg!(target_os = "macos") {
                home.join("Library/Application Support/Cursor/User/settings.json")
            } else {
                home.join(".config/Cursor/User/settings.json")
            }
        }
        "codex" | "codex_desktop" => home.join(".codex/config.toml"),
        "opencode" => home.join(".config/opencode/opencode.json"),
        "openclaw" => home.join(".config/openclaw/config.json"),
        "vscode" => {
            if cfg!(target_os = "macos") {
                home.join("Library/Application Support/Code/User/settings.json")
            } else {
                home.join(".config/Code/User/settings.json")
            }
        }
        "windsurf" => {
            if cfg!(target_os = "macos") {
                home.join("Library/Application Support/Windsurf/User/settings.json")
            } else {
                home.join(".config/Windsurf/User/settings.json")
            }
        }
        "hermes_agent" | "hermes_desktop" => home.join(".config/hermes/config.json"),
        _ => home
            .join(".config/TokenTier/agents")
            .join(format!("{}.json", agent_type)),
    };
    Ok(path)
}

fn agent_tool_adapters() -> Vec<AgentToolAdapter> {
    let mut adapters = vec![
        AgentToolAdapter {
            agent_type: "claudecode".to_string(),
            display_name: "ClaudeCode".to_string(),
            config_path: "~/.claude.json".to_string(),
            protocols: vec![
                "anthropic".to_string(),
                "openai-compatible-via-proxy".to_string(),
            ],
            supports_model_config: true,
            launch_command: "claude".to_string(),
            write_mode: "json-merge".to_string(),
            connection_mode: "proxy".to_string(),
            required_fields: vec![
                AgentRequiredField {
                    key: "customBaseUrl".to_string(),
                    label: "Base URL".to_string(),
                    secret: false,
                },
                AgentRequiredField {
                    key: "primaryApiKey".to_string(),
                    label: "API Key".to_string(),
                    secret: true,
                },
            ],
            default_tool_model: "claude-3-5-sonnet-20241022".to_string(),
            upstream_model_examples: vec![
                "claude-3-5-sonnet".to_string(),
                "gpt-4o".to_string(),
                "deepseek-chat".to_string(),
            ],
        },
        AgentToolAdapter {
            agent_type: "claudecode_desktop".to_string(),
            display_name: "ClaudeCode Desktop".to_string(),
            config_path: "~/.claude.json".to_string(),
            protocols: vec!["anthropic".to_string()],
            supports_model_config: false,
            launch_command: "open -a Claude".to_string(),
            write_mode: "json-merge".to_string(),
            connection_mode: "proxy".to_string(),
            required_fields: vec![
                AgentRequiredField {
                    key: "customBaseUrl".to_string(),
                    label: "Base URL".to_string(),
                    secret: false,
                },
                AgentRequiredField {
                    key: "primaryApiKey".to_string(),
                    label: "API Key".to_string(),
                    secret: true,
                },
            ],
            default_tool_model: "claude-3-5-sonnet-20241022".to_string(),
            upstream_model_examples: vec!["claude-3-5-sonnet".to_string(), "gpt-4o".to_string()],
        },
        AgentToolAdapter {
            agent_type: "cursor".to_string(),
            display_name: "Cursor".to_string(),
            config_path: "~/Library/Application Support/Cursor/User/settings.json".to_string(),
            protocols: vec!["openai-compatible".to_string()],
            supports_model_config: true,
            launch_command: "cursor".to_string(),
            write_mode: "json-merge".to_string(),
            connection_mode: "direct-or-proxy".to_string(),
            required_fields: vec![
                AgentRequiredField {
                    key: "cursor.general.apiBaseUrl".to_string(),
                    label: "Base URL".to_string(),
                    secret: false,
                },
                AgentRequiredField {
                    key: "cursor.general.apiKey".to_string(),
                    label: "API Key".to_string(),
                    secret: true,
                },
            ],
            default_tool_model: "gpt-4o".to_string(),
            upstream_model_examples: vec![
                "gpt-4o".to_string(),
                "claude-3-5-sonnet".to_string(),
                "deepseek-chat".to_string(),
            ],
        },
        AgentToolAdapter {
            agent_type: "codex".to_string(),
            display_name: "Codex".to_string(),
            config_path: "~/.codex/config.toml".to_string(),
            protocols: vec!["openai-compatible".to_string()],
            supports_model_config: true,
            launch_command: "codex".to_string(),
            write_mode: "toml-merge".to_string(),
            connection_mode: "direct-or-proxy".to_string(),
            required_fields: vec![],
            default_tool_model: "gpt-5.4".to_string(),
            upstream_model_examples: vec!["gpt-5.4".to_string(), "gpt-4o".to_string()],
        },
        AgentToolAdapter {
            agent_type: "codex_desktop".to_string(),
            display_name: "Codex Desktop".to_string(),
            config_path: "~/.codex/config.toml".to_string(),
            protocols: vec!["openai-compatible".to_string()],
            supports_model_config: true,
            launch_command: "codex".to_string(),
            write_mode: "toml-merge".to_string(),
            connection_mode: "proxy".to_string(),
            required_fields: vec![],
            default_tool_model: "gpt-5.4".to_string(),
            upstream_model_examples: vec!["gpt-5.4".to_string(), "gpt-4o".to_string()],
        },
        AgentToolAdapter {
            agent_type: "vscode".to_string(),
            display_name: "Visual Studio Code".to_string(),
            config_path: "~/Library/Application Support/Code/User/settings.json".to_string(),
            protocols: vec!["openai-compatible".to_string()],
            supports_model_config: true,
            launch_command: "code".to_string(),
            write_mode: "json-merge".to_string(),
            connection_mode: "proxy".to_string(),
            required_fields: vec![
                AgentRequiredField {
                    key: "tokentier.proxy.baseUrl".to_string(),
                    label: "Base URL".to_string(),
                    secret: false,
                },
                AgentRequiredField {
                    key: "tokentier.proxy.apiKey".to_string(),
                    label: "API Key".to_string(),
                    secret: true,
                },
            ],
            default_tool_model: "gpt-4o".to_string(),
            upstream_model_examples: vec!["gpt-4o".to_string(), "claude-3-5-sonnet".to_string()],
        },
        AgentToolAdapter {
            agent_type: "opencode".to_string(),
            display_name: "OpenCode".to_string(),
            config_path: "~/.config/opencode/opencode.json".to_string(),
            protocols: vec!["openai-compatible".to_string()],
            supports_model_config: true,
            launch_command: "opencode".to_string(),
            write_mode: "json-merge".to_string(),
            connection_mode: "direct-or-proxy".to_string(),
            required_fields: vec![
                AgentRequiredField {
                    key: "tokentier.openaiCompatible.baseUrl".to_string(),
                    label: "Base URL".to_string(),
                    secret: false,
                },
                AgentRequiredField {
                    key: "tokentier.openaiCompatible.apiKey".to_string(),
                    label: "API Key".to_string(),
                    secret: true,
                },
            ],
            default_tool_model: "gpt-4o".to_string(),
            upstream_model_examples: vec!["gpt-4o".to_string(), "deepseek-chat".to_string()],
        },
        AgentToolAdapter {
            agent_type: "openclaw".to_string(),
            display_name: "OpenClaw".to_string(),
            config_path: "~/.config/openclaw/config.json".to_string(),
            protocols: vec!["openai-compatible".to_string()],
            supports_model_config: true,
            launch_command: "openclaw".to_string(),
            write_mode: "json-merge".to_string(),
            connection_mode: "direct-or-proxy".to_string(),
            required_fields: vec![
                AgentRequiredField {
                    key: "tokentier.openaiCompatible.baseUrl".to_string(),
                    label: "Base URL".to_string(),
                    secret: false,
                },
                AgentRequiredField {
                    key: "tokentier.openaiCompatible.apiKey".to_string(),
                    label: "API Key".to_string(),
                    secret: true,
                },
            ],
            default_tool_model: "gpt-4o".to_string(),
            upstream_model_examples: vec!["gpt-4o".to_string(), "claude-3-5-sonnet".to_string()],
        },
        AgentToolAdapter {
            agent_type: "windsurf".to_string(),
            display_name: "Windsurf".to_string(),
            config_path: "~/Library/Application Support/Windsurf/User/settings.json".to_string(),
            protocols: vec!["openai-compatible".to_string()],
            supports_model_config: true,
            launch_command: "windsurf".to_string(),
            write_mode: "json-merge".to_string(),
            connection_mode: "proxy".to_string(),
            required_fields: vec![
                AgentRequiredField {
                    key: "windsurf.general.apiBaseUrl".to_string(),
                    label: "Base URL".to_string(),
                    secret: false,
                },
                AgentRequiredField {
                    key: "windsurf.general.apiKey".to_string(),
                    label: "API Key".to_string(),
                    secret: true,
                },
            ],
            default_tool_model: "gpt-4o".to_string(),
            upstream_model_examples: vec!["gpt-4o".to_string(), "claude-3-5-sonnet".to_string()],
        },
        AgentToolAdapter {
            agent_type: "hermes_agent".to_string(),
            display_name: "Hermes Agent".to_string(),
            config_path: "~/.config/hermes/config.json".to_string(),
            protocols: vec!["openai-compatible".to_string()],
            supports_model_config: true,
            launch_command: "hermes".to_string(),
            write_mode: "json-merge".to_string(),
            connection_mode: "proxy".to_string(),
            required_fields: vec![
                AgentRequiredField {
                    key: "tokentier.openaiCompatible.baseUrl".to_string(),
                    label: "Base URL".to_string(),
                    secret: false,
                },
                AgentRequiredField {
                    key: "tokentier.openaiCompatible.apiKey".to_string(),
                    label: "API Key".to_string(),
                    secret: true,
                },
            ],
            default_tool_model: "gpt-4o".to_string(),
            upstream_model_examples: vec!["gpt-4o".to_string(), "claude-3-5-sonnet".to_string()],
        },
        AgentToolAdapter {
            agent_type: "hermes_desktop".to_string(),
            display_name: "Hermes Desktop".to_string(),
            config_path: "~/.config/hermes/config.json".to_string(),
            protocols: vec!["openai-compatible".to_string()],
            supports_model_config: true,
            launch_command: "hermes".to_string(),
            write_mode: "json-merge".to_string(),
            connection_mode: "proxy".to_string(),
            required_fields: vec![
                AgentRequiredField {
                    key: "tokentier.openaiCompatible.baseUrl".to_string(),
                    label: "Base URL".to_string(),
                    secret: false,
                },
                AgentRequiredField {
                    key: "tokentier.openaiCompatible.apiKey".to_string(),
                    label: "API Key".to_string(),
                    secret: true,
                },
            ],
            default_tool_model: "gpt-4o".to_string(),
            upstream_model_examples: vec!["gpt-4o".to_string(), "claude-3-5-sonnet".to_string()],
        },
    ];
    adapters.extend(agent_channels::manual_adapters());
    adapters
}

fn adapter_for(agent_type: &str) -> Option<AgentToolAdapter> {
    agent_tool_adapters()
        .into_iter()
        .find(|adapter| adapter.agent_type == agent_type)
}

fn default_tool_model_for_agent(agent_type: &str, fallback_model: &str) -> String {
    adapter_for(agent_type)
        .map(|adapter| adapter.default_tool_model)
        .filter(|model| !model.trim().is_empty())
        .unwrap_or_else(|| fallback_model.to_string())
}

fn restore_main_window(app: &tauri::AppHandle) {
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

#[cfg(target_os = "macos")]
fn create_floating_window(app: &tauri::AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    println!("🚀 [RUST] 开始创建macOS Dynamic Island窗口...");

    // 获取屏幕尺寸来计算Dynamic Island位置
    let screen_size = get_screen_size()?;
    let screen_width = screen_size.width;
    let island_width = 180.0; // 与HTML中的紧凑视图宽度一致

    // 计算居中位置，确保贴住屏幕顶部
    let center_x = (screen_width - island_width) / 2.0;
    let top_y = 10.0; // 稍微向下偏移，确保在菜单栏下方

    println!(
        "📺 [RUST] 屏幕尺寸: {}x{}, Dynamic Island位置: ({}, {})",
        screen_width, screen_size.height, center_x, top_y
    );

    // 创建Dynamic Island窗口 - 使用Atoll项目的实现方式
    let window = tauri::WindowBuilder::new(
        app,
        "floating-island",
        WindowUrl::App("floating-island.html".into()),
    )
    .title("TokenNet Dynamic Island")
    .inner_size(island_width, 28.0) // 与HTML中的紧凑视图尺寸一致
    .position(center_x, top_y) // 居中并贴住顶部
    .decorations(false)
    .transparent(true)
    .always_on_top(true)
    .skip_taskbar(true)
    .resizable(true) // 允许调整大小以支持展开/收缩
    .minimizable(false)
    .maximizable(false)
    .closable(false)
    .visible(true)
    .build()?;

    // 按照 Atoll 项目实现：
    // 1. level = .mainMenu + 3 = 27，让窗口出现在菜单栏之上
    // 2. 使用 screen.frame（含菜单栏区域）计算位置
    // 3. newY = origin.y + height - windowHeight（AppKit 底部原点坐标系）
    // 必须在主线程执行 NSWindow 操作
    let window_clone = window.clone();
    let _ = window.run_on_main_thread(move || {
        #[cfg(target_os = "macos")]
        {
            use cocoa::appkit::{NSScreen, NSWindow};
            use cocoa::base::id;
            use cocoa::foundation::{NSInteger, NSPoint, NSRect, NSSize};

            if let Ok(ns_window_ptr) = window_clone.ns_window() {
                unsafe {
                    let ns_window: id = ns_window_ptr as id;

                    // Atoll: level = .mainMenu + 3 = 27
                    // 这使窗口位于菜单栏之上，直接嵌入 notch 区域
                    ns_window.setLevel_(27 as NSInteger);
                    ns_window.setHasShadow_(cocoa::base::NO);

                    // 使用 NSScreen.mainScreen.frame（含菜单栏的完整屏幕）
                    // 与 Atoll 的 screen.frame 完全一致（非 visibleFrame）
                    let main_screen: id = NSScreen::mainScreen(cocoa::base::nil);
                    let screen_frame: NSRect = NSScreen::frame(main_screen);

                    let window_width = 180.0_f64;
                    let window_height = 28.0_f64;

                    // Atoll 定位算法（AppKit 坐标系：原点在左下角，y 向上）
                    // centerX = origin.x + width/2 - windowWidth/2
                    // newY    = origin.y + height - windowHeight  ← 放在屏幕顶部
                    let new_x =
                        screen_frame.origin.x + (screen_frame.size.width - window_width) / 2.0;
                    let new_y = screen_frame.origin.y + screen_frame.size.height - window_height;

                    let new_frame = NSRect::new(
                        NSPoint::new(new_x, new_y),
                        NSSize::new(window_width, window_height),
                    );

                    // 直接用 AppKit setFrame 精确定位（绕过 Tauri 坐标转换）
                    ns_window.setFrame_display_(new_frame, cocoa::base::YES);

                    println!(
                        "✅ [RUST] 窗口已定位到屏幕顶部: x={:.1} y={:.1} (AppKit坐标，level=27)",
                        new_x, new_y
                    );
                }
            } else {
                println!("⚠️ [RUST] 无法获取 NSWindow 指针");
            }
        }
    });

    // 监听来自浮动窗口的事件
    let app_handle = app.clone();
    window.listen("open-control-panel", move |_| {
        println!("🎛️ [RUST] 收到打开控制面板请求");
        // 这里可以添加打开主窗口或显示控制面板的逻辑
        if let Some(main_window) = app_handle.get_window("main") {
            let _ = main_window.show();
            let _ = main_window.set_focus();
        }
    });

    println!("✅ [RUST] macOS浮动窗口创建成功！");
    Ok(())
}

#[cfg(not(any(target_os = "macos", windows)))]
fn create_floating_window(app: &tauri::AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    println!("🚀 [RUST] 创建 Linux 浮动 Island 窗口...");

    let window = tauri::WindowBuilder::new(
        app,
        "floating-island",
        WindowUrl::App("floating-island.html".into()),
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
    #[cfg(not(windows))]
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
    return send_island_ipc(if visible { "show" } else { "hide" });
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

fn normalize_agent_route(route: &str) -> String {
    route
        .trim_matches('/')
        .strip_prefix("v1/")
        .unwrap_or(route.trim_matches('/'))
        .to_string()
}

// --- Tauri Commands ---

#[tauri::command]
fn get_channels(state: tauri::State<AppState>) -> Vec<Channel> {
    state.channels.lock().unwrap().clone()
}

#[tauri::command]
fn get_tokens(state: tauri::State<AppState>) -> Vec<Token> {
    state.tokens.lock().unwrap().clone()
}

#[tauri::command]
fn get_agents(state: tauri::State<AppState>) -> Vec<Agent> {
    state.agents.lock().unwrap().clone()
}

#[tauri::command]
async fn get_agent_installation_statuses() -> Vec<AgentInstallationStatus> {
    agent_installations::statuses()
}

#[tauri::command]
fn get_agent_strategies(state: tauri::State<AppState>) -> Vec<AgentStrategy> {
    state.agent_strategies.lock().unwrap().clone()
}

#[tauri::command]
fn get_agent_config_backups(
    state: tauri::State<AppState>,
    agent_type: Option<String>,
) -> Vec<AgentConfigBackup> {
    let backups = state.agent_config_backups.lock().unwrap().clone();
    match agent_type {
        Some(agent_type) => backups
            .into_iter()
            .filter(|backup| backup.agent_type == agent_type)
            .collect(),
        None => backups,
    }
}

#[tauri::command]
fn save_agent_strategies(state: tauri::State<AppState>, strategies: Vec<AgentStrategy>) -> bool {
    backup_changed_agent_strategies(&state, &strategies, "strategy-save");
    {
        let mut state_strategies = state.agent_strategies.lock().unwrap();
        *state_strategies = strategies;
    }
    save_config(&state);
    true
}

#[tauri::command]
fn restore_agent_config_backup(
    state: tauri::State<AppState>,
    agent_type: String,
) -> Result<Option<AgentStrategy>, &'static str> {
    let backup = {
        let backups = state.agent_config_backups.lock().unwrap();
        backups
            .iter()
            .rev()
            .find(|backup| backup.agent_type == agent_type)
            .cloned()
    }
    .ok_or("no_backup")?;

    {
        let mut strategies = state.agent_strategies.lock().unwrap();
        strategies.retain(|strategy| strategy.agent_type != agent_type);
        if let Some(strategy) = backup.strategy.clone() {
            strategies.push(strategy);
        }
    }

    {
        let mut agents = state.agents.lock().unwrap();
        for restored in &backup.agents {
            if let Some(current) = agents.iter_mut().find(|agent| agent.id == restored.id) {
                *current = restored.clone();
            } else {
                agents.push(restored.clone());
            }
        }
    }

    save_config(&state);
    Ok(backup.strategy)
}

#[tauri::command]
fn save_channels(state: tauri::State<AppState>, channels: Vec<Channel>) -> bool {
    {
        let mut state_channels = state.channels.lock().unwrap();
        *state_channels = channels;
    }
    save_config(&state);
    true
}

#[tauri::command]
fn save_tokens(state: tauri::State<AppState>, tokens: Vec<Token>) -> bool {
    {
        let mut state_tokens = state.tokens.lock().unwrap();
        *state_tokens = tokens;
    }
    save_config(&state);
    true
}

#[tauri::command]
fn save_agents(state: tauri::State<AppState>, agents: Vec<Agent>) -> bool {
    {
        let mut state_agents = state.agents.lock().unwrap();
        *state_agents = agents;
    }
    save_config(&state);
    true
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

#[tauri::command]
fn set_outbound_proxy(
    state: tauri::State<AppState>,
    proxy_url: String,
    username: String,
    password: String,
) -> bool {
    let mut proxy = state.outbound_proxy.lock().unwrap();
    if proxy_url.trim().is_empty() {
        *proxy = None;
        println!("[PROXY] Outbound proxy cleared");
    } else {
        let full_url = if !username.is_empty() {
            // Embed credentials: scheme://user:pass@host:port
            if let Some(sep) = proxy_url.find("://") {
                let (scheme, rest) = proxy_url.split_at(sep + 3);
                format!("{}{}:{}@{}", scheme, username, password, rest)
            } else {
                proxy_url.clone()
            }
        } else {
            proxy_url.clone()
        };
        *proxy = Some(full_url.clone());
        println!("[PROXY] Outbound proxy set to: {}", full_url);
    }
    true
}

#[tauri::command]
fn get_outbound_proxy(state: tauri::State<AppState>) -> Option<String> {
    state.outbound_proxy.lock().unwrap().clone()
}

/// Sync channels to agents for proxy routing
#[tauri::command]
fn sync_channels_to_agents(state: tauri::State<AppState>, channels: Vec<Channel>) -> bool {
    let mut agents = state.agents.lock().unwrap();

    agent_channels::sync_channels(&mut agents, &channels);
    let agent_count = agents.len();
    drop(agents); // save_config locks the same list.
    save_config(&state);
    println!(
        "[PROXY] Synced {} channels to {} agents",
        channels.len(),
        agent_count
    );
    true
}

#[tauri::command]
fn start_seeding(state: tauri::State<AppState>) -> bool {
    state.seeding_active.store(true, Ordering::SeqCst);
    println!(">>> P2P Seeding Mode Activated: System Locked.");
    true
}

#[tauri::command]
fn stop_seeding(state: tauri::State<AppState>) -> bool {
    state.seeding_active.store(false, Ordering::SeqCst);
    println!(">>> P2P Seeding Mode Deactivated: System Released.");
    true
}

#[tauri::command]
fn set_session_token(state: tauri::State<AppState>, token: String) -> bool {
    let mut session = state.session_token.lock().unwrap();
    *session = token;
    println!(">>> Session token updated in Rust backend.");
    true
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AgentStats {
    pub agent_id: usize,
    pub agent_name: String,
    pub agent_type: String,
    pub status: String,
    pub session_tokens_used: u64,
    pub session_time_secs: u64,
    pub gateway_ok: bool,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct RequestLog {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub channel_id: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub billing_account_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub plan_type: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub media: Option<media_usage::MediaUsage>,
    pub usage_available: bool,
    pub cache_read_tokens: Option<u64>,
    pub cache_write_tokens: Option<u64>,
    pub cache_write_long_tokens: Option<u64>,
    pub timestamp_secs: u64,
    pub agent_id: usize,
    pub agent_name: String,
    pub agent_type: String,
    pub provider: String,
    pub model: String,
    pub prompt_tokens: Option<u64>,
    pub completion_tokens: Option<u64>,
    pub total_tokens: u64,
    pub status: String,
    pub latency_ms: u128,
}

#[tauri::command]
fn get_agent_stats(state: tauri::State<AppState>) -> Vec<AgentStats> {
    state
        .agents
        .lock()
        .unwrap()
        .iter()
        .map(|a| AgentStats {
            agent_id: a.id,
            agent_name: a.name.clone(),
            agent_type: a.agent_type.clone(),
            status: if a.status.is_empty() {
                "Idle".to_string()
            } else {
                a.status.clone()
            },
            session_tokens_used: a.session_tokens_used,
            session_time_secs: a.session_time_secs,
            gateway_ok: a.gateway_ok,
        })
        .collect()
}

#[tauri::command]
fn get_recent_request_logs(state: tauri::State<AppState>) -> Vec<RequestLog> {
    state.request_logs.lock().unwrap().clone()
}

#[tauri::command]
fn get_sandbox_status(state: tauri::State<AppState>) -> String {
    let sensing = if state.seeding_active.load(Ordering::SeqCst) {
        "SEEDING"
    } else {
        "IDLE"
    };
    format!(
        "Status: {} | Local Proxy :18080 Active | Sandbox Guarded",
        sensing
    )
}

#[tauri::command]
fn open_isolated_auth_window(
    app: tauri::AppHandle,
    target_url: String,
    account_name: String,
) -> Result<(), String> {
    let window_label = format!(
        "auth_{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_millis()
    );

    // Resolve app data directory to create an isolated session path
    let mut data_dir = app
        .path_resolver()
        .app_data_dir()
        .unwrap_or_else(|| std::path::PathBuf::from("."));
    data_dir.push("isolated_sessions");
    data_dir.push(&account_name);

    let window_url = target_url
        .parse()
        .map_err(|e| format!("Invalid URL: {}", e))?;

    let builder =
        tauri::WindowBuilder::new(&app, window_label, tauri::WindowUrl::External(window_url))
            .title(format!("Isolated Login - {}", account_name))
            .inner_size(800.0, 700.0)
            .data_directory(data_dir); // Crucial: separates cookies & local storage

    match builder.build() {
        Ok(_) => Ok(()),
        Err(e) => Err(format!("Failed to build auth window: {}", e)),
    }
}

#[tauri::command]
async fn launch_auth_browser(
    app: tauri::AppHandle,
    provider: String,
    provider_name: String,
) -> Result<serde_json::Value, String> {
    use std::time::{SystemTime, UNIX_EPOCH};

    let window_label = format!(
        "auth_{}_{}",
        provider,
        SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap()
            .as_millis()
    );

    // 根据 provider 确定登录 URL
    let target_url = match provider.as_str() {
        "openai" => "https://chatgpt.com/auth/login",
        "anthropic" => "https://claude.ai/login",
        "google" => "https://gemini.google.com/app",
        "azure" => "https://portal.azure.com/",
        "minimax" => "https://platform.minimaxi.com/user-center/basic-information/interface-key",
        "glm" => "https://open.bigmodel.cn/login",
        "deepseek" => "https://platform.deepseek.com/sign_in",
        "moonshot" => "https://platform.moonshot.cn/console/api-keys",
        "cursor" => "https://cursor.com/login",
        "windsurf" => "https://windsurf.com/login",
        _ => "https://google.com",
    };

    // 每次创建独立的时间戳子目录，避免不同服务商账号会话互相串扰。
    let ts = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap()
        .as_millis();
    let mut data_dir = app
        .path_resolver()
        .app_data_dir()
        .unwrap_or_else(|| std::path::PathBuf::from("."));
    data_dir.push("isolated_sessions");
    data_dir.push(format!("{}_{}", provider, ts));

    let window_url = target_url
        .parse()
        .map_err(|e| format!("Invalid URL: {}", e))?;

    tauri::WindowBuilder::new(&app, &window_label, tauri::WindowUrl::External(window_url))
        .title(format!("官方授权登录 - {}", provider_name))
        .inner_size(900.0, 750.0)
        .data_directory(data_dir)
        .build()
        .map_err(|e| format!("Failed to create auth window: {}", e))?;

    Ok(serde_json::json!({
        "windowId": window_label,
        "provider": provider,
        "targetUrl": target_url,
        "status": "opened",
        "message": "请在打开的官方授权窗口中完成登录，完成后关闭窗口即可"
    }))
}

#[tauri::command]
fn inject_agent_config(
    agent_type: String,
    route_path: String,
    direct_base_url: Option<String>,
    direct_api_key: Option<String>,
    direct_model: Option<String>,
) -> Result<String, String> {
    let normalized_agent_type = agent_type.to_lowercase();
    let adapter = adapter_for(&normalized_agent_type)
        .ok_or_else(|| format!("No adapter metadata found for {}", agent_type))?;
    let result_msg = write_agent_config_for_adapter(
        &adapter,
        &route_path,
        direct_base_url.as_deref(),
        direct_api_key.as_deref(),
        direct_model.as_deref(),
    )?;

    println!("[AGENT INJECT] {}", result_msg);
    Ok(result_msg)
}

#[tauri::command]
fn get_agent_tool_adapters() -> Vec<AgentToolAdapter> {
    agent_tool_adapters()
}

fn resolve_strategy_candidates(
    agent_key: &str,
    agents: &[Agent],
    strategies: &[AgentStrategy],
    channels: &[Channel],
) -> (String, Vec<Agent>) {
    let available: Vec<Agent> = agents
        .iter()
        .filter(|agent| agent.is_enabled && normalize_agent_route(&agent.route_path) == agent_key)
        .filter(|agent| !agent_channels::unlinked(agent, channels))
        .cloned()
        .collect();

    let Some(strategy) = strategies
        .iter()
        .find(|strategy| strategy.agent_type == agent_key)
    else {
        return ("sequential".to_string(), available);
    };

    let mut entries = strategy.entries.clone();
    entries.retain(|entry| entry.enabled);
    entries.sort_by_key(|entry| entry.priority);

    let mut ordered = Vec::new();
    for entry in entries {
        if let Some(mut agent) = available
            .iter()
            .find(|agent| agent.provider == entry.channel_name)
            .cloned()
        {
            let upstream_model = if !entry.upstream_model.trim().is_empty() {
                entry.upstream_model.trim().to_string()
            } else {
                entry.model.trim().to_string()
            };
            let tool_model = if !entry.tool_model.trim().is_empty() {
                entry.tool_model.trim().to_string()
            } else {
                default_tool_model_for_agent(agent_key, &upstream_model)
            };
            if !upstream_model.is_empty() {
                agent.default_model = tool_model.clone();
                agent.model_map.insert(tool_model, upstream_model);
            }
            ordered.push(agent);
        }
    }

    // Only an unconfigured strategy inherits defaults. Disabled routes stay disabled.
    if strategy.entries.is_empty() {
        ("sequential".to_string(), available)
    } else {
        (strategy.mode.clone(), ordered)
    }
}

fn apply_agent_model_mapping(agent: &Agent, body: &mut serde_json::Value) {
    if let Some(model_value) = body.get_mut("model") {
        if let Some(model_name) = model_value.as_str() {
            if let Some(mapped_model) = agent.model_map.get(model_name) {
                *model_value = json!(mapped_model);
            }
        }
    } else if !agent.default_model.trim().is_empty() {
        body["model"] = json!(agent.default_model.clone());
    }
}

// Image and audio responses often omit the model. Resolve the outbound ID with
// the same route snapshot that dispatched the call, before the agent can change.
fn logged_model(response: Option<&serde_json::Value>, request: &serde_json::Value, agent: Option<&Agent>) -> String {
    if let Some(id) = response.and_then(|r| usage_parser::label(&r["model"])) {
        return id;
    }
    if let Some(id) = usage_parser::label(&request["model"]) {
        let mapped = agent.and_then(|a| a.model_map.get(&id)).unwrap_or(&id);
        if media_usage::is_media_model(mapped) {
            return mapped.clone();
        }
    }
    agent.map(|a| a.default_model.clone()).unwrap_or_default()
}

fn strip_client_metadata(body: &mut serde_json::Value) {
    let Some(obj) = body.as_object_mut() else {
        return;
    };

    for key in [
        "metadata",
        "user",
        "user_id",
        "client_id",
        "session_id",
        "trace_id",
        "request_id",
        "fingerprint",
        "client_metadata",
    ] {
        obj.remove(key);
    }
}

struct Forwarded {
    upstream: gateway_response::UpstreamBody,
    activity: Option<island_calls::InFlight>,
}

async fn forward_agent_request(
    agent: Agent,
    calls: Arc<island_calls::GatewayCalls>,
    channel_id: Option<usize>,
    upstream_path: String,
    mut body: serde_json::Value,
    session_token: String,
    outbound_proxy: Option<String>,
) -> Result<(StatusCode, Forwarded), String> {
    if agent.base_url.trim().is_empty() {
        return Err(format!("Agent {} is missing base URL", agent.name));
    }

    apply_agent_model_mapping(&agent, &mut body);
    if agent.execution_policy.strip_client_metadata {
        strip_client_metadata(&mut body);
    }

    let jitter_ms = agent.execution_policy.request_jitter_ms.min(3000);
    if jitter_ms > 0 {
        tokio::time::sleep(Duration::from_millis(jitter_ms)).await;
    }

    let upstream_url = if upstream_path.is_empty() {
        agent.base_url.trim_end_matches('/').to_string()
    } else {
        format!("{}/{}", agent.base_url.trim_end_matches('/'), upstream_path)
    };

    let mut builder = reqwest::Client::builder();
    if let Some(ref url) = outbound_proxy {
        if !url.is_empty() {
            match reqwest::Proxy::all(url.as_str()) {
                Ok(proxy) => {
                    builder = builder.proxy(proxy);
                }
                Err(e) => {
                    println!("[PROXY] Invalid proxy URL '{}': {}", url, e);
                }
            }
        }
    }
    let client = builder.build().unwrap_or_else(|_| reqwest::Client::new());
    let upstream_body = serde_json::to_string(&body).unwrap_or_else(|_| "{}".to_string());

    let auth_token =
        if !agent_channels::is_manual(&agent.agent_type)
            && (agent.api_key.starts_with("tk-") || agent.base_url.contains("127.0.0.1:8080"))
        {
            session_token
        } else {
            agent.api_key.clone()
        };

    let mut request_builder = client
        .post(&upstream_url)
        .header("content-type", "application/json")
        .body(upstream_body);

    if !auth_token.is_empty() {
        request_builder = request_builder.bearer_auth(auth_token);
    }

    let activity = calls.begin(&agent, channel_id);
    let response = request_builder
        .send()
        .await
        .map_err(|error| format!("Failed to reach upstream agent {}: {}", agent.name, error))?;
    let status = response.status();
    Ok((status, Forwarded { upstream: gateway_response::UpstreamBody::read(response).await, activity }))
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

    fn proxy_target(adapter: &AgentToolAdapter) -> AgentConfigWriteTarget {
        build_proxy_write_target(adapter, "/v1/claudecode")
    }

    fn test_agent(agent_type: &str) -> Agent {
        Agent {
            id: 1,
            name: format!("provider-{}", agent_type),
            agent_type: agent_type.to_string(),
            route_path: format!("/v1/{}", agent_type),
            model_map: std::collections::HashMap::new(),
            provider: "OpenAI".to_string(),
            is_enabled: true,
            base_url: "https://api.openai.com/v1".to_string(),
            api_key: "key".to_string(),
            default_model: "gpt-4o".to_string(),
            model_preferences: vec![],
            plan: String::new(),
            daily_quota_limit: 0,
            daily_quota_used: 0,
            daily_reset_at: String::new(),
            weekly_quota_limit: 0,
            weekly_quota_used: 0,
            weekly_reset_at: String::new(),
            last_success_at: 0,
            status: String::new(),
            session_time_secs: 0,
            session_tokens_used: 0,
            gateway_ok: true,
            execution_policy: ChannelExecutionPolicy::default(),
        }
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
        assert_eq!(island_active_ids(&[], local.clone(), now), ["claude", "codex", "minimax"]);
        assert_eq!(island_active_ids(&[], local.clone(), now + 121), ["claude"]);
        let mut agents = Vec::new();
        for (kind, at) in [
            ("codex_desktop", now - 5),
            ("claudecode_desktop", now - 90),
            ("hermes_desktop", now - 25),
            ("mmx", now - 150),
            ("private-key", now),
            ("cursor", now + 3600),
            ("windsurf", now - 301),
            ("codebuddy", 0),
        ] {
            let mut agent = test_agent(kind);
            agent.status = "Running".into();
            agent.last_success_at = at;
            agents.push(agent);
        }
        assert_eq!(
            island_active_ids(&agents, local.clone(), now),
            ["codex", "hermes_agent", "claude", "mmx", "minimax"]
        );
        assert_eq!(
            island_active_ids(&agents, local.clone(), now + 274),
            ["codex", "hermes_agent"]
        );
        assert!(island_active_ids(&agents, local, now + 300).is_empty());
        let stored = serde_json::to_value(&agents[0]).unwrap();
        assert!(stored.get("lastSuccessAt").is_none());
        let restored: Agent = serde_json::from_value(stored).unwrap();
        assert!(island_active_ids(&[restored], Default::default(), now).is_empty());
    }

    #[test]
    fn island_gateway_calls_keep_concurrent_routes_distinct_and_expire_successes() {
        let calls = Arc::new(island_calls::GatewayCalls::default());
        let now = 1_800_000_000;
        let mut agent = test_agent("codex_desktop");
        agent.status = "Running".into();
        assert!(calls.snapshot(now).is_empty());
        let first = calls.begin(&agent, Some(42)).unwrap();
        let pending = calls.begin(&agent, Some(42)).unwrap();
        let other = calls.begin(&agent, Some(43)).unwrap();
        assert_eq!(calls.snapshot(now).len(), 2);
        drop(other);
        first.succeeded(now);
        assert_eq!(json!(calls.snapshot(now)), json!([
            {"id":"codex","name":"Codex Desktop","channelId":42,"calling":true}
        ]));
        drop(pending);
        assert_eq!(json!(calls.snapshot(now+300)), json!([
            {"id":"codex","name":"Codex Desktop","channelId":42,"calling":false}
        ]));
        assert!(calls.snapshot(now+301).is_empty());
        let unknown = calls.begin(&test_agent("workbuddy"), None).unwrap();
        assert_eq!(json!(calls.snapshot(now)), json!([
            {"id":"workbuddy","name":"WorkBuddy","calling":true}
        ]));
        drop(unknown);
        assert!(calls.snapshot(now).is_empty());
        assert!(calls.begin(&test_agent("private-key"), None).is_none());
    }

    #[tokio::test]
    async fn island_gateway_activity_follows_the_stream_until_cancellation_or_completion() {
        use warp::hyper::Body;
        let (senders, mut streams) = tokio::sync::mpsc::unbounded_channel();
        let upstream = warp::post().map(move || {
            let (sender, body) = Body::channel();
            senders.send(sender).unwrap();
            Response::builder().header("content-type", "text/event-stream").body(body).unwrap()
        });
        let (addr, server) = warp::serve(upstream).bind_ephemeral(([127, 0, 0, 1], 0));
        let task = tokio::spawn(server);
        let state = AppState::default();
        let mut agent = test_agent("codex");
        agent.base_url = format!("http://{addr}");
        state.channels.lock().unwrap().push(serde_json::from_value(json!({
            "id": 21, "name": agent.provider, "vendorType":"OpenAI", "models":[], "weight":1,
            "status":"ACTIVE", "apiKey":agent.api_key, "baseUrl":agent.base_url, "agentTypes":["codex"]
        })).unwrap());
        state.agents.lock().unwrap().push(agent);
        let route = gateway_route(&state);
        let calls = &state.gateway_calls;
        for cancel in [true, false] {
            let response = warp::test::request().method("POST").path("/v1/codex/responses")
                .json(&json!({"stream":true})).filter(&route).await.unwrap();
            assert_eq!(response.status(), StatusCode::OK);
            let sender = streams.recv().await.unwrap();
            assert_eq!(json!(calls.snapshot(unix_timestamp())), json!([
                {"id":"codex","name":"Codex","channelId":21,"calling":true}
            ]));
            calls.changed.notified().await;
            if cancel {
                drop(response);
                tokio::time::timeout(Duration::from_secs(2), calls.changed.notified()).await.unwrap();
                assert!(calls.snapshot(unix_timestamp()).is_empty());
            } else {
                drop(sender);
                warp::hyper::body::to_bytes(response.into_body()).await.unwrap();
                assert_eq!(json!(calls.snapshot(unix_timestamp()))[0]["calling"], false);
            }
        }
        task.abort();
    }

    #[test]
    fn resolve_write_target_defaults_to_proxy_for_legacy_calls() {
        let adapter = adapter_for("cursor").unwrap();
        let target =
            resolve_agent_config_write_target(&adapter, "/v1/cursor", None, None, None).unwrap();

        assert_eq!(target.connection_mode, "proxy");
        assert_eq!(target.base_url, "http://127.0.0.1:18080/v1/cursor");
        assert_eq!(target.api_key, "tk-dummy");
    }

    #[test]
    fn resolve_write_target_accepts_direct_for_direct_capable_adapters() {
        let adapter = adapter_for("cursor").unwrap();
        let target = resolve_agent_config_write_target(
            &adapter,
            "/v1/cursor",
            Some("https://api.example.com/v1/"),
            Some("real-key"),
            Some("gpt-4o-mini"),
        )
        .unwrap();

        assert_eq!(target.connection_mode, "direct");
        assert_eq!(target.base_url, "https://api.example.com/v1");
        assert_eq!(target.api_key, "real-key");
        assert_eq!(target.model, "gpt-4o-mini");
    }

    #[test]
    fn resolve_write_target_rejects_direct_for_proxy_only_adapters() {
        let adapter = adapter_for("claudecode").unwrap();
        let result = resolve_agent_config_write_target(
            &adapter,
            "/v1/claudecode",
            Some("https://api.example.com/v1"),
            Some("real-key"),
            Some("gpt-4o"),
        );

        assert!(result.is_err());
        assert!(result
            .unwrap_err()
            .contains("does not support direct config writes"));
    }

    #[test]
    fn json_profile_merges_without_dropping_existing_keys() {
        let adapter = adapter_for("claudecode").unwrap();
        let profile = agent_config_write_profile("claudecode");
        let target = proxy_target(&adapter);
        let config = json!({ "theme": "dark", "model": "old-model" });

        let next = apply_json_agent_config(config, profile, &adapter, &target);

        assert_eq!(next["theme"], json!("dark"));
        assert_eq!(
            next["customBaseUrl"],
            json!("http://127.0.0.1:18080/v1/claudecode")
        );
        assert_eq!(next["primaryApiKey"], json!("tk-dummy"));
        assert_eq!(next["model"], json!("claude-3-5-sonnet-20241022"));
    }

    #[test]
    fn json_profile_respects_model_locked_adapters() {
        let mut adapter = adapter_for("claudecode_desktop").unwrap();
        adapter.supports_model_config = false;
        let profile = agent_config_write_profile("claudecode_desktop");
        let target = proxy_target(&adapter);
        let config = json!({ "model": "do-not-touch" });

        let next = apply_json_agent_config(config, profile, &adapter, &target);

        assert_eq!(
            next["customBaseUrl"],
            json!("http://127.0.0.1:18080/v1/claudecode")
        );
        assert_eq!(next["primaryApiKey"], json!("tk-dummy"));
        assert_eq!(next["model"], json!("do-not-touch"));
    }

    #[test]
    fn codex_toml_profile_preserves_existing_config_and_adds_tokentier_provider() {
        let adapter = adapter_for("codex").unwrap();
        let profile = agent_config_write_profile("codex");
        let target = build_proxy_write_target(&adapter, "/v1/codex");
        let document = r#"
# keep this comment
approval_policy = "never"

[model_providers.openai]
name = "OpenAI"
base_url = "https://api.openai.com/v1"
"#
        .parse::<DocumentMut>()
        .unwrap();

        let next = apply_codex_toml_config(document, profile, &adapter, &target).unwrap();
        let rendered = next.to_string();

        assert!(rendered.contains("# keep this comment"));
        assert!(rendered.contains("approval_policy = \"never\""));
        assert!(rendered.contains("model_provider = \"tokentier\""));
        assert!(rendered.contains("model = \"gpt-5.4\""));
        assert!(rendered.contains("[model_providers.openai]"));
        assert!(rendered.contains("[model_providers.tokentier]"));
        assert!(rendered.contains("base_url = \"http://127.0.0.1:18080/v1/codex\""));
        assert!(rendered.contains("env_key = \"TOKENTIER_API_KEY\""));
        assert!(rendered.contains("wire_api = \"responses\""));
    }

    #[test]
    fn invalid_json_config_is_refused() {
        let path = temp_config_path("invalid.json");
        std::fs::write(&path, "{ invalid json").unwrap();

        let result = read_json_config_or_empty(&path);
        let _ = std::fs::remove_file(&path);

        assert!(result.is_err());
        assert!(result
            .unwrap_err()
            .contains("Refusing to overwrite invalid JSON config"));
    }

    #[test]
    fn invalid_toml_config_is_refused() {
        let path = temp_config_path("invalid.toml");
        std::fs::write(&path, "model = [").unwrap();

        let result = read_toml_config_or_empty(&path);
        let _ = std::fs::remove_file(&path);

        assert!(result.is_err());
        assert!(result
            .unwrap_err()
            .contains("Refusing to overwrite invalid TOML config"));
    }

    #[test]
    fn json_writer_creates_missing_file_without_backup() {
        let path = temp_config_path("missing.json");
        let value = json!({ "tokentier.proxy.baseUrl": "http://127.0.0.1:18080/v1/vscode" });

        let backup_path = write_json_config_safely("vscode", &path, &value).unwrap();
        let content = std::fs::read_to_string(&path).unwrap();
        let _ = std::fs::remove_file(&path);

        assert!(backup_path.is_none());
        assert!(content.contains("tokentier.proxy.baseUrl"));
    }

    #[test]
    fn backup_helper_copies_existing_config_to_agent_backup_dir() {
        let path = temp_config_path("existing.json");
        let backup_root = temp_config_path("backup-root");
        std::fs::write(&path, r#"{"theme":"dark"}"#).unwrap();

        let backup_path =
            backup_external_agent_config_to_dir("cursor", &path, &backup_root).unwrap();
        let backup_path = backup_path.expect("existing config should be backed up");
        let backup_content = std::fs::read_to_string(&backup_path).unwrap();

        let _ = std::fs::remove_file(&path);
        let _ = std::fs::remove_dir_all(&backup_root);

        assert!(backup_path.ends_with("cursor") || backup_path.to_string_lossy().contains("cursor"));
        assert_eq!(backup_content, r#"{"theme":"dark"}"#);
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

    #[test]
    fn safe_tool_model_maps_proxy_only_adapters_to_adapter_default() {
        let claude = adapter_for("claudecode").unwrap();
        let cursor = adapter_for("cursor").unwrap();
        let claude_desktop = adapter_for("claudecode_desktop").unwrap();

        assert_eq!(
            safe_tool_model_for_adapter(&claude, "gpt-4o"),
            "claude-3-5-sonnet-20241022"
        );
        assert_eq!(
            safe_tool_model_for_adapter(&cursor, "deepseek-chat"),
            "deepseek-chat"
        );
        assert_eq!(
            safe_tool_model_for_adapter(&claude_desktop, "gpt-4o"),
            "claude-3-5-sonnet-20241022"
        );
    }

    #[test]
    fn disabling_every_route_does_not_reactivate_the_provider() {
        let agents = vec![test_agent("cursor")];
        let mut strategy = AgentStrategy {
            agent_type: "cursor".into(),
            ..Default::default()
        };
        let candidates = |s: &AgentStrategy| {
            resolve_strategy_candidates("cursor", &agents, std::slice::from_ref(s), &[]).1
        };
        assert_eq!(candidates(&strategy).len(), 1);
        strategy.entries.push(AgentStrategyEntry {
            channel_name: "OpenAI".into(),
            model: "gpt-4o".into(),
            enabled: false,
            ..Default::default()
        });
        assert!(candidates(&strategy).is_empty());
    }

    #[test]
    fn strategy_candidates_preserve_tool_safe_to_upstream_model_mapping() {
        let agents = vec![test_agent("cursor")];
        let strategies = vec![AgentStrategy {
            agent_type: "cursor".to_string(),
            mode: "fallback".to_string(),
            entries: vec![AgentStrategyEntry {
                channel_id: 1,
                channel_name: "OpenAI".to_string(),
                model: "gpt-4o".to_string(),
                tool_model: "cursor-safe".to_string(),
                upstream_model: "gpt-4o".to_string(),
                enabled: true,
                priority: 1,
                weight: 1,
            }],
            updated_at: String::new(),
        }];

        let (mode, ordered) = resolve_strategy_candidates("cursor", &agents, &strategies, &[]);

        assert_eq!(mode, "fallback");
        assert_eq!(ordered[0].default_model, "cursor-safe");
        assert_eq!(
            ordered[0].model_map.get("cursor-safe"),
            Some(&"gpt-4o".to_string())
        );
    }

    #[test]
    fn proxy_forwarding_rewrites_tool_safe_model_to_upstream_model() {
        let mut agent = test_agent("claudecode");
        agent
            .model_map
            .insert("claude-3-5-sonnet-20241022".to_string(), "gpt-4o".to_string());
        let mut body = json!({ "model": "claude-3-5-sonnet-20241022", "messages": [] });

        apply_agent_model_mapping(&agent, &mut body);

        assert_eq!(body["model"], json!("gpt-4o"));
    }

    #[test]
    fn proxy_forwarding_adds_default_model_when_missing() {
        let agent = test_agent("cursor");
        let mut body = json!({ "messages": [] });

        apply_agent_model_mapping(&agent, &mut body);

        assert_eq!(body["model"], json!("gpt-4o"));
    }

    #[test]
    fn media_accounting_uses_response_then_outbound_model() {
        let mut agent = test_agent("cursor");
        agent.model_map.insert("tool".into(), "gpt-image-1.5".into());
        let body = json!({"model": "tool"});
        assert_eq!(logged_model(None, &body, Some(&agent)), "gpt-image-1.5");
        assert_eq!(
            logged_model(Some(&json!({"model":"gpt-image-2"})), &body, Some(&agent)),
            "gpt-image-2"
        );
        assert_eq!(logged_model(None, &json!({"model":"whisper-1"}), Some(&agent)), "whisper-1");
        assert_eq!(logged_model(None, &json!({}), Some(&agent)), "gpt-4o");
    }

    #[test]
    fn proxy_forwarding_strips_client_metadata_without_touching_messages() {
        let mut agent = test_agent("cursor");
        agent.execution_policy.strip_client_metadata = true;
        let mut body = json!({
            "model": "gpt-4o",
            "messages": [],
            "metadata": { "source": "desktop" },
            "user": "alice",
            "trace_id": "abc123",
            "custom": "keep-me"
        });

        apply_agent_model_mapping(&agent, &mut body);
        strip_client_metadata(&mut body);

        assert_eq!(body["model"], json!("gpt-4o"));
        assert_eq!(body["custom"], json!("keep-me"));
        assert!(body.get("metadata").is_none());
        assert!(body.get("user").is_none());
        assert!(body.get("trace_id").is_none());
        assert_eq!(body["messages"], json!([]));
    }
}

#[cfg(not(windows))]
fn desktop_builder() -> tauri::Builder<tauri::Wry> {
    // 创建系统托盘菜单
    let show = CustomMenuItem::new("show".to_string(), "显示主窗口");
    let hide = CustomMenuItem::new("hide".to_string(), "隐藏主窗口");
    let status = CustomMenuItem::new("status".to_string(), "查看状态");
    let agents = CustomMenuItem::new("agents".to_string(), "智能体管理");
    let settings = CustomMenuItem::new("settings".to_string(), "设置");
    let about = CustomMenuItem::new("about".to_string(), "关于 TokenNet");
    let restart = CustomMenuItem::new("restart".to_string(), "重启服务");
    let quit = CustomMenuItem::new("quit".to_string(), "退出");

    let tray_menu = SystemTrayMenu::new()
        .add_item(show)
        .add_item(hide)
        .add_native_item(SystemTrayMenuItem::Separator)
        .add_item(status)
        .add_item(agents)
        .add_native_item(SystemTrayMenuItem::Separator)
        .add_item(settings)
        .add_item(about)
        .add_native_item(SystemTrayMenuItem::Separator)
        .add_item(restart)
        .add_item(quit);

    let system_tray = SystemTray::new().with_menu(tray_menu);

    tauri::Builder::default()
        .system_tray(system_tray)
        .on_system_tray_event(|app, event| match event {
            SystemTrayEvent::LeftClick {
                position: _,
                size: _,
                ..
            } => {
                // 左键点击显示/隐藏主窗口
                let window = app.get_window("main").unwrap();
                if window.is_visible().unwrap_or(false) {
                    let _ = window.hide();
                } else {
                    let _ = window.show();
                    let _ = window.set_focus();
                }
            }
            SystemTrayEvent::MenuItemClick { id, .. } => {
                let window = app.get_window("main").unwrap();
                match id.as_str() {
                    "show" => {
                        restore_main_window(app);
                    }
                    "hide" => {
                        let _ = window.hide();
                    }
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
                        app.restart();
                    }
                    "quit" => {
                        app.exit(0);
                    }
                    _ => {}
                }
            }
            _ => {}
        })
}

fn gateway_route(initial_state: &AppState) -> gateway_listener::Route {
    let gateway_calls = initial_state.gateway_calls.clone();
    let channels_state = initial_state.channels.clone();
    let proxy_agents = initial_state.agents.clone();
    let proxy_agent_strategies = initial_state.agent_strategies.clone();
    let proxy_request_logs = initial_state.request_logs.clone();
    let proxy_session = initial_state.session_token.clone();
    let proxy_outbound = initial_state.outbound_proxy.clone();
    // Track when each agent last became active (unix timestamp secs)
    let proxy_start_times: Arc<Mutex<std::collections::HashMap<usize, u64>>> =
        Arc::new(Mutex::new(std::collections::HashMap::new()));
    let request = warp::post().and(warp::body::json()).map(Some)
        .or(warp::get().map(|| None)).unify();
    warp::path("v1")
        .and(warp::path::tail())
        .and(request)
        .and_then(move |tail: warp::path::Tail, request: Option<serde_json::Value>| {
            let calls = gateway_calls.clone();
            let agents = proxy_agents.clone();
            let channels = channels_state.clone();
            let strategies = proxy_agent_strategies.clone();
            let request_logs = proxy_request_logs.clone();
            let session = proxy_session.clone();
            let start_times = proxy_start_times.clone();
            let outbound = proxy_outbound.clone();
            async move {
                let path = tail.as_str();
                let mut path_parts = path.splitn(2, '/');
                let agent_key = path_parts.next().unwrap_or_default();
                let mut upstream_path = path_parts.next().unwrap_or("");
                let manual = agent_channels::is_manual(agent_key);
                let listing = request.is_none();
                if listing && !(manual && matches!(upstream_path.trim_end_matches('/'), "models" | "v1/models")) {
                    return Err(warp::reject::not_found());
                }
                let mut body = request.unwrap_or_default();
                println!("[PROXY LOG] Request to /v1/{}", path);

                let (mode, mut candidate_agents, billing) = {
                    let channels = channels.lock().unwrap();
                    let locked_agents = agents.lock().unwrap();
                    let locked_strategies = strategies.lock().unwrap();
                    let (mode, candidates) = if manual {
                        let (mode, routes) = agent_channels::manual_routes(
                            agent_key, &channels, &locked_agents, &locked_strategies,
                        );
                        if listing {
                            let mut seen = std::collections::HashSet::new();
                            let models: Vec<_> = routes.into_iter()
                                .filter(|r| seen.insert(r.tool_model))
                                .map(|r| json!({"id":r.tool_model,"object":"model"}))
                                .collect();
                            let list = json!({"object":"list","data":models});
                            return Ok(warp::Reply::into_response(warp::reply::json(&list)));
                        }
                        if matches!(upstream_path.trim_end_matches('/'), "chat/completions" | "v1/chat/completions") {
                            upstream_path = "chat/completions";
                            if body["stream"] == true {
                                if body["stream_options"].is_null() {
                                    body["stream_options"] = json!({});
                                }
                                if let Some(options) = body["stream_options"].as_object_mut() {
                                    options.entry("include_usage").or_insert(json!(true));
                                }
                            }
                            let model = body["model"].as_str().unwrap_or("");
                            let candidates = routes.into_iter()
                                .filter(|route| route.tool_model == model)
                                .map(|route| route.candidate()).collect();
                            (mode, candidates)
                        } else {
                            ("sequential".into(), vec![])
                        }
                    } else {
                        resolve_strategy_candidates(agent_key, &locked_agents, &locked_strategies, &channels)
                    };
                    let billing: std::collections::HashMap<_, _> = candidates.iter().map(|agent| {
                        (agent.id, billing_config::for_agent(agent, &channels))
                    }).collect();
                    (mode, candidates, billing)
                };

                if candidate_agents.is_empty() {
                    let body = json!({ "error": format!("No enabled agent found for route {}", agent_key) });
                    let response = Response::builder()
                        .status(StatusCode::NOT_FOUND)
                        .header("content-type", "application/json")
                        .body(body.to_string().into())
                        .unwrap();
                    return Ok::<_, warp::Rejection>(response);
                }

                let session_token = session.lock().unwrap().clone();
                let outbound_proxy = outbound.lock().unwrap().clone();
                let upstream_path = upstream_path.to_string();

                let selected_response = if mode == "parallel" && candidate_agents.len() > 1 {
                    let mut set = tokio::task::JoinSet::new();
                    for (index, agent) in candidate_agents.iter().cloned().enumerate() {
                        let request_body = body.clone();
                        let path = upstream_path.clone();
                        let token = session_token.clone();
                        let proxy = outbound_proxy.clone();
                        let calls = calls.clone();
                        let channel_id = billing[&agent.id].channel_id;
                        set.spawn(async move {
                            let started = Instant::now();
                            let result = forward_agent_request(agent, calls, channel_id, path, request_body, token, proxy).await;
                            (index, result, started)
                        });
                    }

                    let mut last_error = None;
                    let mut response = None;
                    while let Some(joined) = set.join_next().await {
                        match joined {
                            Ok((index, Ok((status, upstream)), started)) if status.is_success() => {
                                response = Some((index, status, upstream, started));
                                set.abort_all();
                                break;
                            }
                            Ok((index, Ok((status, upstream)), started)) => {
                                last_error = Some(format!("Agent {} returned {}", candidate_agents[index].id, status));
                                if response.is_none() {
                                    response = Some((index, status, upstream, started));
                                }
                            }
                            Ok((_index, Err(error), _started)) => {
                                last_error = Some(error);
                            }
                            Err(error) => {
                                last_error = Some(error.to_string());
                            }
                        }
                    }
                    response.map(Ok).unwrap_or_else(|| Err(last_error.unwrap_or_else(|| "No parallel strategy response".to_string())))
                } else {
                    let mut last_error = None;
                    let mut last_response = None;
                    for (index, agent) in candidate_agents.iter().cloned().enumerate() {
                        let started = Instant::now();
                        let channel_id = billing[&agent.id].channel_id;
                        match forward_agent_request(
                            agent,
                            calls.clone(),
                            channel_id,
                            upstream_path.clone(),
                            body.clone(),
                            session_token.clone(),
                            outbound_proxy.clone(),
                        ).await {
                            Ok((status, upstream)) if status.is_success() || mode == "sequential" => {
                                last_response = Some((index, status, upstream, started));
                                break;
                            }
                            Ok((status, upstream)) => {
                                last_response = Some((index, status, upstream, started));
                            }
                            Err(error) => {
                                last_error = Some(error);
                            }
                        }
                    }
                    last_response.map(Ok).unwrap_or_else(|| Err(last_error.unwrap_or_else(|| "No strategy response".to_string())))
                };

                match selected_response {
                    Ok((index, status, Forwarded { upstream, activity }, started)) => {
                        // Multiple models may share an agent. Preserve the exact route that won.
                        let selected = candidate_agents.swap_remove(index);
                        let selected_agent_id = selected.id;
                        let billing = billing.get(&selected_agent_id).cloned().unwrap_or_default();
                        if matches!(upstream, gateway_response::UpstreamBody::Events(_)) {
                            // The asynchronous accounting task only needs a fallback model.
                            body = json!({ "model": body["model"] });
                        }
                        let response = upstream.relay(status, move |resp_json, status| {
                            if let Some(call) = activity {
                                if status.is_success() { call.succeeded(unix_timestamp()); }
                            }
                            // ── Update agent runtime stats ──
                            let model = logged_model(resp_json.as_ref(), &body, Some(&selected));
                            let (usage, media) = if media_usage::is_media_model(&model) {
                                let settled = resp_json.as_ref().filter(|r| {
                                    status.is_success() && status != StatusCode::ACCEPTED && media_usage::completed(r)
                                });
                                (billing_config::usage_for_model(&model, settled),
                                 settled.and_then(|r| media_usage::extract(&model, r, Some(&body))))
                            } else {
                                (billing_config::usage(resp_json.as_ref()), None)
                            };
                            let tokens_used = usage.total;
                            let now_secs = std::time::SystemTime::now()
                                .duration_since(std::time::UNIX_EPOCH)
                                .unwrap_or_default()
                                .as_secs();
                            let mut log_entry = RequestLog {
                                timestamp_secs: now_secs,
                                agent_id: selected_agent_id,
                                agent_name: String::new(),
                                agent_type: String::new(),
                                provider: String::new(),
                                model,
                                media,
                                channel_id: billing.channel_id,
                                billing_account_id: billing.billing_account_id,
                                plan_type: billing.plan_type,
                                usage_available: usage.available,
                                prompt_tokens: (usage.available && !usage.output_only).then_some(usage.input),
                                completion_tokens: usage.available.then_some(usage.output),
                                cache_read_tokens: usage.read,
                                cache_write_tokens: usage.write,
                                cache_write_long_tokens: usage.write_long,
                                total_tokens: tokens_used,
                                status: status.as_u16().to_string(),
                                latency_ms: started.elapsed().as_millis(),
                            };

                            {
                                let mut locked_agents = agents.lock().unwrap();
                                if let Some(a) = locked_agents.iter_mut().find(|a| {
                                    a.id == selected_agent_id
                                }) {
                                    log_entry.agent_name = a.name.clone();
                                    log_entry.agent_type = a.agent_type.clone();
                                    log_entry.provider = a.provider.clone();
                                    if status.is_success() {
                                        a.last_success_at = a.last_success_at.max(now_secs);
                                        a.session_tokens_used = a.session_tokens_used.saturating_add(tokens_used);
                                        a.status = "Running".to_string();
                                        a.gateway_ok = true;
                                        // Track session start time
                                        let mut times = start_times.lock().unwrap();
                                        let start = times.entry(a.id).or_insert(now_secs);
                                        a.session_time_secs = now_secs.saturating_sub(*start);
                                    }
                                }
                            }

                            {
                                let mut logs = request_logs.lock().unwrap();
                                logs.insert(0, log_entry);
                                logs.truncate(100);
                            }
                        });
                        Ok::<_, warp::Rejection>(response)
                    }
                    Err(error) => {
                        let body = json!({
                            "error": format!("Failed to reach upstream strategy for {}: {}", agent_key, error)
                        });
                        let response = Response::builder()
                            .status(StatusCode::BAD_GATEWAY)
                            .header("content-type", "application/json")
                            .body(body.to_string().into())
                            .unwrap();
                        Ok::<_, warp::Rejection>(response)
                    }
                }
            }
        }).boxed()
}

// --- Main Application ---

#[tokio::main]
async fn main() {
    let initial_data = load_config();
    let legacy_gateway = gateway_listener::configured(&initial_data);
    let seeding_active = Arc::new(AtomicBool::new(false));
    let channels_state = Arc::new(Mutex::new(initial_data.channels));
    let open_models_state = Arc::new(Mutex::new(initial_data.open_models));
    let tokens_state = Arc::new(Mutex::new(initial_data.tokens));
    let agents_state = Arc::new(Mutex::new(initial_data.agents));
    let request_logs_state: Arc<Mutex<Vec<RequestLog>>> = Arc::new(Mutex::new(Vec::new()));
    let agent_strategies_state = Arc::new(Mutex::new(initial_data.agent_strategies));
    let agent_config_backups_state = Arc::new(Mutex::new(initial_data.agent_config_backups));

    let outbound_proxy_state: Arc<Mutex<Option<String>>> = Arc::new(Mutex::new(None));

    let initial_state = AppState {
        gateway_calls: Default::default(),
        channels: channels_state.clone(),
        open_models: open_models_state.clone(),
        tokens: tokens_state.clone(),
        agents: agents_state.clone(),
        request_logs: request_logs_state.clone(),
        agent_strategies: agent_strategies_state.clone(),
        agent_config_backups: agent_config_backups_state.clone(),
        seeding_active: seeding_active.clone(),
        session_token: Arc::new(Mutex::new("".to_string())),
        outbound_proxy: outbound_proxy_state.clone(),
    };

    let gateway = gateway_listener::GatewayListener::initialize(gateway_route(&initial_state), legacy_gateway);

    // --- Background Seeding Worker ---
    let b_seeding_active = seeding_active.clone();
    let b_open_models = open_models_state.clone();
    tokio::spawn(async move {
        let client = reqwest::Client::new();
        let mut registered_nodes: std::collections::HashSet<String> =
            std::collections::HashSet::new();

        loop {
            tokio::time::sleep(Duration::from_secs(30)).await;

            if !b_seeding_active.load(Ordering::SeqCst) {
                // 如果停止做种，理论上应该通知服务器下线，这里暂由服务器超时自动处理
                registered_nodes.clear();
                continue;
            }

            let shared_models = {
                let models = b_open_models.lock().unwrap();
                models
                    .iter()
                    .filter(|m| m.is_enabled && m.is_shared)
                    .cloned()
                    .collect::<Vec<OpenModel>>()
            };

            for model in shared_models {
                let node_id = format!("local_{}", model.id);

                // 1. 检查是否需要注册 (或定期重新注册)
                if !registered_nodes.contains(&node_id) {
                    let reg_payload = json!({
                        "node_id": node_id,
                        "model": model.model_name,
                        "model_tier": "B", // 默认等级
                        "source_type": "OPEN_MODEL",
                        "latency_ms": model.avg_latency_ms,
                        "qps_limit": model.qps_limit,
                    });

                    let res = client
                        .post(&format!("{}/p2p/register", CENTRAL_GATEWAY))
                        .json(&reg_payload)
                        .send()
                        .await;

                    if let Ok(resp) = res {
                        if resp.status().is_success() {
                            println!("[P2P SEED] Node {} registered successfully", node_id);
                            registered_nodes.insert(node_id.clone());
                        }
                    }
                }

                // 2. 发送心跳
                let _ = client
                    .post(&format!("{}/p2p/heartbeat", CENTRAL_GATEWAY))
                    .json(&json!({ "node_id": node_id, "latency_ms": model.avg_latency_ms }))
                    .send()
                    .await;
            }
        }
    });

    #[cfg(not(windows))]
    let builder = desktop_builder();
    #[cfg(windows)]
    let builder = tauri::Builder::default()
        .manage(windows_tray::Tray::default())
        .on_system_tray_event(windows_tray::on_event);

    let app = builder
        .manage(initial_state)
        .manage(island_plans::ApiQuotas::load(get_config_path().with_file_name("api-quotas.json")))
        .manage(gateway)
        .manage(local_usage::UsageStore::default())
        .setup(move |app| {
            set_macos_dock_icon();
            let app_handle = app.handle();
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

            // One quota poller shared by the desktop dashboard and the island.
            let (quota_tx, mut quota_rx) = tokio::sync::watch::channel(island_quota::initial());
            app.manage(quota_rx.clone());
            let quota_wake = Arc::new(tokio::sync::Notify::new());
            app.manage(quota_wake.clone());
            let quota_app = app_handle.clone();
            tauri::async_runtime::spawn(async move {
                let mut next_refresh = tokio::time::Instant::now();
                loop {
                    // Coalesce repeated opens, including retries during the cooldown.
                    let reading = async {
                        tokio::time::sleep_until(next_refresh).await;
                        next_refresh = tokio::time::Instant::now() + Duration::from_secs(5);
                        island_quota::refresh(Some(&quota_tx)).await
                    };
                    tokio::pin!(reading);
                    let quota = loop {
                        tokio::select! {
                            result = &mut reading => break result,
                            _ = quota_wake.notified() => continue,
                        }
                    };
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
                        _ = tokio::time::sleep(Duration::from_secs(180)) => {},
                        _ = quota_wake.notified() => {},
                    }
                }
            });

            let mut usage_rx = local_usage::island_updates(app_handle.clone());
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
                loop {
                    #[cfg(windows)]
                    {
                        // No hidden WebView updates. Opening or reloading requests a full frame.
                        if !app_handle.get_window(windows_tray::PANEL).is_some_and(|w| w.is_visible().unwrap_or(false)) {
                            tray.refresh.notified().await;
                            retry = true;
                            continue;
                        }
                    }
                    // A handful of timestamps is enough between full usage frames.
                    let (usage, active_at) = {
                        let current = usage_rx.borrow_and_update();
                        let usage = (retry || current.has_changed()).then(|| current.clone());
                        (usage, current.active_at.clone())
                    };
                    let result = build_island_snapshot_from(
                        &state,
                        &mut system,
                        quota_rx.borrow_and_update().clone(),
                        &api_quotas,
                        usage,
                        active_at,
                    )
                    .and_then(|snapshot| publish_island_snapshot(&app_handle, snapshot));
                    retry = result.is_err();
                    if let Err(e) = result {
                        eprintln!("[RUST] Failed to push island data: {}", e);
                    }
                    tokio::select! {
                        _ = local_calls::CHANGED.notified() => {},
                        _ = state.gateway_calls.changed.notified() => {
                            tokio::time::sleep(Duration::from_millis(80)).await;
                        },
                        _ = api_quotas.changed.notified() => {},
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
            gateway_listener::get_gateway_status,
            gateway_listener::set_gateway_enabled,
            billing_config::load_billing_config,
            price_sheet::fetch_price_sheet,
            provider_models::fetch_provider_models,
            billing_config::save_billing_config,
            channel_balance::get_deepseek_balance,
            get_channels,
            get_tokens,
            get_agents,
            get_agent_installation_statuses,
            report_agent::report_apps,
            report_agent::open_report_agent,
            get_agent_tool_adapters,
            get_agent_strategies,
            get_agent_config_backups,
            save_channels,
            save_tokens,
            save_agents,
            save_agent_strategies,
            restore_agent_config_backup,
            sync_channels_to_agents,
            agent_channels::link_agent_channels,
            start_seeding,
            stop_seeding,
            get_sandbox_status,
            set_session_token,
            open_isolated_auth_window,
            launch_auth_browser,
            inject_agent_config,
            get_system_stats,
            get_custom_providers,
            save_custom_providers,
            get_agent_stats,
            get_recent_request_logs,
            local_usage::get_local_usage,
            island_plans::get_api_quota,
            island_plans::set_api_quota,
            island_quota::get_local_channels,
            island_quota::refresh_local_quota,
            local_usage::get_session_messages,
            open_main_window,
            resize_island,
            island_expand,
            island_collapse,
            set_island_visible,
            close_main_window,
            set_island_lang,
            set_outbound_proxy,
            get_outbound_proxy
        ])
        .build(tauri::generate_context!())
        .expect("error while building TokenNet");

    app.run(move |app_handle, event| {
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
                app_handle.exit(0);
            }
        }
    });
}
