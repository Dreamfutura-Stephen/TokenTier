//! Desktop Grok Build stores completed-call counters inside session.sqlite blobs.
//! Read only usage objects and session labels. Never persist conversation text.
use super::{fingerprint, History, Location, Project};
use crate::usage_parser::{label, Event};
use serde_json::Value;
use std::{
    collections::BTreeSet,
    fs,
    io,
    path::{Path, PathBuf},
    process::Command,
    time::SystemTime,
};

pub(super) fn import(
    history: &mut History,
    path: &Path,
    warnings: &mut BTreeSet<&'static str>,
) -> io::Result<bool> {
    let key = format!("grokbuild:{:x}", fingerprint(path));
    let modified = newest_modified(path);
    let cursor = history.files.entry(key.clone()).or_default();
    if modified.is_some() && cursor.modified == modified && cursor.offset > 0 {
        if cursor.malformed {
            warnings.insert("malformed");
        }
        return Ok(false);
    }
    let session_dir = path.parent().unwrap_or(path);
    let meta = read_meta(session_dir)?;
    let Some(timestamp_secs) = meta.updated_secs else {
        return Ok(false);
    };
    // Desktop sessions have no per-call time. A session that crosses local days
    // cannot be dated without inventing a day, so leave those counters unread.
    if spans_local_days(meta.created_secs, timestamp_secs) {
        let cursor = history.files.entry(key).or_default();
        cursor.modified = modified;
        cursor.offset = 1;
        return Ok(false);
    }
    let blobs = match read_usage_blobs(path) {
        Ok(blobs) => blobs,
        Err(_) => {
            warnings.insert("read_error");
            return Ok(false);
        }
    };
    if let Some(project) = meta.project.as_ref() {
        history
            .projects
            .entry(format!("grokbuild:{:016x}", meta.session))
            .or_insert_with(|| Project {
                id: project.id.clone(),
                name: project.name.clone(),
            });
    }
    let mut changed = false;
    let mut malformed = false;
    let mut seen = BTreeSet::new();
    for (index, blob) in blobs.iter().enumerate() {
        for object in usage_objects(blob) {
            let Some(event) = event(&object, meta.session, timestamp_secs) else {
                malformed = true;
                continue;
            };
            if !seen.insert(event.id.clone()) {
                continue;
            }
            let id = format!("grokbuild:{}", event.id);
            history.locations.insert(
                id.clone(),
                Location {
                    file: key.clone(),
                    offset: index as u64,
                    line_hash: fingerprint(event.id.as_str()),
                    session_start: meta.created_secs.unwrap_or(0),
                    session: meta.session,
                },
            );
            history.events.insert(id, event);
            changed = true;
        }
    }
    let cursor = history.files.entry(key).or_default();
    cursor.modified = modified;
    cursor.offset = 1;
    cursor.malformed = malformed;
    if malformed {
        warnings.insert("malformed");
    }
    Ok(changed || modified.is_some())
}

struct Meta {
    session: u64,
    project: Option<Project>,
    created_secs: Option<u64>,
    updated_secs: Option<u64>,
}

fn read_meta(session_dir: &Path) -> io::Result<Meta> {
    let fallback = session_dir
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("unknown");
    let mut session = fingerprint(fallback);
    let mut project = None;
    let mut created_secs = None;
    let mut updated_secs = None;
    match fs::read(session_dir.join("meta.json")) {
        Ok(bytes) => {
            let row: Value = serde_json::from_slice(&bytes)?;
            if let Some(id) = label(&row["sessionId"]) {
                session = fingerprint(id);
            }
            if let Some(paths) = row["workspacePaths"].as_array() {
                project = paths.iter().find_map(Project::from_cwd);
            }
            created_secs = millis(&row["createdAtMs"]);
            updated_secs = millis(&row["updatedAtMs"]).or(created_secs);
        }
        Err(error) if error.kind() == io::ErrorKind::NotFound => {}
        Err(error) => return Err(error),
    }
    Ok(Meta {
        session,
        project,
        created_secs,
        updated_secs,
    })
}

fn millis(value: &Value) -> Option<u64> {
    value
        .as_u64()
        .or_else(|| value.as_i64().and_then(|n| u64::try_from(n).ok()))
        .filter(|ms| *ms >= 1_000_000_000_000)
        .map(|ms| ms / 1000)
}

fn spans_local_days(created: Option<u64>, updated: u64) -> bool {
    let Some(created) = created else {
        return false;
    };
    match (local_day(created), local_day(updated)) {
        (Some(start), Some(end)) => start != end,
        _ => false,
    }
}

fn local_day(secs: u64) -> Option<String> {
    let output = Command::new("/bin/date")
        .args(["-r", &secs.to_string(), "+%Y-%m-%d"])
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let day = String::from_utf8_lossy(&output.stdout).trim().to_owned();
    (!day.is_empty()).then_some(day)
}

fn newest_modified(path: &Path) -> Option<SystemTime> {
    let mut newest = path.metadata().ok()?.modified().ok();
    for suffix in ["-wal", "-shm"] {
        let extra = PathBuf::from(format!("{}{suffix}", path.display()));
        if let Ok(modified) = extra.metadata().and_then(|meta| meta.modified()) {
            newest = Some(newest.map_or(modified, |current| current.max(modified)));
        }
    }
    newest
}

fn read_usage_blobs(path: &Path) -> io::Result<Vec<Vec<u8>>> {
    match query_blobs(path) {
        Ok(blobs) => Ok(blobs),
        Err(_) => {
            let copy = copy_sqlite(path)?;
            let result = query_blobs_at(&copy, true);
            if let Some(dir) = copy.parent() {
                let _ = fs::remove_dir_all(dir);
            }
            result
        }
    }
}

fn copy_sqlite(path: &Path) -> io::Result<PathBuf> {
    let dir = std::env::temp_dir().join(format!(
        "tt-grok-sqlite-{}-{}",
        std::process::id(),
        fingerprint(path)
    ));
    fs::create_dir_all(&dir)?;
    let dest = dir.join("session.sqlite");
    fs::copy(path, &dest)?;
    for suffix in ["-wal", "-shm"] {
        let src = PathBuf::from(format!("{}{suffix}", path.display()));
        if src.is_file() {
            fs::copy(&src, format!("{}{suffix}", dest.display()))?;
        }
    }
    Ok(dest)
}

fn query_blobs(path: &Path) -> io::Result<Vec<Vec<u8>>> {
    query_blobs_at(path, false)
}

fn query_blobs_at(path: &Path, immutable: bool) -> io::Result<Vec<Vec<u8>>> {
    // WAL-mode desktop databases can refuse a normal read-only open when the
    // sidecar files are absent. A copied snapshot can then be opened immutable.
    let target = if immutable {
        format!("file:{}?immutable=1", path.display())
    } else {
        path.display().to_string()
    };
    let output = Command::new("/usr/bin/sqlite3")
        .args([
            "-init",
            "/dev/null",
            "-batch",
            "-bail",
            "-readonly",
            "-noheader",
        ])
        .arg(target)
        .arg("SELECT hex(value) FROM cursorDiskKV WHERE typeof(value)='blob' AND instr(value, X'22696E707574546F6B656E7322') > 0;")
        .output()?;
    if !output.status.success() {
        return Err(io::Error::other("Grok desktop usage unavailable"));
    }
    let text = String::from_utf8_lossy(&output.stdout);
    let mut blobs = Vec::new();
    for line in text.lines() {
        if let Some(bytes) = decode_hex(line.trim()) {
            blobs.push(bytes);
        }
    }
    Ok(blobs)
}

fn decode_hex(text: &str) -> Option<Vec<u8>> {
    if text.len() % 2 != 0 || !text.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    (0..text.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&text[i..i + 2], 16).ok())
        .collect()
}

fn usage_objects(raw: &[u8]) -> Vec<Value> {
    let mut objects = Vec::new();
    let mut i = 0;
    while i < raw.len() {
        if raw[i] != b'{' {
            i += 1;
            continue;
        }
        let mut depth = 0;
        let mut end = None;
        for (offset, byte) in raw[i..].iter().enumerate().take(8000) {
            match byte {
                b'{' => depth += 1,
                b'}' => {
                    depth -= 1;
                    if depth == 0 {
                        end = Some(i + offset);
                        break;
                    }
                }
                _ => {}
            }
        }
        let Some(end) = end else {
            i += 1;
            continue;
        };
        if let Ok(value) = serde_json::from_slice::<Value>(&raw[i..=end]) {
            if value.get("inputTokens").and_then(count).is_some()
                && value.get("outputTokens").and_then(count).is_some()
                && value.get("modelName").and_then(label).is_some()
            {
                objects.push(value);
            }
        }
        i = end + 1;
    }
    objects
}

fn event(usage: &Value, session: u64, timestamp_secs: u64) -> Option<Event> {
    let model = label(&usage["modelName"])?;
    let input = count(&usage["inputTokens"])?;
    let output = count(&usage["outputTokens"])?;
    let read = count(&usage["cacheReadTokens"]).unwrap_or(0);
    let write = count(&usage["cacheWriteTokens"]).unwrap_or(0);
    let cache_read = read.min(input);
    let rest = input - cache_read;
    let cache_write = write.min(rest);
    let uncached = rest - cache_write;
    let total = uncached
        .saturating_add(output)
        .saturating_add(cache_read)
        .saturating_add(cache_write);
    if total == 0 {
        return None;
    }
    Some(Event {
        id: format!(
            "{:016x}",
            fingerprint((
                "grokbuild-desktop",
                session,
                model.as_str(),
                input,
                output,
                read,
                write,
                count(&usage["usedTokens"]).unwrap_or(total)
            ))
        ),
        timestamp_secs,
        provider: Some("xai".into()),
        model,
        input: Some(uncached),
        output: Some(output),
        cache_read: Some(cache_read),
        cache_write: Some(cache_write),
        total: Some(total),
        ..Event::default()
    })
}

fn count(value: &Value) -> Option<u64> {
    value
        .as_u64()
        .or_else(|| value.as_i64().and_then(|n| u64::try_from(n).ok()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn fixture(created: u64, updated: u64, copies: usize) -> (PathBuf, PathBuf) {
        let root = std::env::temp_dir().join(format!(
            "tt-grok-desktop-{}-{}-{}",
            std::process::id(),
            crate::unix_timestamp(),
            copies
        ));
        let session = root.join("sess-desktop");
        fs::create_dir_all(&session).unwrap();
        fs::write(
            session.join("meta.json"),
            format!(
                r#"{{"sessionId":"sess-desktop","createdAtMs":{created},"updatedAtMs":{updated},"workspacePaths":["/private/work/desktop"],"title":"private title"}}"#
            ),
        )
        .unwrap();
        let db = session.join("session.sqlite");
        let blob = br#"xxxx{"action":"userMessageAction","cacheReadTokens":40,"cacheWriteTokens":10,"inputTokens":100,"loop":"local_loop","modelName":"grok-4.7","outputTokens":20,"usedTokens":120,"prompt":"private prompt"}yyyy"#;
        let hex: String = blob.iter().map(|b| format!("{b:02X}")).collect();
        let mut sql = String::from("CREATE TABLE cursorDiskKV(key TEXT, value BLOB);");
        for i in 0..copies {
            sql.push_str(&format!(
                "INSERT INTO cursorDiskKV VALUES ('agentKv:blob:{i}', X'{hex}');"
            ));
        }
        let status = Command::new("/usr/bin/sqlite3")
            .arg(&db)
            .arg(sql)
            .status()
            .unwrap();
        assert!(status.success());
        (root, db)
    }

    #[test]
    fn reads_desktop_session_counters_without_conversation_text() {
        let (root, db) = fixture(1_798_136_191_508, 1_798_160_109_057, 3);
        let mut history = History::default();
        let mut warnings = BTreeSet::new();
        assert!(import(&mut history, &db, &mut warnings).unwrap());
        assert_eq!(history.events.len(), 1);
        let event = history.events.values().next().unwrap();
        assert_eq!(event.model, "grok-4.7");
        assert_eq!(event.timestamp_secs, 1_798_160_109);
        assert_eq!(
            (
                event.input,
                event.output,
                event.cache_read,
                event.cache_write,
                event.total
            ),
            (Some(50), Some(20), Some(40), Some(10), Some(120))
        );
        let encoded = serde_json::to_string(&history.events).unwrap();
        assert!(!encoded.contains("private"));
        let _ = fs::remove_dir_all(root);
    }

    #[test]
    fn skips_sessions_that_cross_local_days() {
        let (root, db) = fixture(1_798_049_791_508, 1_798_160_109_057, 1);
        let mut history = History::default();
        let mut warnings = BTreeSet::new();
        assert!(!import(&mut history, &db, &mut warnings).unwrap());
        assert!(history.events.is_empty());
        let _ = fs::remove_dir_all(root);
    }
}
