// Only normalized plan labels, masked account hints and measurements leave the readers.
mod accounts;
mod cache;
pub(crate) mod claude;
mod credits;
use credits::CreditUsage;
mod local;
mod mcode;
mod minimax;
use crate::local_usage::sources;
pub(crate) use local::command_paths;
use serde::Serialize;
use serde_json::{json, Value};
use std::{
    collections::BTreeMap,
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

// The count is authoritative. The optional detail list can be incomplete.
// Keep only a known upcoming expiry, never voucher IDs or provider text.
#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct ResetCredits {
    available_count: u32,
    #[serde(skip_serializing_if = "Option::is_none")]
    next_expiry: Option<u64>,
}

impl ResetCredits {
    fn parse(value: &Value, now: u64) -> Option<Self> {
        let available_count = u32::try_from(value["availableCount"].as_u64()?).ok()?;
        let next_expiry = value["credits"]
            .as_array()
            .into_iter()
            .flatten()
            .filter(|row| available_count > 0 && row["status"] == "available")
            .filter_map(|row| row["expiresAt"].as_u64())
            .filter(|&expiry| expiry > now && expiry <= 253_402_300_799)
            .min();
        Some(Self {
            available_count,
            next_expiry,
        })
    }
}

#[derive(Clone, Default, Serialize)]
pub struct Quota {
    #[serde(skip)]
    identities: BTreeMap<&'static str, accounts::Identity>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub(crate) accounts: Vec<accounts::Account>,
    // The main window needs these to partition logs. Do not stream them to the island.
    #[serde(skip)]
    account_periods: Vec<accounts::Period>,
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
    // Distinguish a successful response without a credit cap from a failed poll.
    #[serde(skip)]
    codex_reported: bool,
    #[serde(rename = "creditUsage", skip_serializing_if = "Option::is_none")]
    credit_usage: Option<CreditUsage>,
    // Only the completed poll carries this. Never copy it to a preview or account cache.
    #[serde(rename = "resetCredits", skip_serializing_if = "Option::is_none")]
    reset_credits: Option<ResetCredits>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    cached: bool,
    #[serde(rename = "signedOut", skip_serializing_if = "std::ops::Not::not")]
    signed_out: bool,
    windows: Vec<Window>,
    #[serde(skip_serializing_if = "Option::is_none")]
    installed: Option<Vec<local::Agent>>,
}

impl Quota {
    // A cached reading is still useful to display, but must never be used to
    // assign previously unobserved calls to a present-day login.
    pub(crate) fn active_minimax(&self, now: u64) -> Option<usize> {
        let fresh = |at| at > 0 && at <= now && now - at <= 240;
        let mut accounts = self.accounts.iter().filter(|a| a.id == "minimax");
        let number = if let Some(a) = accounts.next() {
            (a.current
                && !a.cached
                && !a.multiple
                && fresh(a.checked)
                && accounts.next().is_none()
                && a.expires_at.is_none_or(|end| end > now))
            .then_some(a.number)?
        } else {
            let mut agents = self
                .installed
                .as_ref()?
                .iter()
                .filter(|a| a.id == "minimax");
            let a = agents.next()?;
            (!a.cached
                && fresh(a.checked.unwrap_or(self.checked))
                && a.issue.is_none()
                && agents.next().is_none()
                && a.expires_at.is_none_or(|end| end > now))
            .then_some(0)?
        };
        self.account_periods
            .iter()
            .all(|p| p.id != "minimax" || p.number == number)
            .then_some(number)
    }

    pub(crate) fn account_at(&self, id: &str, at: u64) -> Option<usize> {
        // The cache appends each provider's observations in time order.
        let i = self
            .account_periods
            .partition_point(|p| (p.id.as_str(), p.start) <= (id, at));
        let period = self.account_periods.get(i.checked_sub(1)?)?;
        (period.id == id && at <= period.end).then_some(period.number)
    }

    #[cfg(test)]
    pub(crate) fn test_subscription(
        id: &'static str,
        tier: &'static str,
        windows: Vec<Window>,
        checked: u64,
    ) -> Self {
        if id == "codex" {
            return Self {
                plan: Some(tier),
                checked,
                windows,
                ..Self::default()
            };
        }
        let mut agent = local::Agent::new(id, id);
        agent.plan = Some(tier.into());
        agent.windows = windows;
        Self {
            checked,
            installed: Some(vec![agent]),
            ..Self::default()
        }
    }

    #[cfg(test)]
    pub(crate) fn test_logins(
        id: &'static str,
        tier: &'static str,
        samples: &[(u64, u64, Vec<Window>)],
    ) -> Self {
        let mut cache = cache::Cache::default();
        let mut quota = Self::default();
        for (identity, checked, windows) in samples {
            quota = Self::test_subscription(id, tier, windows.clone(), *checked);
            quota.identities.insert(id, (*identity).into());
            cache.merge(&mut quota, *checked);
        }
        quota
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
        mode: plan_type.and_then(crate::usage_parser::plan_mode),
        plan: plan_type.and_then(crate::usage_parser::codex_plan),
        checked: now,
        codex_reported: limits.is_object(),
        credit_usage: CreditUsage::parse(limits, now),
        reset_credits: ResetCredits::parse(&result["rateLimitResetCredits"], now),
        windows,
        ..Quota::default()
    }
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs()
}

// Only use the profile returned by the already authorized local client.
// A plan name, reset time or API credential is never an account identifier.
fn codex_identity(result: &Value) -> Option<accounts::Identity> {
    let account = &result["account"];
    if account["type"] != "chatgpt" {
        return None;
    }
    let email = crate::usage_parser::label(&account["email"])?;
    let (local, domain) = email.split_once('@')?;
    if local.is_empty() || domain.is_empty() || email.contains(['*', '…']) {
        return None;
    }
    let fingerprint = crate::usage_parser::fingerprint(("codex", email.to_lowercase()));
    // A +tag does not make a short username safe to display in full.
    let username = local.split_once('+').map_or(local, |(base, _)| base);
    let hint = format!("{}***", username.chars().take(3).collect::<String>());
    let safe = username.chars().nth(3).is_some()
        && !username.contains("..")
        && local
            .chars()
            .all(|c| c.is_alphanumeric() || "._-+".contains(c))
        && domain
            .chars()
            .all(|c| c.is_alphanumeric() || ".-".contains(c))
        && accounts::safe_mask(&hint);
    Some(accounts::Identity {
        fingerprint,
        masked_name: safe.then_some(hint),
    })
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
    let identity = account.as_ref().and_then(codex_identity);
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
    let mut quota = parse(&rpc_result(&mut lines, 3).await.unwrap_or_default(), now());
    if let Some(identity) = identity {
        quota.identities.insert("codex", identity);
    }
    if quota.plan.is_none()
        && matches!(quota.mode, None | Some("subscription"))
        && account.is_some()
    {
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
    cache::reconcile(&mut quota, &[]);
    quota
}

pub(crate) fn clear_cache() {
    cache::clear();
    claude::clear();
}

fn preview_codex(current: &mut Quota, codex: &Quota) -> bool {
    let changed = codex.signed_out
        || codex.mode == Some("api")
        || (current.cached && codex.plan.is_some() && codex.plan != current.plan);
    if current.checked != 0
        || (codex.windows.is_empty() && codex.credit_usage.is_none() && !changed)
    {
        return false;
    }
    current.identities.clone_from(&codex.identities);
    current.cached = false;
    current.signed_out = codex.signed_out;
    current.mode = codex.mode;
    current.plan = codex.plan;
    current.windows.clone_from(&codex.windows);
    current.credit_usage = codex.credit_usage;
    current.codex_reported = codex.codex_reported;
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
                    if !sources::quota_allowed() || !preview_codex(current, codex) {
                        return false;
                    }
                    // Give the early frame the same account number and history
                    // key as the full reading, without updating other clients.
                    if !current.identities.is_empty()
                        || current.accounts.iter().any(|a| a.id == "codex")
                    {
                        cache::reconcile(current, &[]);
                    }
                    true
                });
            }
            result
        },
        tokio::time::timeout(timeout, async {
            match detected.mmx.as_deref() {
                Some(path) => minimax::read(path).await,
                None => Default::default(),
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
    let mut quota = codex.unwrap_or_default();
    if let Some(minimax) = detected.agents.iter_mut().find(|a| a.id == "minimax") {
        match code.unwrap_or(Err(mcode::Issue::Network)) {
            Ok(reading) => {
                if let Some(identity) = reading.identity {
                    quota.identities.insert("minimax", identity);
                }
                minimax.plan = reading.plan;
                minimax.expires_at = reading.expires_at;
                minimax.region = reading.region;
                minimax.windows = reading.windows;
                minimax.credit_usage = reading.credit_usage;
                minimax.issue = reading.issue;
            }
            Err(issue) => minimax.issue = Some(issue),
        }
    }
    if let Some(mmx) = detected.agents.iter_mut().find(|a| a.id == "mmx") {
        let (identity, windows) = plan.unwrap_or_default();
        if let Some(identity) = identity {
            quota.identities.insert("mmx", identity.into());
        }
        mmx.windows = windows;
    }
    if !sources::quota_allowed() {
        return Quota::default();
    }
    if quota.checked > 0 {
        quota.codex_checked = Some(quota.checked);
    }
    quota.routes = crate::local_channels::detect();
    quota.checked = now();
    quota.installed = Some(detected.agents);
    claude::attach(&mut quota);
    let prior = progress
        .map(|tx| tx.borrow().accounts.clone())
        .unwrap_or_default();
    cache::reconcile(&mut quota, &prior);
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
    let mut result = json!({
        "channels": channels,
        "codexMode": quota.mode,
        "quota": quota,
    });
    if !quota.account_periods.is_empty() {
        result["quota"]["accountPeriods"] = json!(quota.account_periods);
    }
    result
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
        assert_eq!(q.plan, Some("ChatGPT Pro 200"));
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
    fn codex_reset_credits_use_the_count_and_only_known_available_expiries() {
        let data = json!({
            "rateLimits": {"primary": {"windowDurationMins":300,"usedPercent":78}},
            "rateLimitResetCredits": {"availableCount":10,"credits":[
                {"status":"available","expiresAt":400,"id":"private","title":"private"},
                {"status":"used","expiresAt":110},
                {"status":"available","expiresAt":100},
                {"status":"available","expiresAt":null},
                {"status":"available","expiresAt":200,"description":"private"}
            ]}
        });
        let mut quota = parse(&data, 100);
        assert_eq!(
            json!(quota),
            json!({
                "checked":100,"windows":[{"minutes":300,"remaining":22,"reset":null}],
                "resetCredits":{"availableCount":10,"nextExpiry":200}
            })
        );
        let mut cold = Quota::default();
        assert!(preview_codex(&mut cold, &quota));
        assert!(cold.reset_credits.is_none());
        quota.identities.insert("codex", 1.into());
        let mut cache = cache::Cache::default();
        cache.merge(&mut quota, 100);
        assert!(!json!(cache).to_string().contains("resetCredits"));
    }

    #[test]
    fn codex_unknown_reset_credits_are_distinct_from_zero_or_missing_details() {
        let read = |credits| {
            let input = json!({"rateLimitResetCredits":credits});
            json!(parse(&input, 100)).get("resetCredits").cloned()
        };
        for count in [
            Value::Null,
            json!(-1),
            json!("1"),
            json!(1.5),
            json!(u64::MAX),
        ] {
            assert_eq!(read(json!({"availableCount":count})), None);
        }
        assert_eq!(read(Value::Null), None);
        assert_eq!(
            read(json!({"availableCount":0,"credits":[{"status":"available","expiresAt":300}]})),
            Some(json!({"availableCount":0}))
        );
        for details in [
            Value::Null,
            json!([]),
            json!([{"expiresAt":150},{"status":"available","expiresAt":1700000000000_u64}]),
        ] {
            assert_eq!(
                read(json!({"availableCount":2,"credits":details})),
                Some(json!({"availableCount":2}))
            );
        }
    }

    #[test]
    fn codex_credits_use_only_the_codex_individual_spend_counter() {
        let read = |limit| {
            let input = json!({
                "rateLimits":{"limitId":"other","individualLimit":{"used":"800"}},
                "rateLimitsByLimitId":{"codex":{
                    "primary":{"windowDurationMins":300,"usedPercent":22},
                    "credits":{"balance":"1234"},
                    "individualLimit":limit
                }}
            });
            let quota = parse(&input, 100);
            assert_eq!(quota.windows[0].remaining, 78);
            json!(quota).get("creditUsage").cloned()
        };
        assert_eq!(
            read(json!({"unit":"credit","used":"12.5","resetsAt":400,"limit":"unlimited"})),
            Some(json!({"used":12.5,"resetsAt":400})),
        );
        assert_eq!(read(json!({"used":"0"})), Some(json!({"used":0.0})));
        for invalid in [
            Value::Null,
            json!({"used":"2","unit":"usd"}),
            json!({"used":"2","unit":null}),
            json!({"used":"2","unit":"tokens"}),
            json!({"used":"-1"}),
            json!({"used":"NaN"}),
            json!({"used":"2e6"}),
            json!({"used":"1000000000000000000"}),
            json!({"used":"4","resetsAt":100}),
            json!({"used":"4","resetsAt":1700000000000_u64}),
        ] {
            assert_eq!(read(invalid), None);
        }
        let simple = parse(
            &json!({"rateLimits":{"individualLimit":{"used":"3.25","resetsAt":500}}}),
            100,
        );
        let mut cold = Quota::default();
        assert!(preview_codex(&mut cold, &simple));
        assert_eq!(json!(cold)["creditUsage"]["used"], 3.25);
    }

    #[test]
    fn codex_account_and_limits_return_the_same_numbered_tier() {
        for (id, label) in [
            ("proLite", "ChatGPT Pro 100"),
            ("pro", "ChatGPT Pro 200"),
            ("proMax", "ChatGPT Pro 500"),
        ] {
            let login = json!({"account":{"type":"chatgpt","planType":id}});
            assert_eq!(account_plan(&login), Some(label));
            let quota = parse(
                &json!({"rateLimitsByLimitId":{"codex":{"planType":id}}}),
                10,
            );
            assert_eq!(quota.plan, Some(label));
            assert_eq!(quota.mode, Some("subscription"));
        }
    }

    #[test]
    fn only_safe_local_prefixes_are_visible() {
        let hint = |email| {
            codex_identity(&json!({"account": {
                "type":"chatgpt", "email":email
            }}))
            .and_then(|id| id.masked_name)
        };
        assert_eq!(hint("Alice+tag@example.com").as_deref(), Some("Ali***"));
        assert_eq!(hint("测试名字@example.com").as_deref(), Some("测试名***"));
        for email in [
            "abc@example.com",
            "abc+long@example.com",
            "1234567@example.com",
            "Ali***@example.com",
            "foo…@example.com",
            "bad name@example.com",
            "name@example.com@another.com",
        ] {
            assert_eq!(hint(email), None);
        }
    }

    #[test]
    fn profile_identity_ignores_case_tier_and_credentials() {
        let read = |email, plan| {
            codex_identity(&json!({"account": {
                "type":"chatgpt","email":email,"planType":plan
            }}))
            .map(|profile| profile.fingerprint)
        };
        let first = read("First@example.test", "pro");
        assert!(first.is_some());
        assert_eq!(first, read(" first@example.test ", "plus"));
        assert_ne!(first, read("second@example.test", "pro"));
        assert!(read("f***@example.test", "pro").is_none());
        assert!(
            codex_identity(&json!({"account":{"type":"apiKey","email":"First@example.test"}}))
                .is_none()
        );
        assert!(codex_identity(&json!({"account":{"type":"chatgpt","planType":"pro"}})).is_none());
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
