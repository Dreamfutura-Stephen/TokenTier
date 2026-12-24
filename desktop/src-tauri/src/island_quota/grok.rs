//! Grok Build remaining quota comes from the signed-in CLI. Never read auth files.
use super::{mcode::Issue, Window};
use serde_json::Value;
use std::{path::Path, process::Stdio};
use tokio::process::Command;

pub(super) struct Reading {
    pub plan: Option<String>,
    pub windows: Vec<Window>,
    pub issue: Option<Issue>,
}

pub(super) async fn read(path: &Path) -> Reading {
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
    parse(&root, super::now())
}

fn parse(root: &Value, now: u64) -> Reading {
    if root["status"] != "ok" {
        return fail(Issue::Failed);
    }
    let plan = crate::usage_parser::label(&root["plan"]);
    let Some(window) = window(root, now) else {
        return Reading {
            plan,
            windows: vec![],
            issue: Some(Issue::NoLimit),
        };
    };
    Reading {
        plan,
        windows: vec![window],
        issue: None,
    }
}

fn window(root: &Value, now: u64) -> Option<Window> {
    let used = root["usedPercent"]
        .as_f64()
        .or_else(|| root["usedPercent"].as_u64().map(|n| n as f64))?;
    if !(0.0..=100.0).contains(&used) {
        return None;
    }
    let minutes = match root["period"].as_str().unwrap_or("weekly") {
        "weekly" => 10080,
        "monthly" => 43200,
        "daily" => 1440,
        _ => return None,
    };
    let reset = crate::usage_parser::timestamp(&root["resetsAt"]);
    if reset.is_some_and(|reset| reset <= now) {
        return None;
    }
    Some(Window {
        minutes,
        remaining: (100.0 - used).round() as u64,
        reset,
    })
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
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn maps_weekly_used_percent_to_remaining_without_private_fields() {
        let reading = parse(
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
    fn rejects_expired_or_out_of_range_readings() {
        assert!(parse(
            &json!({"status":"ok","period":"weekly","usedPercent":140,"resetsAt":"2026-08-10T00:00:00Z"}),
            1_700_000_000
        )
        .windows
        .is_empty());
        assert!(parse(
            &json!({"status":"ok","period":"weekly","usedPercent":10,"resetsAt":"2020-01-01T00:00:00Z"}),
            1_700_000_000
        )
        .windows
        .is_empty());
    }
}
