//! Only the official mmx CLI knows its account. MiniMax Code may use a different login.
use super::Window;
use serde_json::Value;
use std::{path::Path, process::Stdio};
use tokio::process::Command;

pub(super) async fn read(path: &Path) -> Vec<Window> {
    let Ok(search_path) = std::env::join_paths(super::local::command_paths()) else {
        return vec![];
    };
    let Ok(child) = Command::new(path)
        .env("PATH", search_path)
        .args(["quota", "show", "--output", "json", "--non-interactive"])
        .current_dir("/")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()
    else {
        return vec![];
    };
    let Ok(output) = child.wait_with_output().await else {
        return vec![];
    };
    if !output.status.success() {
        return vec![];
    }
    parse(&output.stdout, super::now())
}

fn parse(bytes: &[u8], now: u64) -> Vec<Window> {
    let Ok(root) = serde_json::from_slice::<Value>(bytes) else {
        return vec![];
    };
    let data = root.get("data").unwrap_or(&root);
    if [&root, data].iter().any(|value| {
        value
            .pointer("/base_resp/status_code")
            .is_some_and(|code| code != 0)
    }) {
        return vec![];
    }
    let Some(models) = data["model_remains"].as_array() else {
        return vec![];
    };
    let mut general = models.iter().filter(|row| row["model_name"] == "general");
    let (Some(row), None) = (general.next(), general.next()) else {
        return vec![];
    };

    // mmx reports absolute dates in milliseconds. Its counts have changed meaning
    // across releases, and even a valid time-based plan can have zero counts.
    let window = |period: &str, start: &str, end: &str| {
        let status = &row[format!("current_{period}_status")];
        let remaining = row[format!("current_{period}_remaining_percent")].as_f64()?;
        // Status 3 means unlimited or not in the plan, even if the API sends 100%.
        if !(0.0..=100.0).contains(&remaining)
            || !(status.is_null() || status == 1 || (status == 2 && remaining == 0.0))
        {
            return None;
        }
        let start = row[start].as_u64()?;
        let end = row[end].as_u64()?;
        let minutes = end.checked_sub(start)?.div_ceil(60_000);
        if start / 1000 > now || end / 1000 <= now || minutes == 0 {
            return None;
        }
        Some(Window {
            minutes,
            remaining: remaining.round() as u64,
            reset: Some(end / 1000),
        })
    };
    [
        window("interval", "start_time", "end_time"),
        window("weekly", "weekly_start_time", "weekly_end_time"),
    ]
    .into_iter()
    .flatten()
    .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn general_windows_use_separate_resets_and_remaining_percentages() {
        let data = json!({"model_remains":[{"model_name":"video"}, {
            "model_name":"general", "current_interval_status":2,
            "current_interval_remaining_percent":0, "current_weekly_remaining_percent":76,
            "start_time":1700000000000_u64, "end_time":1700018000000_u64,
            "weekly_start_time":1700000000000_u64, "weekly_end_time":1700604800000_u64
        }]});
        for response in [data.clone(), json!({"data":data})] {
            let bytes = response.to_string();
            let windows = parse(bytes.as_bytes(), 1700001000);
            assert_eq!(windows.len(), 2);
            assert_eq!(windows[0].minutes, 300);
            assert_eq!(windows[0].remaining, 0);
            assert_eq!(windows[0].reset, Some(1700018000));
            assert_eq!(windows[1].minutes, 10080);
            assert_eq!(windows[1].remaining, 76);
            assert_eq!(windows[1].reset, Some(1700604800));
            assert_eq!(parse(bytes.as_bytes(), 1700018000).len(), 1);
            assert!(parse(bytes.as_bytes(), 1700604800).is_empty());
        }
    }

    #[test]
    fn no_fake_quota_from_unavailable_plans_balances_or_bad_data() {
        let mut row = json!({"model_name":"general", "current_interval_status":3,
            "current_interval_total_count":0, "current_interval_usage_count":0,
            "current_interval_remaining_percent":100, "start_time":1000, "end_time":301000});
        let check = |row: &Value| parse(json!({"model_remains":[row]}).to_string().as_bytes(), 2);
        assert!(check(&row).is_empty());
        row["current_interval_status"] = json!(1);
        assert_eq!(check(&row)[0].remaining, 100);
        let duplicate = json!({"model_remains":[row, row]});
        assert!(parse(duplicate.to_string().as_bytes(), 2).is_empty());
        let failed = json!({"base_resp":{"status_code":1}, "data":{"model_remains":[row]}});
        assert!(parse(failed.to_string().as_bytes(), 2).is_empty());
        row["model_name"] = json!("video");
        assert!(check(&row).is_empty());
        row["model_name"] = json!("general");
        for invalid in [json!(null), json!(101), json!(-1)] {
            row["current_interval_remaining_percent"] = invalid;
            assert!(check(&row).is_empty());
        }
        assert!(parse(br#"{"available_amount":"123"}"#, 2).is_empty());
        assert!(parse(b"not JSON", 2).is_empty());
    }
}
