//! Persist numeric quota observations independently of the WebView's storage limit.
use crate::{atomic_write_with_rollback, storage::LOCK};
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, fs, io::ErrorKind, path::Path, sync::OnceLock};

const FILE: &str = "quota-history-v1.json";
const MAX_SAFE_INTEGER: u64 = 9_007_199_254_740_991;

#[derive(Serialize, Deserialize)]
struct Point(
    u64,
    f64,
    Option<u64>,
    #[serde(
        default,
        deserialize_with = "tier",
        skip_serializing_if = "Option::is_none"
    )]
    Option<u16>,
);

// A missing fourth element is valid, but the UI rejects explicit nulls.
fn tier<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<u16>, D::Error> {
    u16::deserialize(d).map(Some)
}

type History = BTreeMap<String, Vec<Point>>;

fn decode(data: &[u8]) -> Result<History, String> {
    const INVALID: &str = "Invalid quota history";
    static ID: OnceLock<Regex> = OnceLock::new();
    let id_pattern = ID.get_or_init(|| {
        Regex::new(r"^(?:[a-z0-9_-]{1,32}(?:@[1-9][0-9]{0,9}(?:-[a-f0-9]{16})?)?:[0-9]+|balance:[a-f0-9]{32}:(?:USD|CNY|credits))$").unwrap()
    });
    let series: History = serde_json::from_slice(data).map_err(|_| INVALID)?;
    for (id, points) in &series {
        if !id_pattern.is_match(id) || points.is_empty() {
            return Err(INVALID.into());
        }
        let balance = id.starts_with("balance:");
        let codex = id.starts_with("codex:") || id.starts_with("codex@");
        let mut previous = 0;
        for &Point(at, value, reset, tier) in points {
            if at <= previous
                || at > MAX_SAFE_INTEGER
                || !value.is_finite()
                || (!balance && !(0.0..=100.0).contains(&value))
                || reset.is_some_and(|t| t > MAX_SAFE_INTEGER || (!balance && t <= at))
                || tier.is_some_and(|n| !codex || !matches!(n, 100 | 200 | 500))
            {
                return Err(INVALID.into());
            }
            previous = at;
        }
    }
    Ok(series)
}

pub fn validate(data: &[u8]) -> Result<(), String> {
    decode(data).map(|_| ())
}

fn load_or_migrate(path: &Path, legacy: &str) -> Result<String, String> {
    match fs::read_to_string(path) {
        Ok(raw) => {
            validate(raw.as_bytes())?;
            Ok(raw)
        }
        Err(e) if e.kind() == ErrorKind::NotFound => {
            validate(legacy.as_bytes())?;
            atomic_write_with_rollback(path, legacy.as_bytes(), None)?;
            Ok(legacy.to_owned())
        }
        Err(_) => Err("Cannot read quota history".into()),
    }
}

fn append(path: &Path, readings: &str) -> Result<(), String> {
    let additions = decode(readings.as_bytes())?;
    let mut history = decode(&fs::read(path).map_err(|_| "Cannot read quota history")?)?;
    let mut changed = false;
    for (id, points) in additions {
        let series = history.entry(id).or_default();
        let last = series.last().map_or(0, |p| p.0);
        let before = series.len();
        series.extend(points.into_iter().filter(|p| p.0 > last));
        changed |= before != series.len();
    }
    if changed {
        let bytes = serde_json::to_vec(&history).map_err(|_| "Cannot encode quota history")?;
        atomic_write_with_rollback(path, &bytes, None)?;
    }
    Ok(())
}

#[tauri::command]
pub async fn load_quota_history(app: tauri::AppHandle, legacy: String) -> Result<String, String> {
    let dir = app
        .path_resolver()
        .app_data_dir()
        .ok_or("Missing data directory")?;
    let _guard = LOCK.lock().map_err(|_| "Storage unavailable")?;
    load_or_migrate(&dir.join(FILE), &legacy)
}

#[tauri::command]
pub async fn append_quota_history(app: tauri::AppHandle, readings: String) -> Result<(), String> {
    let dir = app
        .path_resolver()
        .app_data_dir()
        .ok_or("Missing data directory")?;
    let _guard = LOCK.lock().map_err(|_| "Storage unavailable")?;
    append(&dir.join(FILE), &readings)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_identifiers_private_payloads_and_invalid_series() {
        for invalid in [
            r#"{"user@example.com":[[1,50,null]]}"#,
            r#"{"codex:300":[[1,101,null]]}"#,
            r#"{"codex:300":[[1,50,1]]}"#,
            r#"{"minimax:300":[[1,50,null,200]]}"#,
            r#"{"codex:300":[[1,50,null,"private"]]}"#,
            r#"{"codex:300":[[1,50,null,null]]}"#,
            r#"{"codex:300":[[1,50,null,200,"private"]]}"#,
            r#"{"codex:300":[[2,50,null],[1,60,null]]}"#,
        ] {
            assert!(validate(invalid.as_bytes()).is_err(), "{invalid}");
        }
    }

    #[test]
    fn migration_is_once_only_and_append_is_idempotent_across_restarts() {
        let path = std::env::temp_dir().join(format!(
            "tokentier-history-{}-{}",
            std::process::id(),
            crate::unix_timestamp()
        ));
        let old = r#"{"codex@2-0123456789abcdef:300":[[1,50,null,200]]}"#;
        let new = r#"{"codex@2-0123456789abcdef:300":[[40000000,40,40000001,200]],"balance:0123456789abcdef0123456789abcdef:USD":[[1,-1.25,null]]}"#;
        assert_eq!(load_or_migrate(&path, old).unwrap(), old);
        append(&path, new).unwrap();
        append(&path, new).unwrap();
        let saved = load_or_migrate(&path, old).unwrap();
        let history = decode(saved.as_bytes()).unwrap();
        assert_eq!(history["codex@2-0123456789abcdef:300"].len(), 2);
        assert!(saved.contains("[1,-1.25,null]"));
        fs::write(&path, "{}").unwrap();
        assert_eq!(load_or_migrate(&path, old).unwrap(), "{}");
        fs::write(&path, "broken").unwrap();
        assert!(load_or_migrate(&path, old).is_err());
        assert!(append(&path, new).is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), "broken");
        fs::remove_file(path).unwrap();
    }
}
