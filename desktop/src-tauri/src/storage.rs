//! Versioned local snapshots. Only the fixed metering files below may be imported.
//! Never walk the profile directory (it also holds credentials and consent).
use crate::{
    atomic_write_with_rollback as write, billing_config,
    island_plans::ApiQuotas,
    local_usage::{self, UsageStore},
    quota_history,
};
use serde::{Deserialize, Serialize};
use serde_json::{value::RawValue, Value};
use std::{
    collections::BTreeMap,
    fs,
    io::ErrorKind,
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::{api::dialog::blocking::FileDialogBuilder, AppHandle, Manager};

pub(crate) static LOCK: Mutex<()> = Mutex::new(());
const FILES: [&str; 6] = [
    "usage-v1.json",
    "billing-v1.json",
    "quota-history-v1.json",
    "magpie-v1.json",
    "cc-switch-v1.json",
    "api-quotas.json",
];
const DAY: u64 = 86400;
const FORMAT: &str = "TokenTier-local-v1";
const MARKER: &str = "restore-in-progress";

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Archive {
    format: String,
    created: u64,
    // Keep 64-bit event IDs exact. Large histories never pass through JS.
    files: BTreeMap<String, Box<RawValue>>,
    settings: Settings,
}

#[derive(Serialize, Deserialize, Default)]
#[serde(deny_unknown_fields)]
pub struct Settings {
    theme: String,
    lang: String,
    accent: String,
    prices: Vec<PriceChange>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct PriceChange {
    at: u64,
    provider: String,
    model: String,
    item: String,
    band: Value,
    before: String,
    after: String,
}

struct Paths {
    root: PathBuf,
    manual: PathBuf,
}

fn io_error(_: std::io::Error) -> String {
    "storage".into()
}
fn invalid(_: serde_json::Error) -> String {
    "invalid".into()
}

fn billing(data: &[u8]) -> Result<(), String> {
    let config: Value = serde_json::from_slice(data).map_err(invalid)?;
    billing_config::validate(&config)?;
    // A backup never needs authentication material, even from legacy data.
    fn unsafe_field(v: &Value) -> bool {
        match v {
            Value::Object(obj) => obj.iter().any(|(k, v)| {
                matches!(
                    k.to_ascii_lowercase().replace('_', "").as_str(),
                    "apikey"
                        | "accesstoken"
                        | "secret"
                        | "password"
                        | "authorization"
                        | "cookie"
                        | "refreshtoken"
                ) || (k == "apiUrl" && v.as_str().is_some_and(|s| s.contains(['@', '?', '#'])))
                    || unsafe_field(v)
            }),
            Value::Array(rows) => rows.iter().any(unsafe_field),
            _ => false,
        }
    }
    if unsafe_field(&config)
        || config["accounts"]
            .as_array()
            .unwrap()
            .iter()
            .any(|a| !a["name"].is_string() || !a["mode"].is_string() || !a["rules"].is_array())
        || config.get("purchases").is_some_and(|p| {
            !p.as_array().is_some_and(|rows| {
                rows.iter().all(|row| {
                    ["id", "provider", "orderId", "date", "currency", "amount"]
                        .iter()
                        .all(|k| row[k].is_string())
                        && row["amount"].as_str().is_some_and(|x| {
                            !x.is_empty()
                                && x.len() <= 24
                                && x.split('.').count() <= 2
                                && x.bytes().all(|b| b.is_ascii_digit() || b == b'.')
                        })
                })
            })
        })
    {
        return Err("invalid".into());
    }
    Ok(())
}

impl Archive {
    fn validate(&self) -> Result<(), String> {
        if self.format != FORMAT
            || self.created == 0
            || !self.files.contains_key("quota-history-v1.json")
        {
            return Err("invalid".into());
        }
        for (name, raw) in &self.files {
            let data = raw.get().as_bytes();
            match name.as_str() {
                "usage-v1.json" => local_usage::validate_history(data),
                "billing-v1.json" => billing(data),
                "quota-history-v1.json" => quota_history::validate(data),
                "magpie-v1.json" | "cc-switch-v1.json" => {
                    local_usage::sources::validate_imports(data)
                }
                "api-quotas.json" => ApiQuotas::validate_records(data),
                _ => Err("invalid".into()),
            }
            .map_err(|_| "invalid")?;
        }
        Ok(())
    }
    fn read(file: &Path) -> Result<Self, String> {
        let bytes = fs::read(file).map_err(io_error)?;
        let archive: Self = serde_json::from_slice(&bytes).map_err(invalid)?;
        archive.validate()?;
        Ok(archive)
    }
    fn save(&self, file: &Path) -> Result<(), String> {
        write(file, &serde_json::to_vec(self).map_err(invalid)?, None)
    }
}

impl Paths {
    fn new(app: &AppHandle) -> Result<Self, String> {
        Ok(Self {
            root: app.path_resolver().app_data_dir().ok_or("storage")?,
            manual: crate::get_config_path().with_file_name("api-quotas.json"),
        })
    }
    fn file(&self, name: &str) -> PathBuf {
        if name == "api-quotas.json" {
            self.manual.clone()
        } else {
            self.root.join(name)
        }
    }
    fn folder(&self) -> PathBuf {
        self.root.join("backups")
    }
    fn snapshot(&self, settings: Settings, now: u64) -> Result<Archive, String> {
        let mut files = BTreeMap::new();
        for name in FILES {
            let data = match fs::read(self.file(name)) {
                Ok(s) => String::from_utf8(s).map_err(|_| "invalid")?,
                Err(e) if e.kind() == ErrorKind::NotFound => continue,
                Err(e) => return Err(io_error(e)),
            };
            files.insert(
                name.to_owned(),
                RawValue::from_string(data).map_err(invalid)?,
            );
        }
        let a = Archive {
            format: FORMAT.into(),
            created: now,
            files,
            settings,
        };
        a.validate()?;
        Ok(a)
    }
    fn automatic(&self) -> Result<Vec<u64>, String> {
        let folder = self.folder();
        if !folder.try_exists().map_err(io_error)? {
            return Ok(vec![]);
        }
        let mut times = vec![];
        for entry in fs::read_dir(folder).map_err(io_error)? {
            let entry = entry.map_err(io_error)?;
            if !entry.file_type().map_err(io_error)?.is_file() {
                continue;
            }
            let file = entry.file_name();
            if let Some(n) = file
                .to_str()
                .and_then(|s| s.strip_prefix("auto-"))
                .and_then(|s| s.strip_suffix(".tokentier"))
                .and_then(|s| s.parse::<u64>().ok())
            {
                times.push(n);
            }
        }
        times.sort_unstable_by(|a, b| b.cmp(a));
        Ok(times)
    }
    fn auto_path(&self, at: u64) -> PathBuf {
        self.folder().join(format!("auto-{at}.tokentier"))
    }
    fn daily(&self, settings: Settings, now: u64) -> Result<(), String> {
        let times = self.automatic()?;
        if times.iter().any(|&at| at <= now && now - at < DAY) {
            return Ok(());
        }
        let snap = self.snapshot(settings, now)?;
        // Don't spend the day's backup slot on first-run onboarding.
        if snap.files.len() == 1 && snap.files["quota-history-v1.json"].get() == "{}" {
            return Ok(());
        }
        snap.save(&self.auto_path(now))?;
        // Keep seven daily copies plus four older weekly checkpoints. Never
        // rotate user exports, pre-restore copies or the metering data itself.
        let mut weeks = std::collections::BTreeSet::new();
        for at in times.into_iter().filter(|&t| t < now).skip(6) {
            if weeks.len() < 4 && weeks.insert((at / DAY + 3) / 7) {
                continue;
            }
            fs::remove_file(self.auto_path(at)).map_err(io_error)?;
        }
        Ok(())
    }
    fn apply(&self, archive: &Archive) -> Result<(), String> {
        for name in FILES {
            let path = self.file(name);
            if let Some(raw) = archive.files.get(name) {
                write(&path, raw.get().as_bytes(), None)?;
            } else if path.try_exists().map_err(io_error)? {
                fs::remove_file(path).map_err(io_error)?;
            }
        }
        Ok(())
    }
    fn recover(&self) -> Result<(), String> {
        let marker = self.folder().join(MARKER);
        if !marker.try_exists().map_err(io_error)? {
            return Ok(());
        }
        let id = fs::read_to_string(&marker)
            .map_err(io_error)?
            .parse::<u128>()
            .map_err(|_| "invalid")?;
        let raw = self.folder().join(format!("damaged-{id}"));
        if raw.try_exists().map_err(io_error)? {
            self.copy_damaged(&raw, true)?;
        } else {
            let before = Archive::read(&self.folder().join(format!("before-{id}.tokentier")))?;
            self.apply(&before)?;
        }
        fs::remove_file(marker).map_err(io_error)
    }
    // Corrupt local data must not make a good backup impossible to restore.
    // Isolate the unreadable originals locally, never as a portable archive.
    fn copy_damaged(&self, folder: &Path, rollback: bool) -> Result<(), String> {
        for name in FILES {
            let (source, target) = if rollback {
                (folder.join(name), self.file(name))
            } else {
                (self.file(name), folder.join(name))
            };
            match fs::read(source) {
                Ok(bytes) => write(&target, &bytes, None)?,
                Err(err) if err.kind() == ErrorKind::NotFound => {
                    if rollback && target.try_exists().map_err(io_error)? {
                        fs::remove_file(target).map_err(io_error)?;
                    }
                }
                Err(err) => return Err(io_error(err)),
            }
        }
        Ok(())
    }
    fn restore(&self, archive: &Archive, settings: Settings) -> Result<(), String> {
        archive.validate()?;
        let marker = self.folder().join(MARKER);
        if marker.try_exists().map_err(io_error)? {
            return Err("recovery".into());
        }
        let id = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map_err(|_| "clock")?
            .as_nanos();
        match self.snapshot(settings, crate::unix_timestamp()) {
            Ok(before) => before.save(&self.folder().join(format!("before-{id}.tokentier")))?,
            Err(e) if e == "invalid" => {
                let raw = self.folder().join(format!("damaged-{id}"));
                fs::create_dir_all(&raw).map_err(io_error)?;
                self.copy_damaged(&raw, false)?;
            }
            Err(e) => return Err(e),
        }
        write(&marker, id.to_string().as_bytes(), None)?;
        if let Err(e) = self
            .apply(archive)
            .and_then(|_| fs::remove_file(&marker).map_err(io_error))
        {
            self.recover().map_err(|_| "recovery")?;
            return Err(e);
        }
        Ok(())
    }
}

pub fn recover_interrupted(app: &AppHandle) -> Result<(), String> {
    let paths = Paths::new(app)?;
    if paths.folder().join(MARKER).try_exists().map_err(io_error)? {
        paths.recover()?;
        app.state::<ApiQuotas>().reload();
    }
    Ok(())
}

fn locked<T>(
    app: &AppHandle,
    invalidate: bool,
    work: impl FnOnce() -> Result<T, String>,
) -> Result<T, String> {
    app.state::<UsageStore>().with_storage(invalidate, || {
        let _guard = LOCK.lock().map_err(|_| "storage")?;
        work()
    })
}

#[tauri::command]
pub fn backup_status(app: AppHandle) -> Result<Option<u64>, String> {
    Ok(Paths::new(&app)?.automatic()?.first().copied())
}

fn picker() -> FileDialogBuilder {
    FileDialogBuilder::new().add_filter("TokenTier", &["tokentier"])
}

#[tauri::command]
pub async fn backup_data(
    app: AppHandle,
    settings: Settings,
    automatic: bool,
) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let paths = Paths::new(&app)?;
        let now = crate::unix_timestamp();
        if automatic {
            locked(&app, false, || paths.daily(settings, now))?;
        } else {
            let Some(dest) = picker()
                .set_file_name(&format!("TokenTier-{now}.tokentier"))
                .save_file()
            else {
                return Ok(false);
            };
            if dest.extension().is_none_or(|e| e != "tokentier")
                || dest.parent() == Some(paths.folder().as_path())
                    && dest
                        .file_name()
                        .is_some_and(|s| s.to_string_lossy().starts_with("auto-"))
            {
                return Err("extension".into());
            }
            locked(&app, false, || paths.snapshot(settings, now)?.save(&dest))?;
        }
        Ok(true)
    })
    .await
    .map_err(|_| "storage")?
}

#[tauri::command]
pub async fn restore_data(app: AppHandle, settings: Settings) -> Result<Option<Settings>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let paths = Paths::new(&app)?;
        fs::create_dir_all(paths.folder()).map_err(io_error)?;
        let Some(file) = picker().set_directory(paths.folder()).pick_file() else {
            return Ok(None);
        };
        let archive = Archive::read(&file)?;
        locked(&app, true, || {
            paths.restore(&archive, settings)?;
            let api = app.state::<ApiQuotas>();
            api.reload();
            if let Ok(config) = billing_config::load_billing_config(app.clone()) {
                api.update_relays(&config);
            }
            Ok(Some(archive.settings))
        })
    })
    .await
    .map_err(|_| "storage")?
}

#[tauri::command]
pub async fn clear_temporary_cache(app: AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || locked(&app, true, || Ok(())))
        .await
        .map_err(|_| "storage")?
}

#[tauri::command]
pub fn open_backup_folder(app: AppHandle) -> Result<(), String> {
    let folder = Paths::new(&app)?.folder();
    fs::create_dir_all(&folder).map_err(io_error)?;
    #[cfg(target_os = "macos")]
    let program = "/usr/bin/open";
    #[cfg(windows)]
    let program = "explorer.exe";
    #[cfg(not(any(target_os = "macos", windows)))]
    let program = "xdg-open";
    std::process::Command::new(program)
        .arg(folder)
        .spawn()
        .map(|_| ())
        .map_err(io_error)
}

#[cfg(test)]
mod tests {
    use super::*;
    struct Fixture(Paths);
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0.root);
        }
    }
    fn fixture(label: &str) -> Fixture {
        let root = std::env::temp_dir().join(format!(
            "tt-snapshot-{}-{label}-{}",
            std::process::id(),
            crate::unix_timestamp()
        ));
        fs::create_dir(&root).unwrap();
        let paths = Paths {
            manual: root.join("external/api-quotas.json"),
            root,
        };
        write(
            &paths.file("quota-history-v1.json"),
            br#"{"codex:300":[[12,89,120]]}"#,
            None,
        )
        .unwrap();
        Fixture(paths)
    }
    #[test]
    fn daily_weekly_rotation_keeps_manual_and_before_copies() {
        let f = fixture("rotate");
        let p = &f.0;
        let user = p.folder().join("mine.tokentier");
        let before = p.folder().join("before-44.tokentier");
        for path in [&user, &before] {
            write(path, b"unchanged", None).unwrap();
        }
        for day in 1..=70 {
            p.daily(Settings::default(), day * DAY).unwrap();
            p.daily(Settings::default(), day * DAY + 16).unwrap();
        }
        let stamps = p.automatic().unwrap();
        assert_eq!(
            &stamps[..7],
            &(64..=70).rev().map(|d| d * DAY).collect::<Vec<_>>()
        );
        assert_eq!(stamps.len(), 11);
        assert_eq!(&stamps[7..], &[63 * DAY, 59 * DAY, 52 * DAY, 45 * DAY]);
        for path in [&user, &before] {
            assert_eq!(fs::read(path).unwrap(), b"unchanged");
        }
    }
    #[test]
    fn restore_roundtrip_is_scoped_and_reversible() {
        let f = fixture("roundtrip");
        let p = &f.0;
        let external = p.root.join("credentials.json");
        fs::write(&external, "do-not-copy").unwrap();
        let usage = br#"{"files":{},"events":{},"projects":{"a":{"id":"a","name":"Example"}}}"#;
        let billing=br#"{"accounts":[],"assignments":[],"purchases":[{"id":"a","amount":"12.3","orderId":"11","provider":"P","date":"2026-01-02","currency":"CNY"}]}"#;
        for (file, bytes) in [
            ("billing-v1.json", billing.as_slice()),
            ("usage-v1.json", usage),
            ("magpie-v1.json", b"[]"),
            ("cc-switch-v1.json", b"[]"),
            (
                "api-quotas.json",
                br#"{"a":{"unit":"USD","remaining":5.1}}"#,
            ),
        ] {
            write(&p.file(file), bytes, None).unwrap();
        }
        let dest = p.root.join("saved.tokentier");
        p.snapshot(Settings::default(), 100)
            .unwrap()
            .save(&dest)
            .unwrap();
        assert!(!fs::read_to_string(&dest).unwrap().contains("do-not-copy"));
        for name in FILES {
            if name != "quota-history-v1.json" {
                fs::remove_file(p.file(name)).unwrap();
            }
        }
        let quota = p.file("quota-history-v1.json");
        fs::write(&quota, "{}").unwrap();
        let data = Archive::read(&dest).unwrap();
        p.restore(&data, Settings::default()).unwrap();
        for name in FILES {
            assert_eq!(
                fs::read(p.file(name)).unwrap(),
                data.files[name].get().as_bytes()
            );
        }
        let before = fs::read_dir(p.folder())
            .unwrap()
            .next()
            .unwrap()
            .unwrap()
            .path();
        assert_eq!(
            Archive::read(&before).unwrap().files["quota-history-v1.json"].get(),
            "{}"
        );
        assert_eq!(fs::read_to_string(external).unwrap(), "do-not-copy");
    }
    #[test]
    fn reject_corrupted_or_unrelated_payload_before_modifying_data() {
        let f = fixture("reject");
        let p = &f.0;
        let mut snapshot = p.snapshot(Settings::default(), 100).unwrap();
        for (name, body) in [
            ("../credentials", "{}"),
            ("usage-v1.json", "{}"),
            (
                "billing-v1.json",
                r#"{"accounts":[],"assignments":[],"apiKey":"private"}"#,
            ),
            ("magpie-v1.json", "{}"),
            ("api-quotas.json", r#"{"x":{"unit":"USD","remaining":-1}}"#),
        ] {
            snapshot
                .files
                .insert(name.into(), RawValue::from_string(body.into()).unwrap());
            assert!(p.restore(&snapshot, Settings::default()).is_err());
            snapshot.files.remove(name);
        }
        snapshot.format = "unknown".into();
        assert!(p.restore(&snapshot, Settings::default()).is_err());
        assert!(!p.folder().exists());
        assert_eq!(
            fs::read_to_string(p.file("quota-history-v1.json")).unwrap(),
            r#"{"codex:300":[[12,89,120]]}"#
        );
    }
    #[test]
    fn damaged_local_data_is_quarantined_before_repair() {
        let f = fixture("damaged");
        let p = &f.0;
        let copy = p.snapshot(Settings::default(), 900).unwrap();
        let path = p.file("quota-history-v1.json");
        fs::write(&path, "{corrupt").unwrap();
        assert!(p.daily(Settings::default(), 5 * DAY).is_err());
        p.restore(&copy, Settings::default()).unwrap();
        assert_eq!(
            fs::read_to_string(path).unwrap(),
            copy.files["quota-history-v1.json"].get()
        );
        let damaged = fs::read_dir(p.folder())
            .unwrap()
            .next()
            .unwrap()
            .unwrap()
            .path();
        assert_eq!(
            fs::read_to_string(damaged.join("quota-history-v1.json")).unwrap(),
            "{corrupt"
        );
    }

    #[test]
    fn interrupted_restore_recovers_previous_snapshot_before_scanning() {
        let f = fixture("interrupted");
        let p = &f.0;
        let copy = p.folder().join("before-900.tokentier");
        p.snapshot(Settings::default(), 900)
            .unwrap()
            .save(&copy)
            .unwrap();
        let marker = p.folder().join(MARKER);
        fs::write(&marker, "900").unwrap();
        fs::write(p.file("billing-v1.json"), "partial restore").unwrap();
        fs::write(p.file("quota-history-v1.json"), "{}").unwrap();
        p.recover().unwrap();
        assert!(!marker.exists());
        assert!(copy.exists());
        assert!(!p.file("billing-v1.json").exists());
        assert_eq!(
            fs::read_to_string(p.file("quota-history-v1.json")).unwrap(),
            r#"{"codex:300":[[12,89,120]]}"#
        );
    }
}
