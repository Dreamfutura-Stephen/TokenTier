// Only normalized plan labels and quota measurements leave the local readers.
mod cache;
mod local;
mod mcode;
mod minimax;
use crate::local_usage::sources;
pub(crate) use local::command_paths;
use serde::Serialize;
use serde_json::{json, Value};
use std::{
    process::Stdio,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tokio::{
    io::{AsyncBufReadExt, AsyncWriteExt, BufReader},
    process::Command,
};

// Keep the full cycle (180s between polls + this deadline) within the 240s freshness limit.
const MCODE_TIMEOUT: Duration = Duration::from_secs(60);

#[derive(Clone, serde::Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Window {
    pub(crate) minutes: u64,
    pub(crate) remaining: u64,
    pub(crate) reset: Option<u64>,
}

#[derive(Clone, Default, Serialize)]
pub struct Quota {
    #[serde(skip)]
    pub(super) routes: Vec<crate::local_channels::LocalChannel>,
    #[serde(skip)]
    pub(super) mode: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) plan: Option<&'static str>,
    checked: u64,
    // A cold start may already have Codex limits while MiniMax is still reading.
    // Keep checked at zero until all readers finish so early results never end a refresh.
    #[serde(rename = "codexChecked", skip_serializing_if = "Option::is_none")]
    codex_checked: Option<u64>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    cached: bool,
    #[serde(rename = "signedOut", skip_serializing_if = "std::ops::Not::not")]
    signed_out: bool,
    windows: Vec<Window>,
    #[serde(skip_serializing_if = "Option::is_none")]
    installed: Option<Vec<local::Agent>>,
}

impl Quota {
    #[cfg(test)]
    pub(crate) fn test_subscription(
        id: &'static str,
        tier: &'static str,
        windows: Vec<Window>,
    ) -> Self {
        if id == "codex" {
            return Self {
                plan: Some(tier),
                windows,
                ..Self::default()
            };
        }
        let mut agent = local::Agent::new(id, id);
        agent.plan = Some(tier.into());
        agent.windows = windows;
        Self {
            installed: Some(vec![agent]),
            ..Self::default()
        }
    }

    // Keep login identity separate from the plan title and provider name.
    pub(crate) fn subscription(&self, id: &str) -> (Option<&str>, &[Window]) {
        if id == "codex" {
            return (self.plan, &self.windows);
        }
        self.installed
            .iter()
            .flatten()
            .find(|a| a.id == id)
            .map(|a| (a.plan.as_deref(), a.windows.as_slice()))
            .unwrap_or_default()
    }
}

fn parse(result: &Value, now: u64) -> Quota {
    let default = &result["rateLimits"];
    let default = match default["limitId"].as_str() {
        None | Some("codex") => default,
        _ => &Value::Null,
    };
    let limits = result
        .pointer("/rateLimitsByLimitId/codex")
        .filter(|v| v.is_object())
        .unwrap_or(default);
    let plan_type = limits["planType"]
        .as_str()
        .or_else(|| default["planType"].as_str());
    let windows = ["primary", "secondary"]
        .into_iter()
        .filter_map(|key| {
            let w = &limits[key];
            let minutes = w["windowDurationMins"].as_u64()?;
            let used = w["usedPercent"].as_u64()?;
            let reset = w["resetsAt"].as_u64();
            if minutes == 0 || used > 100 || reset.is_some_and(|r| r <= now) {
                return None;
            }
            Some(Window {
                minutes,
                remaining: 100 - used,
                reset,
            })
        })
        .collect();
    Quota {
        routes: vec![],
        mode: plan_type.and_then(crate::usage_parser::plan_mode),
        plan: plan_type.and_then(crate::usage_parser::codex_plan),
        checked: now,
        codex_checked: None,
        cached: false,
        signed_out: false,
        windows,
        installed: None,
    }
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

async fn read_limits() -> Option<Quota> {
    let mut paths = local::command_paths();
    paths.push("/Applications/Codex.app/Contents/Resources".into());
    if let Ok(home) = crate::home_dir_path() {
        paths.push(home.join("Applications/Codex.app/Contents/Resources"));
    }
    let executable = paths
        .iter()
        .map(|p| p.join(format!("codex{}", std::env::consts::EXE_SUFFIX)))
        .find(|p| p.is_file())?;
    let mut child = Command::new(executable)
        .arg("app-server")
        .current_dir("/")
        .env("PATH", std::env::join_paths(paths).ok()?)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()
        .ok()?;
    let mut input = child.stdin.take()?;
    let mut lines = BufReader::new(child.stdout.take()?).lines();
    let init = json!({"id":1,"method":"initialize","params":{"clientInfo":{"name":"tokentier","version":env!("CARGO_PKG_VERSION")}}});
    input.write_all(format!("{init}\n").as_bytes()).await.ok()?;
    rpc_result(&mut lines, 1).await?.as_object()?;
    // API logins may never return subscription windows. Ask the same local
    // app-server for the login type, without a forced refresh or storing identity.
    input.write_all(b"{\"method\":\"initialized\"}\n{\"id\":2,\"method\":\"account/read\",\"params\":{\"refreshToken\":false}}\n").await.ok()?;
    let account = tokio::time::timeout(Duration::from_secs(2), rpc_result(&mut lines, 2))
        .await
        .ok()
        .flatten();
    if account
        .as_ref()
        .and_then(|v| v.get("account"))
        .is_some_and(Value::is_null)
    {
        return Some(Quota {
            signed_out: true,
            checked: now(),
            ..Quota::default()
        });
    }
    let account = account.as_ref().and_then(account_plan);
    if account == Some("OpenAI API") {
        return Some(Quota {
            mode: Some("api"),
            plan: account,
            checked: now(),
            ..Quota::default()
        });
    }
    input
        .write_all(b"{\"id\":3,\"method\":\"account/rateLimits/read\",\"params\":{}}\n")
        .await
        .ok()?;
    let mut quota = parse(&rpc_result(&mut lines, 3).await?, now());
    if quota.plan.is_none() && quota.mode.is_none() {
        quota.plan = account;
        quota.mode = account.and_then(crate::usage_parser::plan_mode);
    }
    Some(quota)
}

async fn rpc_result(
    lines: &mut tokio::io::Lines<impl tokio::io::AsyncBufRead + Unpin>,
    id: u64,
) -> Option<Value> {
    while let Some(line) = lines.next_line().await.ok()? {
        let Ok(mut msg) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        if msg["id"].as_u64() == Some(id) {
            return Some(msg["result"].take());
        }
    }
    None
}

fn account_plan(result: &Value) -> Option<&'static str> {
    let account = &result["account"];
    match account["type"].as_str()? {
        "apiKey" => Some("OpenAI API"),
        "chatgpt" => crate::usage_parser::codex_plan(account["planType"].as_str()?),
        _ => None,
    }
}

pub fn initial() -> Quota {
    if !sources::quota_allowed() {
        return Quota::default();
    }
    let mut quota = Quota {
        installed: Some(local::discover(sources::local_allowed()).agents),
        routes: crate::local_channels::detect(),
        ..Quota::default()
    };
    cache::reconcile(&mut quota);
    quota
}

pub(crate) fn clear_cache() {
    cache::clear();
}

fn preview_codex(current: &mut Quota, codex: &Quota) -> bool {
    let changed = codex.signed_out
        || codex.mode == Some("api")
        || (current.cached && codex.plan.is_some() && codex.plan != current.plan);
    if current.checked != 0 || (codex.windows.is_empty() && !changed) {
        return false;
    }
    current.cached = false;
    current.signed_out = codex.signed_out;
    current.mode = codex.mode;
    current.plan = codex.plan;
    current.windows.clone_from(&codex.windows);
    current.codex_checked = Some(codex.checked);
    true
}

pub async fn refresh(progress: Option<&tokio::sync::watch::Sender<Quota>>) -> Quota {
    // The shared poller drops this future on preference changes. Its CLI
    // children all use kill_on_drop, so they cannot outlive a revoked read.
    if !sources::quota_allowed() {
        return Quota::default();
    }
    let mut detected = local::discover(sources::local_allowed());
    if !sources::quota_allowed() {
        return Quota::default();
    }
    let timeout = Duration::from_secs(15);
    let (codex, plan, code) = tokio::join!(
        async {
            let result = tokio::time::timeout(timeout, read_limits())
                .await
                .ok()
                .flatten();
            if let (Some(tx), Some(codex)) = (progress, result.as_ref()) {
                tx.send_if_modified(|current| {
                    sources::quota_allowed() && preview_codex(current, codex)
                });
            }
            result
        },
        tokio::time::timeout(timeout, async {
            match detected.mmx.as_deref() {
                Some(path) => minimax::read(path).await,
                None => vec![],
            }
        }),
        // The MiniMax client has a 55s shared network budget plus Node startup.
        tokio::time::timeout(MCODE_TIMEOUT, async {
            match detected.mcode.as_deref() {
                Some(path) => mcode::read(path).await,
                None => Err(mcode::Issue::Client),
            }
        }),
    );
    if let Some(minimax) = detected.agents.iter_mut().find(|a| a.id == "minimax") {
        match code.unwrap_or(Err(mcode::Issue::Network)) {
            Ok(reading) => {
                minimax.plan = reading.plan;
                minimax.region = reading.region;
                minimax.windows = reading.windows;
                minimax.issue = reading.issue;
            }
            Err(issue) => minimax.issue = Some(issue),
        }
    }
    if let Some(mmx) = detected.agents.iter_mut().find(|a| a.id == "mmx") {
        mmx.windows = plan.unwrap_or_default();
    }
    if !sources::quota_allowed() {
        return Quota::default();
    }
    let mut quota = codex.unwrap_or_default();
    quota.routes = crate::local_channels::detect();
    quota.checked = now();
    quota.installed = Some(detected.agents);
    cache::reconcile(&mut quota);
    quota
}

#[tauri::command]
pub async fn refresh_local_quota(
    state: tauri::State<'_, tokio::sync::watch::Receiver<Quota>>,
    wake: tauri::State<'_, std::sync::Arc<tokio::sync::Notify>>,
) -> Result<(), ()> {
    let mut changes = sources::subscribe();
    if !sources::quota_allowed() {
        return Err(());
    }
    let mut updates = state.inner().clone();
    updates.borrow_and_update();
    wake.notify_one();
    // Include the poller's five-second cooldown and IPC delivery time.
    tokio::time::timeout(MCODE_TIMEOUT + Duration::from_secs(7), async {
        loop {
            tokio::select! {
                biased;
                _ = changes.changed() => return Err(()),
                result = updates.changed() => result.map_err(|_| ())?,
            }
            if !sources::quota_allowed() {
                return Err(());
            }
            if updates.borrow_and_update().checked > 0 {
                return Ok(());
            }
        }
    })
    .await
    .map_err(|_| ())?
}

#[tauri::command]
pub fn get_local_channels(state: tauri::State<'_, tokio::sync::watch::Receiver<Quota>>) -> Value {
    let empty = || json!({"channels": [], "codexMode": null, "quota": Quota::default()});
    let changes = sources::subscribe();
    if !sources::quota_allowed() {
        return empty();
    }
    let quota = state.borrow().clone();
    let channels = crate::local_channels::detect();
    if changes.has_changed().unwrap_or(true) || !sources::quota_allowed() {
        return empty();
    }
    json!({
        "channels": channels,
        "codexMode": quota.mode,
        "quota": quota,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_reports_normalized_plan_and_numeric_limits() {
        let data = json!({"rateLimits":{"planType":"plus","unused":"private"}});
        let q = parse(&data, 100);
        assert_eq!(q.mode, Some("subscription"));
        assert_eq!(
            json!(q),
            json!({"checked":100,"plan":"ChatGPT Plus","windows":[]})
        );
        let unknown = parse(&json!({"rateLimits":{"planType":"private"}}), 100);
        assert_eq!(json!(unknown), json!({"checked":100,"windows":[]}));
    }

    #[test]
    fn codex_uses_its_own_windows_and_account_plan_only() {
        let mut data = json!({
            "rateLimits":{"planType":"pro","primary":{"windowDurationMins":300,"usedPercent":25}},
            "rateLimitsByLimitId":{"codex":{"primary":{"windowDurationMins":10080,"usedPercent":75}}}
        });
        let q = parse(&data, 100);
        assert_eq!(q.plan, Some("ChatGPT Pro"));
        assert_eq!(q.mode, Some("subscription"));
        assert_eq!(q.windows.len(), 1);
        assert_eq!((q.windows[0].minutes, q.windows[0].remaining), (10080, 25));
        data["rateLimitsByLimitId"]["codex"]["planType"] = json!("free");
        let free = parse(&data, 100);
        assert_eq!(free.plan, Some("ChatGPT Free"));
        assert_ne!(free.mode, Some("subscription"));
        data["rateLimits"] = json!({"limitId":"another","planType":"pro"});
        data["rateLimitsByLimitId"] = Value::Null;
        assert!(parse(&data, 100).plan.is_none());
    }

    #[test]
    fn account_type_works_without_subscription_limits_or_identity() {
        let login = json!({"account":{"type":"apiKey"}});
        assert_eq!(account_plan(&login), Some("OpenAI API"));
        let login = json!({"account":{"type":"chatgpt","planType":"plus","email":"ignored"}});
        assert_eq!(account_plan(&login), Some("ChatGPT Plus"));
        assert_eq!(account_plan(&json!({"account":null})), None);
        let mut initial = Quota::default();
        let api = parse(&json!({"rateLimits":{"planType":"api"}}), 100);
        assert!(preview_codex(&mut initial, &api));
        assert_eq!(initial.mode, Some("api"));
        assert_eq!(initial.checked, 0);
    }

    #[test]
    fn preview_is_codex_only_and_never_replaces_a_finished_reading() {
        let q = parse(
            &json!({"rateLimits":{"planType":"pro","primary":{"windowDurationMins":10080,"usedPercent":75}}}),
            100,
        );
        let mut cold = Quota::default();
        assert!(preview_codex(&mut cold, &q));
        assert_eq!(json!(cold)["codexChecked"], 100);
        assert_eq!(cold.checked, 0);
        assert_eq!(cold.windows[0].remaining, 25);
        let mut complete = parse(&json!({"rateLimits":{"planType":"plus"}}), 95);
        assert!(!preview_codex(&mut complete, &q));
        assert_eq!(complete.plan, Some("ChatGPT Plus"));
        assert!(complete.windows.is_empty());
    }

    #[test]
    fn handles_week_only_and_expired_windows() {
        let data = json!({"rateLimits":{"primary":{"windowDurationMins":10080,"usedPercent":38,"resetsAt":200},"secondary":null}});
        let quota = parse(&data, 100);
        assert_eq!(quota.windows.len(), 1);
        assert_eq!(quota.windows[0].minutes, 10080);
        assert_eq!(quota.windows[0].remaining, 62);
        assert!(parse(&data, 200).windows.is_empty());
        assert!(parse(&Value::Null, 100).windows.is_empty());
    }
    #[test]
    fn supports_both_windows_and_rejects_missing_measurements() {
        let mut data = json!({"rateLimitsByLimitId":{"codex":{"primary":{"windowDurationMins":300,"usedPercent":100},"secondary":{"windowDurationMins":10080,"usedPercent":0}}}});
        let q = parse(&data, 100);
        assert_eq!(q.windows.len(), 2);
        assert_eq!(q.windows[0].remaining, 0);
        assert_eq!(q.windows[1].remaining, 100);
        data["rateLimitsByLimitId"]["codex"]["primary"]["usedPercent"] = Value::Null;
        assert_eq!(parse(&data, 100).windows.len(), 1);
    }
    #[tokio::test]
    #[ignore = "requires a local signed-in Codex CLI"]
    async fn live_windows() {
        let quota = refresh(None).await;
        println!("Codex {:?} {}", quota.plan, json!(quota.windows));
        assert!(!quota.windows.is_empty());
    }
}
