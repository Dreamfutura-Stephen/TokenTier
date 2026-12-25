//! Read-only optional imports. Preferences live in TokenTier, never in another app.
mod installations;

use super::*;
use crate::{atomic_write_with_rollback, get_config_path, home_dir_path};

const RELAY_PLATFORMS: [&str; 8] = [
    "new-api",
    "one-api",
    "one-hub",
    "done-hub",
    "sub2api",
    "litellm",
    "openrouter",
    "vercel",
];

#[derive(Default, Serialize, Deserialize)]
#[serde(default)]
pub(crate) struct Preferences {
    pub(super) local: bool,
    quota: bool,
    #[serde(default)]
    onboarded: bool,
    magpie: bool,
    cc_switch: bool,
    relays: BTreeMap<String, bool>,
}

impl Preferences {
    pub(crate) fn allows_relay(&self, platform: &str) -> bool {
        if !self.quota {
            return false;
        }
        if platform == "auto" {
            // Hosted platforms have a fixed origin. Their permission alone never
            // authorizes probing the status of an arbitrary self-hosted site.
            return RELAY_PLATFORMS.iter().any(|&id| {
                !matches!(id, "openrouter" | "vercel") && self.relays.get(id) == Some(&true)
            });
        }
        RELAY_PLATFORMS.contains(&platform) && self.relays.get(platform) == Some(&true)
    }
}

#[derive(Serialize)]
pub(crate) struct Source {
    detected: bool,
    enabled: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Sources {
    onboarded: bool,
    local: Source,
    quota: Source,
    magpie: Source,
    cc_switch: Source,
    relays: BTreeMap<&'static str, Source>,
    legacy_agents: Vec<&'static str>,
    legacy_enabled: bool,
}

fn preference_path() -> PathBuf {
    get_config_path().with_file_name("usage-sources.json")
}

fn load(path: &Path) -> io::Result<Preferences> {
    match fs::read(path) {
        Ok(bytes) => {
            // Migrate only legacy files on disk. An IPC save with omitted
            // relay choices must never grant access to every platform.
            let data: serde_json::Value = serde_json::from_slice(&bytes)?;
            let legacy = data.get("relays").is_none();
            let mut prefs: Preferences = serde_json::from_value(data)?;
            if legacy && prefs.onboarded && prefs.quota {
                prefs.relays = RELAY_PLATFORMS.map(|id| (id.to_owned(), true)).into();
            }
            Ok(prefs)
        }
        Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(Preferences::default()),
        Err(e) => Err(e),
    }
}

// Only a successful, explicit save unlocks collection. Old, missing or
// malformed files never imply consent.
fn granted(prefs: Preferences) -> Preferences {
    if prefs.onboarded {
        prefs
    } else {
        Preferences::default()
    }
}

pub(crate) fn current() -> Preferences {
    granted(load(&preference_path()).unwrap_or_default())
}

pub(crate) fn quota_allowed() -> bool {
    current().quota
}
pub(crate) fn relay_allowed(platform: &str) -> bool {
    current().allows_relay(platform)
}
pub(crate) fn local_allowed() -> bool {
    current().local
}
pub(crate) fn usage_allowed() -> bool {
    let p = current();
    p.local || p.magpie || p.cc_switch
}

static CHANGES: std::sync::LazyLock<tokio::sync::watch::Sender<u64>> =
    std::sync::LazyLock::new(|| tokio::sync::watch::channel(0).0);

pub(crate) fn subscribe() -> tokio::sync::watch::Receiver<u64> {
    CHANGES.subscribe()
}

fn config_dir(home: &Path) -> PathBuf {
    std::env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
        .unwrap_or_else(|| home.join(".config"))
}

pub(super) fn paths(home: &Path) -> [PathBuf; 2] {
    [
        config_dir(home).join("magpie/usage.jsonl"),
        home.join(".cc-switch/cc-switch.db"),
    ]
}

fn legacy_agents(home: &Path) -> Vec<&'static str> {
    let mut hits = BTreeSet::new();
    let pattern =
        regex::Regex::new(r"(?i)https?://(?:127\.0\.0\.1|localhost|\[::1\]):18080\b").unwrap();
    let mut files = vec![
        ("Codex", home.join(".codex/config.toml")),
        ("Claude Code", home.join(".claude.json")),
        ("Claude Code", home.join(".claude/settings.json")),
        ("OpenCode", home.join(".config/opencode/opencode.json")),
        ("OpenCode", home.join(".config/opencode/opencode.jsonc")),
        ("OpenClaw", home.join(".config/openclaw/config.json")),
        ("OpenClaw", home.join(".openclaw/openclaw.json")),
        ("Hermes", home.join(".config/hermes/config.json")),
        ("Hermes", home.join(".hermes/config.yaml")),
    ];
    if let Some(root) = std::env::var_os("CODEX_HOME") {
        files.push(("Codex", PathBuf::from(root).join("config.toml")));
    }
    if let Some(root) = std::env::var_os("CLAUDE_CONFIG_DIR") {
        files.push(("Claude Code", PathBuf::from(root).join("settings.json")));
    }
    for editor in ["Grok Build", "Windsurf", "Code"] {
        for root in [
            home.join("Library/Application Support"),
            home.join(".config"),
            home.join("AppData/Roaming"),
        ] {
            files.push((editor, root.join(editor).join("User/settings.json")));
        }
    }
    for (app, path) in files {
        if path
            .metadata()
            .is_ok_and(|m| m.is_file() && m.len() <= 4_194_304)
            && fs::read_to_string(path).is_ok_and(|s| pattern.is_match(&s))
        {
            hits.insert(app);
        }
    }
    hits.into_iter().collect()
}

#[tauri::command]
pub(crate) fn get_usage_sources() -> Result<Sources, String> {
    let home = home_dir_path()?;
    let prefs = current();
    let [magpie, cc] = paths(&home);
    let installed = installations::Locations::new(&home);
    let legacy_enabled = fs::read(get_config_path().with_file_name("gateway_enabled.json"))
        .ok()
        .and_then(|v| serde_json::from_slice::<bool>(&v).ok())
        .unwrap_or(false);
    Ok(Sources {
        onboarded: prefs.onboarded,
        local: Source {
            detected: true,
            enabled: prefs.local,
        },
        quota: Source {
            detected: true,
            enabled: prefs.quota,
        },
        magpie: Source {
            detected: magpie.is_file() || installed.found("magpie"),
            enabled: prefs.magpie,
        },
        cc_switch: Source {
            detected: cc.is_file() || installed.found("cc-switch"),
            enabled: prefs.cc_switch,
        },
        relays: RELAY_PLATFORMS
            .map(|id| {
                (
                    id,
                    Source {
                        detected: installed.found(id),
                        enabled: prefs.allows_relay(id),
                    },
                )
            })
            .into(),
        legacy_agents: if prefs.local {
            legacy_agents(&home)
        } else {
            vec![]
        },
        legacy_enabled,
    })
}

fn persist(path: &Path, mut prefs: Preferences, cache: &mut Cache) -> Result<(), String> {
    prefs.onboarded = true;
    prefs
        .relays
        .retain(|id, enabled| prefs.quota && *enabled && RELAY_PLATFORMS.contains(&id.as_str()));
    atomic_write_with_rollback(
        path,
        &serde_json::to_vec(&prefs).map_err(|_| "preferences")?,
        None,
    )?;
    *cache = Cache::default();
    Ok(())
}

#[tauri::command]
pub(crate) async fn set_usage_sources(
    preferences: Preferences,
    store: tauri::State<'_, UsageStore>,
    app: tauri::AppHandle,
) -> Result<Sources, String> {
    let cache = store.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut state = cache.lock().map_err(|_| "busy")?;
        let previous = current();
        let quota = preferences.quota;
        let local_changed = previous.local != preferences.local;
        persist(&preference_path(), preferences, &mut state)?;
        if !quota {
            crate::island_quota::clear_cache();
        }
        if local_changed {
            crate::local_calls::reset();
        }
        #[cfg(windows)]
        crate::windows_tray::reset_snapshot(&app);
        #[cfg(not(windows))]
        let _ = app;
        CHANGES.send_modify(|revision| *revision = revision.wrapping_add(1));
        drop(state);
        get_usage_sources()
    })
    .await
    .map_err(|_| "source_update".to_string())?
}

type Stamp = (u64, std::time::SystemTime);
#[derive(Default)]
pub(super) struct Import {
    stamp: Option<(Stamp, Option<Stamp>)>,
    rows: Vec<External>,
    loaded: bool,
    pub(super) dirty: bool,
    warnings: BTreeSet<&'static str>,
}

// Persist only the accounting projection of each source. Cross-source matching
// stays at snapshot time so disabling one source also hides its metadata.
fn decode_imports(data: &[u8]) -> Result<Vec<External>, String> {
    let rows: Vec<External> = serde_json::from_slice(data).map_err(|_| "invalid_imports")?;
    let mut ids = std::collections::HashSet::new();
    let valid_label = |s: &str| s == "unknown" || merge::import_label(s) == Some(s);
    for row in &rows {
        let event = &row.event;
        if !ids.insert(row.id)
            || !valid_label(&row.agent)
            || !valid_label(&event.model)
            || !event.provider.as_deref().is_none_or(valid_label)
            || !row.requested_model.as_deref().is_none_or(valid_label)
            || !matches!(
                event.plan_type.as_deref(),
                None | Some("subscription" | "api" | "trial" | "local")
            )
            || !event.id.is_empty()
            || event.bill.is_some()
            || event.media.is_some()
            || !(1..=253_402_300_799).contains(&event.timestamp_secs)
            || !matches!(row.status, 0 | 100..=599)
        {
            return Err("invalid_imports".into());
        }
    }
    Ok(rows)
}

pub(crate) fn validate_imports(data: &[u8]) -> Result<(), String> {
    decode_imports(data).map(drop)
}

impl Import {
    // Keep the first occurrence in a scan, as in merge::combine. A newer
    // scan can correct an existing request, but rotation never removes one.
    fn merge(&mut self, mut fresh: Vec<External>) {
        if fresh.is_empty() {
            return;
        }
        let mut ids = std::collections::HashSet::with_capacity(fresh.len());
        fresh.retain(|row| ids.insert(row.id));
        fresh.extend(self.rows.drain(..).filter(|row| !ids.contains(&row.id)));
        self.rows = fresh;
        self.dirty = true;
    }

    fn load(&mut self, path: &Path) -> Result<(), String> {
        if !self.loaded {
            match fs::read(path) {
                Ok(bytes) => {
                    let history = decode_imports(&bytes)?;
                    let pending = std::mem::replace(&mut self.rows, history);
                    self.merge(pending);
                }
                Err(e) if e.kind() == io::ErrorKind::NotFound => {}
                Err(_) => return Err("read_imports".into()),
            }
            self.loaded = true;
        }
        Ok(())
    }

    fn save(&mut self, path: &Path) -> Result<(), String> {
        // Never overwrite a damaged archive. Retry transient failures on later scans.
        if self.loaded && self.dirty {
            let bytes = serde_json::to_vec(&self.rows).map_err(|_| "encode_imports")?;
            atomic_write_with_rollback(path, &bytes, None)?;
            self.dirty = false;
        }
        Ok(())
    }
}

fn stamp(path: &Path) -> Option<Stamp> {
    let meta = path.metadata().ok()?;
    Some((meta.len(), meta.modified().ok()?))
}

pub(super) fn append(
    snapshot: &mut Snapshot,
    imports: &mut [Import; 2],
    input: [PathBuf; 2],
    prefs: Preferences,
    usage_path: &Path,
) {
    for (i, path) in input.iter().enumerate() {
        let import = &mut imports[i];
        if ![prefs.magpie, prefs.cc_switch][i] {
            *import = Import::default();
            continue;
        }
        let archive = usage_path.with_file_name(["magpie-v1.json", "cc-switch-v1.json"][i]);
        if import.load(&archive).is_err() {
            snapshot.warnings.insert("cache_error");
        }
        let signature = || {
            stamp(path).map(|s| {
                (
                    s,
                    if i == 1 {
                        stamp(&path.with_file_name("cc-switch.db-wal"))
                    } else {
                        None
                    },
                )
            })
        };
        let current = signature();
        if current.is_none() || current != import.stamp {
            let mut warnings = BTreeSet::new();
            let reader = if i == 0 {
                magpie::read
            } else {
                cc_switch::read
            };
            if let (Some(_), Ok(rows)) = (current, reader(path, &mut warnings)) {
                import.stamp = current.filter(|_| signature() == current);
                import.merge(rows);
                import.warnings = warnings;
            } else {
                import.stamp = None;
                snapshot.warnings.insert(if i == 0 {
                    "magpie_partial"
                } else {
                    "cc_switch_partial"
                });
            }
        }
        if import.save(&archive).is_err() {
            snapshot.warnings.insert("cache_error");
        }
        snapshot.warnings.extend(&import.warnings);
    }
    super::merge::combine(snapshot, &imports[0].rows, &imports[1].rows);
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn damaged_imports_stay_untouched_and_pending_rows_can_retry() {
        let root = std::env::temp_dir().join(format!("tt-import-retry-{}", std::process::id()));
        fs::create_dir_all(&root).unwrap();
        let archive = root.join("magpie-v1.json");
        let ledger = root.join("usage.jsonl");
        fs::write(&archive, b"broken").unwrap();
        fs::write(
            &ledger,
            r#"{"t":1700000000,"agent":"SK-secret","status":200,"model":"gpt-5","in":1,"out":3}"#,
        )
        .unwrap();
        let mut imports = Default::default();
        let mut scan = |magpie| {
            let mut snapshot = Snapshot::default();
            append(
                &mut snapshot,
                &mut imports,
                [ledger.clone(), root.join("db")],
                Preferences {
                    magpie,
                    ..Default::default()
                },
                &root.join("usage-v1.json"),
            );
            snapshot
        };
        assert!(scan(false).warnings.is_empty());
        let partial = scan(true);
        assert!(partial.warnings.contains("cache_error"));
        assert_eq!(partial.logs.len(), 1);
        assert_eq!(fs::read(&archive).unwrap(), b"broken");
        fs::write(&archive, "[]").unwrap();
        assert!(!scan(true).warnings.contains("cache_error"));
        let bytes = fs::read_to_string(&archive).unwrap();
        assert!(!bytes.to_ascii_lowercase().contains("sk-secret"));
        assert_eq!(decode_imports(bytes.as_bytes()).unwrap().len(), 1);
        assert!(validate_imports(bytes.replace("gpt-5", "sk-secret").as_bytes()).is_err());
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn only_an_existing_explicit_quota_grant_migrates_to_all_relay_platforms() {
        let root = std::env::temp_dir().join(format!("tt-relay-grants-{}", std::process::id()));
        fs::create_dir_all(&root).unwrap();
        let file = root.join("prefs.json");
        let old = |data| {
            fs::write(&file, serde_json::to_vec(&data).unwrap()).unwrap();
            granted(load(&file).unwrap())
        };
        for data in [
            json!({"quota":true}),
            json!({"onboarded":true,"quota":false}),
            json!({"onboarded":true,"quota":true,"relays":{}}),
        ] {
            let prefs = old(data);
            assert!(!prefs.allows_relay("auto"));
            assert!(RELAY_PLATFORMS.iter().all(|p| !prefs.allows_relay(p)));
        }
        let old_grant = old(json!({"onboarded":true,"quota":true}));
        assert_eq!(RELAY_PLATFORMS.len(), 8);
        assert!(RELAY_PLATFORMS.iter().all(|p| old_grant.allows_relay(p)));
        let hosted = old(json!({
            "onboarded": true, "quota": true, "relays": {"openrouter": true, "vercel": true}
        }));
        assert!(hosted.allows_relay("vercel") && hosted.allows_relay("openrouter"));
        assert!(!hosted.allows_relay("auto") && !hosted.allows_relay("new-api"));
        let mut cache = Cache::default();
        for (new_value, allowed) in [
            (json!({"quota":true}), false),
            (
                json!({"quota":true,"relays":{"new-api":true,"bogus":true}}),
                true,
            ),
            (json!({"quota":false,"relays":{"new-api":true}}), false),
            (json!({}), false),
        ] {
            persist(
                &file,
                serde_json::from_value(new_value).unwrap(),
                &mut cache,
            )
            .unwrap();
            let saved = load(&file).unwrap();
            assert!(saved.onboarded);
            assert_eq!(saved.allows_relay("auto"), allowed);
            assert_eq!(saved.allows_relay("new-api"), allowed);
            assert!(!saved.allows_relay("one-api") && !saved.allows_relay("bogus"));
            assert!(!saved.relays.contains_key("bogus"));
            assert!(saved.quota || !saved.relays.values().any(|&v| v));
        }
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn first_run_skip_enable_and_revoke_clear_memory() {
        let root = std::env::temp_dir().join(format!("tt-consent-{}", std::process::id()));
        let path = root.join("sources.json");
        let mut cache = Cache::default();
        assert!(!load(&path).unwrap().onboarded);
        assert!(
            !granted(Preferences {
                magpie: true,
                ..Default::default()
            })
            .magpie
        );
        persist(&path, Preferences::default(), &mut cache).unwrap();
        let skipped = load(&path).unwrap();
        assert!(
            skipped.onboarded
                && !skipped.local
                && !skipped.quota
                && !skipped.magpie
                && !skipped.cc_switch
        );
        persist(
            &path,
            Preferences {
                cc_switch: true,
                ..Default::default()
            },
            &mut cache,
        )
        .unwrap();
        assert!(granted(load(&path).unwrap()).cc_switch);
        cache.history = Some(History::default());
        cache.last = Some((Instant::now(), 0, Snapshot::default()));
        cache.imports[1].rows.push(External::default());
        persist(&path, Preferences::default(), &mut cache).unwrap();
        assert!(
            cache.last.is_none() && cache.history.is_none() && cache.imports[1].rows.is_empty()
        );
        let file = root.join(".claude/settings.json");
        fs::create_dir_all(file.parent().unwrap()).unwrap();
        let text = "http://127.0.0.1:18080/v1/claude";
        fs::write(&file, text).unwrap();
        assert!(legacy_agents(&root).contains(&"Claude Code"));
        assert_eq!(fs::read_to_string(file).unwrap(), text);
        fs::remove_dir_all(root).unwrap();
    }
}
