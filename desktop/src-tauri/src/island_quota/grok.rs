//! Grok Build remaining quota comes from the signed-in CLI or its billing log.
//! Never read auth files, conversation bodies, or credential stores.
use super::{mcode::Issue, Window};
use serde_json::Value;
use std::{
    fs::File,
    io::{BufRead, BufReader, Seek, SeekFrom},
    path::{Path, PathBuf},
    process::Stdio,
    time::Duration,
};
use tokio::process::Command;

const LOG_TAIL: u64 = 2 * 1024 * 1024;
const CLI_TIMEOUT: Duration = Duration::from_secs(10);

pub(super) struct Reading {
    pub plan: Option<String>,
    pub windows: Vec<Window>,
    pub issue: Option<Issue>,
    pub checked: Option<u64>,
    pub cached: bool,
}

pub(super) async fn read(path: Option<&Path>) -> Reading {
    let live = match path {
        Some(path) => Some(
            match tokio::time::timeout(CLI_TIMEOUT, read_cli(path)).await {
                Ok(reading) => reading,
                Err(_) => fail(Issue::Network),
            },
        ),
        None => None,
    };
    if live.as_ref().is_some_and(|reading| !reading.windows.is_empty()) {
        return live.unwrap();
    }
    if let Some(logged) = read_logs(super::now()) {
        return logged;
    }
    live.unwrap_or_else(|| fail(Issue::Client))
}

async fn read_cli(path: &Path) -> Reading {
    let Ok(search_path) = std::env::join_paths(super::local::command_paths()) else {
        return fail(Issue::Client);
    };
    let Ok(child) = Command::new(path)
        .env("PATH", search_path)
        .env("GROK_DISABLE_AUTOUPDATER", "1")
        .args(["usage", "--json"])
        .current_dir("/")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
    else {
        return fail(Issue::Client);
    };
    let Ok(output) = child.wait_with_output().await else {
        return fail(Issue::Failed);
    };
    if output.stdout.len() > 64 * 1024 {
        return fail(Issue::Failed);
    }
    if !output.status.success() {
        let err = String::from_utf8_lossy(&output.stderr);
        return fail(if signed_out(&err) {
            Issue::Login
        } else {
            Issue::Failed
        });
    }
    let Ok(root) = serde_json::from_slice::<Value>(&output.stdout) else {
        return fail(Issue::Failed);
    };
    parse_usage(&root, super::now())
}

fn parse_usage(root: &Value, now: u64) -> Reading {
    // Older CLIs treat `usage` as a session dump. That is token accounting, not remaining quota.
    if root.get("sessionId").is_some() || root.get("turns").is_some() {
        return fail(Issue::Failed);
    }
    if root["status"] != "ok" {
        return fail(Issue::Failed);
    }
    let plan = crate::usage_parser::label(&root["plan"]);
    let Some(window) = usage_window(root, now) else {
        return Reading {
            plan,
            windows: vec![],
            issue: Some(Issue::NoLimit),
            checked: Some(now),
            cached: false,
        };
    };
    Reading {
        plan,
        windows: vec![window],
        issue: None,
        checked: Some(now),
        cached: false,
    }
}

fn usage_window(root: &Value, now: u64) -> Option<Window> {
    let used = percent(&root["usedPercent"])?;
    let minutes = period_minutes(root["period"].as_str().unwrap_or("weekly"))?;
    finish_window(
        minutes,
        used,
        crate::usage_parser::timestamp(&root["resetsAt"]),
        now,
    )
}

fn read_logs(now: u64) -> Option<Reading> {
    let dir = grok_home()?.join("logs");
    let mut files: Vec<PathBuf> = std::fs::read_dir(&dir)
        .ok()?
        .flatten()
        .map(|entry| entry.path())
        .filter(|path| {
            path.file_name()
                .and_then(|name| name.to_str())
                .is_some_and(|name| name.starts_with("unified") && name.contains(".jsonl"))
        })
        .collect();
    files.sort_by_key(|path| path.metadata().and_then(|meta| meta.modified()).ok());
    let mut latest: Option<Reading> = None;
    for path in files {
        if let Some(reading) = read_log_file(&path, now) {
            if latest
                .as_ref()
                .and_then(|current| current.checked)
                .unwrap_or(0)
                <= reading.checked.unwrap_or(0)
            {
                latest = Some(reading);
            }
        }
    }
    latest
}

fn read_log_file(path: &Path, now: u64) -> Option<Reading> {
    let mut file = File::open(path).ok()?;
    let len = file.metadata().ok()?.len();
    let start = len.saturating_sub(LOG_TAIL);
    file.seek(SeekFrom::Start(start)).ok()?;
    let mut reader = BufReader::new(file);
    if start > 0 {
        let mut skip = Vec::new();
        reader.read_until(b'\n', &mut skip).ok()?;
    }
    let mut latest = None;
    for line in reader.lines().map_while(Result::ok) {
        if let Some(reading) = parse_log_line(&line, now) {
            latest = Some(reading);
        }
    }
    latest
}

fn parse_log_line(line: &str, now: u64) -> Option<Reading> {
    let row: Value = serde_json::from_str(line).ok()?;
    let msg = row["msg"]
        .as_str()
        .or_else(|| row["message"].as_str())
        .unwrap_or("");
    let ctx = row.get("ctx").unwrap_or(&row);
    let config = ctx.get("config").unwrap_or(ctx);
    let billing = msg.contains("billing: fetched credits config")
        || config.get("creditUsagePercent").is_some()
        || config.get("currentPeriod").is_some()
        || config.get("monthlyLimit").is_some()
        || config.get("billingPeriodEnd").is_some();
    if !billing {
        return None;
    }
    let used = used_percent(config)?;
    let period = config.get("currentPeriod");
    let kind = period
        .and_then(|period| period["type"].as_str())
        .unwrap_or("");
    let minutes = if kind.contains("MONTHLY") || (kind.is_empty() && period.is_none()) {
        43200
    } else if kind.contains("DAILY") {
        1440
    } else {
        10080
    };
    let reset = period
        .and_then(|period| crate::usage_parser::timestamp(&period["end"]))
        .or_else(|| crate::usage_parser::timestamp(&config["billingPeriodEnd"]));
    let window = finish_window(minutes, used, reset, now)?;
    let checked = crate::usage_parser::timestamp(&row["ts"])
        .or_else(|| crate::usage_parser::timestamp(&row["timestamp"]))
        .unwrap_or(now);
    Some(Reading {
        plan: crate::usage_parser::label(&ctx["subscriptionTier"])
            .or_else(|| crate::usage_parser::label(&row["subscriptionTier"])),
        windows: vec![window],
        issue: None,
        checked: Some(checked),
        cached: now.saturating_sub(checked) > 240,
    })
}

fn used_percent(config: &Value) -> Option<f64> {
    if let Some(value) = config.get("creditUsagePercent") {
        return percent(value);
    }
    if let Some(limit) = cents(&config["monthlyLimit"]) {
        if limit > 0 {
            let used = cents(&config["used"]).unwrap_or(0);
            return Some((used as f64) * 100.0 / (limit as f64));
        }
    }
    // proto3 JSON omits a zero used-percent when the period is present.
    if config.get("currentPeriod").is_some() || config.get("billingPeriodEnd").is_some() {
        Some(0.0)
    } else {
        None
    }
}

fn cents(value: &Value) -> Option<i64> {
    if value.is_null() {
        return None;
    }
    if value.as_object().is_some_and(|object| object.is_empty()) {
        return Some(0);
    }
    value
        .get("val")
        .and_then(Value::as_i64)
        .or_else(|| value.as_i64())
        .or_else(|| value.as_u64().map(|n| n as i64))
}

fn period_minutes(period: &str) -> Option<u64> {
    Some(match period {
        "weekly" | "" => 10080,
        "monthly" => 43200,
        "daily" => 1440,
        other if other.contains("WEEKLY") => 10080,
        other if other.contains("MONTHLY") => 43200,
        other if other.contains("DAILY") => 1440,
        _ => return None,
    })
}

fn finish_window(minutes: u64, used: f64, reset: Option<u64>, now: u64) -> Option<Window> {
    if !(0.0..=100.0).contains(&used) {
        return None;
    }
    if reset.is_some_and(|reset| reset <= now) {
        return None;
    }
    Some(Window {
        minutes,
        remaining: (100.0 - used).round() as u64,
        reset,
    })
}

fn percent(value: &Value) -> Option<f64> {
    value
        .as_f64()
        .or_else(|| value.as_u64().map(|n| n as f64))
        .or_else(|| value.as_i64().map(|n| n as f64))
        .filter(|n| (0.0..=100.0).contains(n))
}

fn grok_home() -> Option<PathBuf> {
    std::env::var_os("GROK_HOME")
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .or_else(|| crate::home_dir_path().ok().map(|home| home.join(".grok")))
}

fn signed_out(stderr: &str) -> bool {
    let text = stderr.to_ascii_lowercase();
    text.contains("not signed in") || text.contains("grok login") || text.contains("sign in")
}

fn fail(issue: Issue) -> Reading {
    Reading {
        plan: None,
        windows: vec![],
        issue: Some(issue),
        checked: None,
        cached: false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::io::Write;

    #[test]
    fn maps_weekly_used_percent_to_remaining_without_private_fields() {
        let reading = parse_usage(
            &json!({
                "status": "ok",
                "plan": "Premium",
                "period": "weekly",
                "usedPercent": 42.5,
                "resetsAt": "2026-08-10T00:00:00Z",
                "payAsYouGo": {"mode": "unlimited", "usedCents": 9},
                "token": "secret"
            }),
            1_700_000_000,
        );
        assert_eq!(reading.plan.as_deref(), Some("Premium"));
        assert_eq!(reading.issue, None);
        assert_eq!(reading.windows.len(), 1);
        assert_eq!(reading.windows[0].minutes, 10080);
        assert_eq!(reading.windows[0].remaining, 58);
        assert_eq!(reading.windows[0].reset, Some(1_786_320_000));
        let encoded = serde_json::to_string(&reading.windows).unwrap();
        assert!(!encoded.contains("secret") && !encoded.contains("usedCents"));
    }

    #[test]
    fn treats_a_missing_period_as_the_weekly_pool() {
        let reading = parse_usage(
            &json!({
                "status": "ok",
                "plan": "Free",
                "period": null,
                "usedPercent": 10,
                "resetsAt": "2026-08-10T00:00:00Z"
            }),
            1_700_000_000,
        );
        assert_eq!(reading.windows[0].minutes, 10080);
        assert_eq!(reading.windows[0].remaining, 90);
    }

    #[test]
    fn rejects_session_usage_dumps_as_remaining_quota() {
        let reading = parse_usage(
            &json!({"sessionId":"sess-1","turns":[{"inputTokens":10}]}),
            1_700_000_000,
        );
        assert!(reading.windows.is_empty());
        assert_eq!(reading.issue, Some(Issue::Failed));
    }

    #[test]
    fn reads_billing_log_percent_and_treats_omitted_zero_as_unused() {
        let reading = parse_log_line(
            r#"{"ts":"2026-08-03T00:00:00Z","msg":"billing: fetched credits config","ctx":{"config":{"creditUsagePercent":42.5,"currentPeriod":{"type":"USAGE_PERIOD_TYPE_WEEKLY","end":"2026-08-10T00:00:00Z"},"prepaidBalance":{"val":9}},"subscriptionTier":"SuperGrok"}}"#,
            1_785_715_500,
        )
        .unwrap();
        assert_eq!(reading.plan.as_deref(), Some("SuperGrok"));
        assert_eq!(reading.windows[0].remaining, 58);
        assert_eq!(reading.windows[0].minutes, 10080);
        assert!(reading.cached);

        let zero = parse_log_line(
            r#"{"ts":1700000000,"msg":"billing: fetched credits config","ctx":{"config":{"currentPeriod":{"type":"USAGE_PERIOD_TYPE_WEEKLY","end":"2026-08-10T00:00:00Z"}},"subscriptionTier":"Free"}}"#,
            1_700_000_000,
        )
        .unwrap();
        assert_eq!(zero.windows[0].remaining, 100);
        assert!(!zero.cached);
    }

    #[test]
    fn reads_legacy_monthly_cents_from_a_billing_log() {
        let reading = parse_log_line(
            r#"{"ts":1700000000,"msg":"billing: fetched credits config","ctx":{"config":{"monthlyLimit":{"val":2000},"used":{"val":500},"billingPeriodEnd":"2026-08-10T00:00:00Z"},"subscriptionTier":"SuperGrok"}}"#,
            1_700_000_000,
        )
        .unwrap();
        assert_eq!(reading.windows[0].minutes, 43200);
        assert_eq!(reading.windows[0].remaining, 75);
    }

    #[test]
    fn reads_the_latest_billing_snapshot_from_a_log_file() {
        let dir = std::env::temp_dir().join(format!(
            "tt-grok-quota-{}-{}",
            std::process::id(),
            super::super::now()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let path = dir.join("unified.jsonl");
        let mut file = File::create(&path).unwrap();
        writeln!(
            file,
            r#"{{"ts":1700000000,"msg":"billing: fetched credits config","ctx":{{"config":{{"creditUsagePercent":10,"currentPeriod":{{"type":"USAGE_PERIOD_TYPE_WEEKLY","end":"2026-08-10T00:00:00Z"}}}},"subscriptionTier":"SuperGrok"}}}}"#
        )
        .unwrap();
        writeln!(file, r#"{{"msg":"session started","ctx":{{"token":"secret"}}}}"#).unwrap();
        writeln!(
            file,
            r#"{{"ts":1700000100,"msg":"billing: fetched credits config","ctx":{{"config":{{"creditUsagePercent":40,"currentPeriod":{{"type":"USAGE_PERIOD_TYPE_WEEKLY","end":"2026-08-10T00:00:00Z"}}}},"subscriptionTier":"SuperGrok"}}}}"#
        )
        .unwrap();
        let reading = read_log_file(&path, 1_700_000_200).unwrap();
        assert_eq!(reading.windows[0].remaining, 60);
        assert_eq!(reading.checked, Some(1_700_000_100));
        std::fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn rejects_expired_or_out_of_range_readings() {
        assert!(parse_usage(
            &json!({"status":"ok","period":"weekly","usedPercent":140,"resetsAt":"2026-08-10T00:00:00Z"}),
            1_700_000_000
        )
        .windows
        .is_empty());
        assert!(parse_usage(
            &json!({"status":"ok","period":"weekly","usedPercent":10,"resetsAt":"2020-01-01T00:00:00Z"}),
            1_700_000_000
        )
        .windows
        .is_empty());
        assert!(parse_log_line(
            r#"{"msg":"billing: fetched credits config","ctx":{"config":{"creditUsagePercent":10,"currentPeriod":{"end":"2020-01-01T00:00:00Z"}}}}"#,
            1_700_000_000
        )
        .is_none());
    }
}
