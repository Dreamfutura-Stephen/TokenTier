//! The island shows executing turns separately from completed usage events.
//! Keep only a short-lived set of built-in IDs. No transcript data leaves the reader.
use crate::local_usage::sources;
use std::{
    collections::HashMap,
    fs::{self, File},
    io::{Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex, OnceLock,
    },
    time::{Duration, Instant, SystemTime},
};

pub(crate) static CHANGED: tokio::sync::Notify = tokio::sync::Notify::const_new();
const MAX_TURN_SECS: u64 = 600;

#[derive(Clone, Copy, PartialEq)]
struct Stamp {
    modified: SystemTime,
    len: u64,
}
impl Stamp {
    fn read(path: &Path) -> Option<Self> {
        let meta = path.symlink_metadata().ok()?;
        if !meta.is_file() {
            return None;
        }
        Some(Self {
            modified: meta.modified().ok()?,
            len: meta.len(),
        })
    }
    fn recent(self) -> bool {
        self.modified
            .elapsed()
            .is_ok_and(|age| age.as_secs() <= MAX_TURN_SECS)
    }
}
struct Rollout {
    stamp: Stamp,
    anchor: u64,
    started: u64,
    outcome: Option<(&'static str, u64)>,
}
#[derive(Default)]
struct Probe {
    files: HashMap<PathBuf, Rollout>,
    outcomes: Vec<&'static str>,
    #[cfg(target_os = "macos")]
    db: Option<(Stamp, Option<Stamp>, u64)>,
}

struct Sample {
    checked: Option<Instant>,
    probe: Option<Probe>,
    ids: Vec<&'static str>,
}
impl Default for Sample {
    fn default() -> Self {
        Self {
            checked: None,
            ids: Vec::new(),
            probe: Some(Probe::default()),
        }
    }
}

static EPOCH: AtomicU64 = AtomicU64::new(0);
static LAST: OnceLock<Mutex<Sample>> = OnceLock::new();
static ROLLOUTS: Mutex<Vec<PathBuf>> = Mutex::new(Vec::new());

// Invalidate outstanding blocking work, even across a quick revoke/re-enable.
pub(crate) fn reset() {
    EPOCH.fetch_add(1, Ordering::SeqCst);
    if let Some(state) = LAST.get() {
        if let Ok(mut last) = state.lock() {
            *last = Sample::default();
        }
    }
    if let Ok(mut files) = ROLLOUTS.lock() {
        files.clear();
    }
    CHANGED.notify_one();
}

// Reuse the usage scanner's file index, including resumed conversations from
// previous days. Never recursively scan the session tree on the island timer.
pub(super) fn watch_codex<'a>(paths: impl Iterator<Item = (SystemTime, &'a PathBuf)>) {
    let epoch = EPOCH.load(Ordering::SeqCst);
    if !sources::local_allowed() {
        return;
    }
    let mut latest: Vec<_> = paths.collect();
    latest.sort_unstable_by_key(|(time, _)| std::cmp::Reverse(*time));
    if let Ok(mut files) = ROLLOUTS.lock() {
        if EPOCH.load(Ordering::SeqCst) != epoch {
            return;
        }
        *files = latest
            .into_iter()
            .take(64)
            .map(|(_, path)| path.clone())
            .collect();
    }
}

pub(super) fn current(app: &tauri::AppHandle) -> Vec<&'static str> {
    let epoch = EPOCH.load(Ordering::SeqCst);
    let valid = move || epoch == EPOCH.load(Ordering::SeqCst);
    if !sources::local_allowed() {
        return vec![];
    }
    let state = LAST.get_or_init(|| Mutex::new(Sample::default()));
    let Ok(mut last) = state.lock() else {
        return vec![];
    };
    if !valid() {
        return vec![];
    }
    let age = last.checked.map_or(Duration::MAX, |time| time.elapsed());
    if age > Duration::from_secs(8) {
        last.ids.clear();
    }
    if age >= Duration::from_secs(2) {
        if let Some(mut probe) = last.probe.take() {
            let app = app.clone();
            tokio::task::spawn_blocking(move || {
                let now = crate::unix_timestamp();
                let mut ids = vec![];
                if !valid() {
                    return;
                }
                if probe.codex_busy(now, valid) {
                    ids.push("codex");
                }
                if !valid() {
                    return;
                }
                #[cfg(target_os = "macos")]
                if let Ok(home) = crate::home_dir_path() {
                    if probe
                        .minimax_open(&home.join(".minimax/v2/sqlite/runtime-state.sqlite"), now)
                    {
                        ids.push("minimax");
                    }
                }
                let outcomes = std::mem::take(&mut probe.outcomes);
                if let Ok(mut last) = state.lock() {
                    if !valid() || !sources::local_allowed() {
                        return;
                    }
                    let changed = last.ids != ids;
                    *last = Sample {
                        checked: Some(Instant::now()),
                        ids,
                        probe: Some(probe),
                    };
                    drop(last);
                    for kind in outcomes {
                        use tauri::Manager;
                        if !valid() || !sources::local_allowed() {
                            return;
                        }
                        if let Some(main) = app.get_window("main") {
                            let _ = main.emit("codex-task-result", kind);
                        }
                    }
                    if changed {
                        CHANGED.notify_one();
                    }
                }
            });
        }
    }
    last.ids.clone()
}

fn active(start: u64, now: u64) -> bool {
    start > 0 && start <= now && now - start <= MAX_TURN_SECS
}

impl Probe {
    fn codex_busy(&mut self, now: u64, valid: impl Fn() -> bool) -> bool {
        let Ok(files) = ROLLOUTS.lock().map(|files| files.clone()) else {
            return false;
        };
        self.files.retain(|_, entry| entry.stamp.recent());
        if files
            .iter()
            .take_while(|_| valid())
            .any(|file| self.check_file(file, now))
        {
            return true;
        }
        // A new rollout may appear between full history scans.
        if !valid() {
            return false;
        }
        let Some(dir) = files.first().and_then(|p| p.parent()) else {
            return false;
        };
        let Ok(entries) = fs::read_dir(dir) else {
            return false;
        };
        entries
            .flatten()
            .take(512)
            .take_while(|_| valid())
            .any(|entry| {
                let path = entry.path();
                path.extension().is_some_and(|e| e == "jsonl")
                    && !files.contains(&path)
                    && self.check_file(&path, now)
            })
    }

    fn check_file(&mut self, path: &Path, now: u64) -> bool {
        let Some(stamp) = Stamp::read(path).filter(|t| t.recent()) else {
            return false;
        };
        let previous = self.files.get(path);
        if let Some(entry) = previous.filter(|entry| entry.stamp == stamp) {
            return active(entry.started, now);
        }
        let Some(entry) = read_turn(path, stamp, previous) else {
            return false;
        };
        let busy = active(entry.started, now);
        if let Some((kind, ended)) = entry.outcome {
            if ended <= now && now - ended <= 60 {
                self.outcomes.push(kind);
            }
        }
        self.files.insert(path.to_owned(), entry);
        busy
    }

    #[cfg(target_os = "macos")]
    fn minimax_open(&mut self, path: &Path, now: u64) -> bool {
        let Some(db) = Stamp::read(path) else {
            return false;
        };
        let wal = Stamp::read(&path.with_extension("sqlite-wal"));
        if !(db.recent() || wal.is_some_and(Stamp::recent)) {
            return false;
        }
        if let Some((last, old_wal, start)) = self.db {
            if last == db && old_wal == wal {
                return active(start, now);
            }
        }
        let start = minimax_start(path).unwrap_or(0);
        self.db = Some((db, wal, start));
        active(start, now)
    }
}

// Check the overlap before carrying an open turn across appends. If a file was
// replaced, truncated, or grew beyond the bound, require a new start marker.
fn read_turn(path: &Path, stamp: Stamp, previous: Option<&Rollout>) -> Option<Rollout> {
    const TAIL: u64 = 2 * 1024 * 1024;
    const OVERLAP: u64 = 256;
    let previous =
        previous.filter(|r| r.stamp.len < stamp.len && stamp.len - r.stamp.len <= TAIL - OVERLAP);
    let offset = previous.map_or(stamp.len.saturating_sub(TAIL), |r| {
        r.stamp.len.saturating_sub(OVERLAP)
    });
    let mut file = File::open(path).ok()?;
    file.seek(SeekFrom::Start(offset)).ok()?;
    let mut buf = vec![0; (stamp.len - offset) as usize];
    file.read_exact(&mut buf).ok()?;
    let anchor = |data: &[u8]| {
        crate::usage_parser::fingerprint(&data[data.len().saturating_sub(OVERLAP as usize)..])
    };
    let previous = previous.filter(|r| r.anchor == anchor(&buf[..(r.stamp.len - offset) as usize]));
    let lines = if offset == 0 {
        &buf[..]
    } else {
        buf.splitn(2, |&b| b == b'\n').nth(1).unwrap_or_default()
    };
    let (started, terminal) = marker_time(lines, previous.map_or(0, |r| r.started));
    // Never replay history on startup, infer completion from silence or signal
    // a replaced file. Only a previously observed turn can produce a notice.
    let outcome =
        terminal.filter(|(_, end)| previous.is_some_and(|r| r.started > 0 && r.started <= *end));
    Some(Rollout {
        stamp,
        anchor: anchor(&buf),
        started,
        outcome,
    })
}

fn marker_time(data: &[u8], mut started: u64) -> (u64, Option<(&'static str, u64)>) {
    // One current turn per rollout. Match only the event envelope; don't
    // deserialize, log or retain message bodies or identifiers.
    static MARKER: OnceLock<regex::bytes::Regex> = OnceLock::new();
    let marker = MARKER.get_or_init(|| regex::bytes::Regex::new(concat!(
        r#"^\{"timestamp":("[0-9Tt:Zz.+-]+"|[0-9]+)(?:,"ordinal":[0-9]+)?,"type":"event_msg","#,
        r#""payload":\{"type":"(task_started|task_complete|turn_completed|turn_aborted|task_failed|turn_failed|error|token_count)""#
    )).unwrap());
    let mut progress = 0;
    for line in data.rsplit(|&b| b == b'\n') {
        let Some(fields) = marker.captures(&line[..line.len().min(256)]) else {
            continue;
        };
        let stamp = || {
            serde_json::from_slice(&fields[1])
                .ok()
                .as_ref()
                .and_then(crate::usage_parser::timestamp)
                .unwrap_or(0)
        };
        match &fields[2] {
            b"task_started" => {
                started = stamp();
                break;
            }
            b"token_count" => {
                if progress == 0 {
                    progress = stamp();
                }
            }
            b"task_complete" | b"turn_completed" => return (0, Some(("taskDone", stamp()))),
            b"task_failed" | b"turn_failed" | b"turn_aborted" => {
                return (0, Some(("taskFail", stamp())))
            }
            _ => return (0, None),
        }
    }
    // Only extend a known, uninterrupted turn. Usage alone never starts one.
    (
        if started > 0 {
            started.max(progress)
        } else {
            0
        },
        None,
    )
}

#[cfg(target_os = "macos")]
fn minimax_start(path: &Path) -> Option<u64> {
    // An accepted turn may only be queued. Require an executing session too.
    let sql = "SELECT MAX(t.accepted_at_ms) / 1000 FROM local_runtime_turn_ingress AS t
         JOIN local_runtime_sessions AS s ON t.session_id = s.session_id
         WHERE t.status = 'accepted' AND t.completed_at_ms IS NULL
           AND s.archived = 0 AND s.status IN ('running','busy','working','streaming','processing','executing')";
    let output = std::process::Command::new("/usr/bin/sqlite3")
        .args([
            "-init",
            "/dev/null",
            "-batch",
            "-bail",
            "-safe",
            "-readonly",
        ])
        .arg(path)
        .arg(sql)
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    std::str::from_utf8(&output.stdout)
        .ok()?
        .trim()
        .parse()
        .ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn revocation_invalidates_pending_probes_and_forgets_recent_paths() {
        let initial = EPOCH.load(Ordering::SeqCst);
        let state = LAST.get_or_init(|| Mutex::new(Sample::default()));
        *state.lock().unwrap() = Sample {
            checked: Some(Instant::now()),
            ids: vec!["codex"],
            probe: None,
        };
        ROLLOUTS.lock().unwrap().push(PathBuf::from("test.jsonl"));
        reset();
        assert_ne!(EPOCH.load(Ordering::SeqCst), initial);
        let sample = state.lock().unwrap();
        assert!(sample.ids.is_empty() && sample.checked.is_none() && sample.probe.is_some());
        assert!(ROLLOUTS.lock().unwrap().is_empty());
    }

    fn codex_open(data: &[u8], now: u64) -> bool {
        active(marker_time(data, 0).0, now)
    }

    const START: &[u8] = br#"{"timestamp":"2026-12-17T08:11:51.493Z","ordinal":1,"type":"event_msg","payload":{"type":"task_started","turn_id":"test-turn"}}"#;

    #[test]
    fn codex_needs_fresh_open_task_not_usage_or_text() {
        let now =
            crate::usage_parser::timestamp(&serde_json::json!("2026-12-17T08:11:51Z")).unwrap();
        assert!(codex_open(START, now));
        assert!(!codex_open(START, now - 1));
        assert!(!codex_open(START, now + 601));
        let usage = br#"{"timestamp":100,"type":"event_msg","payload":{"type":"token_count"}}"#;
        assert!(!codex_open(usage, 100));
        let text = br#"{"timestamp":100,"type":"response_item","payload":{"type":"task_started"}}"#;
        assert!(!codex_open(text, 100));
        assert!(codex_open(&[START, b"\n", usage].concat(), now));
        let tick = format!(
            r#"{{"timestamp":{},"type":"event_msg","payload":{{"type":"token_count"}}}}"#,
            now + 599
        );
        assert!(codex_open(
            &[START, b"\n", tick.as_bytes()].concat(),
            now + 601
        ));
        assert!(!codex_open(tick.as_bytes(), now + 601));
    }

    #[test]
    fn codex_completion_abort_and_error_clear_only_that_rollout() {
        let now =
            crate::usage_parser::timestamp(&serde_json::json!("2026-12-17T08:11:51Z")).unwrap();
        for event in ["task_complete", "turn_aborted", "error", "task_failed"] {
            let end = format!(
                r#"{{"timestamp":{now},"type":"event_msg","payload":{{"type":"{event}","turn_id":"test-turn"}}}}"#
            );
            let done = [START, b"\n", end.as_bytes()].concat();
            assert!(!codex_open(&done, now));
            assert!(codex_open(&[done.as_slice(), b"\n", START].concat(), now));
            assert!([done.as_slice(), START]
                .iter()
                .any(|data| codex_open(data, now)));
        }
    }

    #[test]
    fn rollouts_keep_the_start_across_chunks_and_drop_it_on_completion_or_replacement() {
        let file = std::env::temp_dir().join(format!("tt-turn-{}.jsonl", std::process::id()));
        let stamp = crate::unix_timestamp();
        let begin = format!(
            r#"{{"timestamp":{stamp},"type":"event_msg","payload":{{"type":"task_started"}}}}"#
        );
        let mut data = format!("{begin}\n");
        let mut probe = Probe::default();
        for _ in 0..10 {
            data.push_str(&" ".repeat(225 * 1024));
            data.push('\n');
            fs::write(&file, &data).unwrap();
            assert!(probe.check_file(&file, stamp));
            assert!(!probe.check_file(&file, stamp + 601));
        }
        let end = format!(
            r#"{{"timestamp":{stamp},"type":"event_msg","payload":{{"type":"task_complete"}}}}"#
        );
        fs::write(&file, format!("{data}{end}\n")).unwrap();
        assert!(!probe.check_file(&file, stamp));
        assert_eq!(probe.outcomes, ["taskDone"]);
        assert!(!probe.check_file(&file, stamp));
        assert_eq!(probe.outcomes, ["taskDone"]);
        let mut restarted = Probe::default();
        assert!(!restarted.check_file(&file, stamp));
        assert!(restarted.outcomes.is_empty());
        fs::write(&file, format!("{begin}\n")).unwrap();
        assert!(probe.check_file(&file, stamp));
        fs::write(&file, " ".repeat(4096)).unwrap();
        assert!(!probe.check_file(&file, stamp));
        assert_eq!(probe.outcomes, ["taskDone"]);
        fs::write(&file, format!("{begin}\n")).unwrap();
        assert!(probe.check_file(&file, stamp));
        fs::write(
            &file,
            format!(
                "{begin}\n{}\n",
                end.replace("task_complete", "turn_aborted")
            ),
        )
        .unwrap();
        assert!(!probe.check_file(&file, stamp));
        assert_eq!(probe.outcomes, ["taskDone", "taskFail"]);
        fs::remove_file(file).unwrap();
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn minimax_only_counts_unfinished_accepted_turns_in_busy_sessions() {
        let file = std::env::temp_dir().join(format!("tt-turns-{}.sqlite", std::process::id()));
        let sql = |query: &str| {
            assert!(std::process::Command::new("/usr/bin/sqlite3")
                .args(["-init", "/dev/null", "-batch", "-bail"])
                .arg(&file)
                .arg(query)
                .status()
                .unwrap()
                .success());
        };
        sql("CREATE TABLE local_runtime_turn_ingress(session_id, status, accepted_at_ms, completed_at_ms);
             CREATE TABLE local_runtime_sessions(session_id, status, archived);
             INSERT INTO local_runtime_turn_ingress VALUES (1,'accepted',100000,NULL);
             INSERT INTO local_runtime_sessions VALUES (1,'idle',0);");
        let mut probe = Probe::default();
        assert!(!probe.minimax_open(&file, 101));
        sql("UPDATE local_runtime_sessions SET status='running'");
        assert!(probe.minimax_open(&file, 101));
        assert!(!probe.minimax_open(&file, 99));
        assert!(!probe.minimax_open(&file, 702));
        sql("UPDATE local_runtime_turn_ingress SET completed_at_ms=101000");
        assert!(!probe.minimax_open(&file, 102));
        sql("UPDATE local_runtime_turn_ingress SET status='failed',completed_at_ms=NULL");
        assert!(!probe.minimax_open(&file, 102));
        std::fs::remove_file(file).unwrap();
    }
}
