//! Read-only optional imports. Preferences live in TokenTier, never in another app.
use super::*;
use crate::{atomic_write_with_rollback, get_config_path, home_dir_path};

#[derive(Default, Serialize, Deserialize, Clone, Copy, PartialEq, Eq)]
#[serde(default)]
pub(crate) struct Preferences {
    pub(super) local: bool,
    quota: bool,
    #[serde(default)]
    onboarded: bool,
    magpie: bool,
    cc_switch: bool,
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
    legacy_agents: Vec<&'static str>,
    legacy_enabled: bool,
}

fn preference_path() -> PathBuf {
    get_config_path().with_file_name("usage-sources.json")
}

fn load(path: &Path) -> io::Result<Preferences> {
    match fs::read(path) {
        Ok(bytes) => Ok(serde_json::from_slice(&bytes)?),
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

pub(super) fn current() -> Preferences {
    granted(load(&preference_path()).unwrap_or_default())
}

pub(crate) fn quota_allowed() -> bool {
    current().quota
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

fn paths(home: &Path) -> [PathBuf; 2] {
    let config = std::env::var_os("XDG_CONFIG_HOME")
        .map(PathBuf::from)
        .filter(|p| p.is_absolute())
        .unwrap_or_else(|| home.join(".config"));
    [
        config.join("magpie/usage.jsonl"),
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
    for editor in ["Cursor", "Windsurf", "Code"] {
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
            detected: magpie.is_file(),
            enabled: prefs.magpie,
        },
        cc_switch: Source {
            detected: cc.is_file(),
            enabled: prefs.cc_switch,
        },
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
        persist(&preference_path(), preferences, &mut state)?;
        if !preferences.quota {
            crate::island_quota::clear_cache();
        }
        if previous.local != preferences.local {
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
    warnings: BTreeSet<&'static str>,
}

fn stamp(path: &Path) -> Option<Stamp> {
    let meta = path.metadata().ok()?;
    Some((meta.len(), meta.modified().ok()?))
}

pub(super) fn append(
    snapshot: &mut Snapshot,
    imports: &mut [Import; 2],
    home: &Path,
    prefs: Preferences,
) {
    for (i, path) in paths(home).iter().enumerate() {
        let import = &mut imports[i];
        if ![prefs.magpie, prefs.cc_switch][i] {
            *import = Import::default();
            continue;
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
                import.rows = rows;
                import.warnings = warnings;
            } else {
                // Never reuse data from a missing source, including after an account switch.
                *import = Import::default();
                snapshot.warnings.insert(if i == 0 {
                    "magpie_partial"
                } else {
                    "cc_switch_partial"
                });
            }
        }
        snapshot.warnings.extend(&import.warnings);
    }
    super::merge::combine(snapshot, &imports[0].rows, &imports[1].rows);
}

#[cfg(test)]
mod tests {
    use super::*;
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
