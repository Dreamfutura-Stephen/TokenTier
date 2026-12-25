//! Read-only history import. Persist counters and cursors together, never transcript paths or lines.
mod cc_switch;
mod dsh;
mod grok;
#[cfg(target_os = "macos")]
mod grok_desktop;
mod island;
mod magpie;
pub(crate) use island::PlanActivity;
use island::{Breakdown, Logins};
mod merge;
pub(crate) mod sources;
use merge::{External, Provenance};
use std::borrow::Cow;
mod media;
#[cfg(target_os = "macos")]
mod minimax;
mod transcript;
use crate::media_usage::{is_media_model, MediaUsage};
use crate::usage_parser::{fingerprint, parse_checked, Bill, Event, ParseState};
use serde::{Deserialize, Serialize};
use std::{
    collections::{BTreeMap, BTreeSet, HashMap},
    fs::{self, File},
    io::{self, BufRead, BufReader, Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use transcript::{Location, Transcript};

#[derive(Default, Serialize, Deserialize)]
struct Cursor {
    offset: u64,
    modified: Option<std::time::SystemTime>,
    anchor: u64,
    state: ParseState,
    malformed: bool,
    #[serde(default)]
    session_start: u64,
    #[serde(default)]
    session: Option<u64>,
}

#[derive(Serialize, Deserialize)]
struct Project {
    id: String,
    name: String,
}

impl Project {
    fn from_cwd(value: &serde_json::Value) -> Option<Self> {
        let cwd = value.as_str()?;
        if cwd.chars().any(char::is_control) {
            return None;
        }
        let path = Path::new(cwd);
        let name = path.file_name()?.to_str()?;
        if !path.is_absolute() || name.len() > 255 {
            return None;
        }
        Some(Self {
            id: format!("{:016x}", fingerprint(path)),
            name: name.to_owned(),
        })
    }
}

impl Cursor {
    fn codex_session(&self, path: &Path) -> u64 {
        self.session
            .unwrap_or_else(|| fingerprint((path.file_name(), self.session_start)))
    }
}

#[derive(Default, Serialize, Deserialize)]
struct History {
    files: HashMap<String, Cursor>,
    events: HashMap<String, Event>,
    #[serde(default)]
    locations: HashMap<String, Location>,
    #[serde(default)]
    projects: HashMap<String, Project>,
    #[serde(default, skip_serializing_if = "HashMap::is_empty")]
    codex_clients: HashMap<u64, island::Client>,
    #[serde(default, skip_serializing_if = "HashMap::is_empty")]
    codex_accounts: HashMap<u64, u64>,
    #[serde(default)]
    codex_accounts_indexed: bool,
    #[serde(default)]
    projects_indexed: bool,
    #[serde(default)]
    plans_indexed: bool,
    #[serde(default)]
    plan_labels_indexed: bool,
    #[serde(default)]
    media_indexed: bool,
    // Populated only by scanning known roots; never accept a frontend file path.
    #[serde(skip)]
    paths: HashMap<String, PathBuf>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct LocalLog {
    event_id: String,
    session_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    session_account: Option<String>,
    project_id: Option<String>,
    project_name: Option<String>,
    timestamp_secs: u64,
    agent_id: usize,
    agent_type: Cow<'static, str>,
    #[serde(skip)]
    client: Option<island::Client>,
    agent_name: Cow<'static, str>,
    provider: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    plan_type: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    plan_label: Option<&'static str>,
    model: String,
    prompt_tokens: Option<u64>,
    completion_tokens: Option<u64>,
    cache_read_tokens: Option<u64>,
    cache_write_tokens: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    cache_write_long_tokens: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    usage_available: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    media: Option<Box<MediaUsage>>,
    #[serde(flatten)]
    bill: Option<Box<Bill>>,
    total_tokens: u64,
    status: Cow<'static, str>,
    #[serde(flatten)]
    origin: Option<Box<Provenance>>,
    latency_ms: u64,
}

#[derive(Default, Serialize, Clone)]
pub struct Snapshot {
    logs: Vec<LocalLog>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    excluded: Vec<LocalLog>,
    warnings: BTreeSet<&'static str>,
    scanning: bool,
}

// Never send LocalLog over the island socket. Quarter-hour UTC bins support device
// time zones with fractional offsets and retain distinct hours at DST transitions.
#[derive(Clone, Default, Serialize)]
pub struct IslandUsage {
    checked: u64,
    scanning: bool,
    failed: bool,
    partial: bool,
    // For ordering only. The status frame exposes just the built-in IDs.
    #[serde(skip)]
    pub(super) active_at: std::collections::BTreeMap<&'static str, u64>,
    buckets: Vec<[u64; 3]>, // [start seconds, tokens, calls]
    // A breakdown of the same counters, only for the selectable trend ranges.
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    models: BTreeMap<String, Vec<[u64; 3]>>,
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    agents: BTreeMap<String, Vec<[u64; 3]>>,
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    plans: BTreeMap<String, Vec<[u64; 3]>>,
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    tasks: BTreeMap<String, Vec<[u64; 3]>>,
    #[serde(skip)]
    pub(super) activity: Vec<PlanActivity>,
}

fn add_bucket(buckets: &mut Vec<[u64; 3]>, start: u64, tokens: u64) {
    if let Some(row) = buckets.last_mut().filter(|row| row[0] == start) {
        row[1] = row[1].saturating_add(tokens);
        row[2] += 1;
    } else {
        buckets.push([start, tokens, 1]);
    }
}

// Send model identifiers, never paths, URLs, free text or raw log fields.
fn island_model(model: &str) -> &str {
    let id = model.trim();
    if id.len() <= 128
        && !id.eq_ignore_ascii_case("unknown")
        && !id.starts_with("sk-")
        && id.split('/').all(|part| {
            part.starts_with(char::is_alphanumeric)
                && part
                    .chars()
                    .all(|c| c.is_alphanumeric() || "-._:".contains(c))
        })
    {
        id
    } else {
        ""
    }
}

impl Snapshot {
    #[cfg(test)]
    fn island_usage(&self, checked: u64) -> IslandUsage {
        self.island_summary(checked, &Default::default())
    }

    fn island_summary(&self, checked: u64, quota: &crate::island_quota::Quota) -> IslandUsage {
        let since = checked.saturating_sub(190 * 86_400);
        let mut active_at = std::collections::BTreeMap::new();
        let mut buckets: Vec<[u64; 3]> = Vec::new();
        let mut models = Breakdown::default();
        let mut agents = Breakdown::default();
        let mut plans = Breakdown::default();
        let mut tasks = island::Tasks::default();
        let mut logins = Logins::new(quota, checked);
        // History::snapshot sorts newest first, so each bucket is contiguous.
        for log in &self.logs {
            if log.timestamp_secs < since {
                break;
            }
            if log.timestamp_secs > checked {
                continue;
            }
            let agent = log
                .client
                .map_or_else(|| island::agent_id(&log.agent_type), island::Client::id);
            if checked - log.timestamp_secs <= crate::ISLAND_ACTIVITY_SECS
                && !agent.is_empty()
                && !log.origin.as_ref().is_some_and(|m| m.routed)
            {
                active_at.entry(agent).or_insert(log.timestamp_secs);
            }
            let start = log.timestamp_secs / 900 * 900;
            add_bucket(&mut buckets, start, log.total_tokens);
            // Include the whole first local day across time zones and DST. Bound
            // the detail well below the 2 MB IPC frame limit, preserving totals.
            if checked - log.timestamp_secs <= 31 * 86_400 {
                let plan = logins.record(agent, log);
                models.add(island_model(&log.model), start, log.total_tokens, 12_000);
                agents.add(agent, start, log.total_tokens, 5_000);
                plans.add(plan, start, log.total_tokens, 5_000);
                tasks.record(agent, log, start);
            }
        }
        buckets.reverse();
        // Missing optional tools and unknown input/output splits do not reduce total tokens.
        let partial = !self.excluded.is_empty()
            || self.warnings.iter().any(|warning| {
                !matches!(*warning, "codex_missing" | "claude_missing" | "incomplete")
            });
        IslandUsage {
            checked,
            scanning: self.scanning,
            failed: self.logs.is_empty()
                && (self.warnings.contains("read_error") || self.warnings.contains("cache_error")),
            partial,
            active_at,
            buckets,
            models: models.finish(),
            agents: agents.finish(),
            plans: plans.finish(),
            tasks: tasks.finish(),
            activity: logins.finish(),
        }
    }
}

// Detect truncation and replacement even when a new log has already grown past the cursor.
fn anchor(file: &mut File, offset: u64) -> io::Result<u64> {
    let mut sample = [0; 512];
    let n = offset.min(256) as usize;
    file.rewind()?;
    file.read_exact(&mut sample[..n])?;
    file.seek(SeekFrom::Start(offset - n as u64))?;
    file.read_exact(&mut sample[256..256 + n])?;
    Ok(fingerprint(sample))
}

// Never retain a raw creator ID or use the session owner to infer the billing mode.
fn codex_account(payload: &serde_json::Value) -> Option<u64> {
    let id = crate::usage_parser::label(&payload["creator_account_id"])?;
    Some(fingerprint(("codex-account", id)))
}

fn indexed_codex_account(meta: &str, session: u64) -> Option<u64> {
    let row: serde_json::Value = serde_json::from_str(meta).ok()?;
    let payload = &row["payload"];
    if row["type"] != "session_meta" || fingerprint(payload["id"].as_str()?) != session {
        return None;
    }
    codex_account(payload)
}

impl History {
    fn import(
        &mut self,
        path: &Path,
        source: &str,
        warnings: &mut BTreeSet<&'static str>,
    ) -> io::Result<bool> {
        let key = format!("{source}:{:x}", fingerprint(path));
        let metadata = path.metadata()?;
        let length = metadata.len();
        let modified = metadata.modified().ok();
        self.paths.insert(key.clone(), path.to_path_buf());
        if source == "grokbuild" {
            return self.import_grok(path, &key, length, modified, warnings);
        }
        let cursor = self.files.entry(key.clone()).or_default();
        if length == cursor.offset && modified.is_some() && modified == cursor.modified {
            if cursor.malformed {
                warnings.insert("malformed");
            }
            return Ok(false);
        }
        if source == "dsh" {
            // A compressed byte position is not a JSONL position. Only checkpoint
            // a complete decode, and use stable message IDs when the file grows.
            let session = dsh::read(path, |reader| dsh::parse(reader, &key))?;
            cursor.offset = length;
            cursor.modified = modified;
            if let Some(project) = session.project {
                self.projects
                    .insert(format!("dsh:{:016x}", session.id), project);
            }
            for (event, location) in session.entries {
                let id = format!("dsh:{}", event.id);
                self.locations.insert(id.clone(), location);
                self.events.insert(id, event);
            }
            return Ok(true);
        }
        let mut file = File::open(path)?;
        let mut changed = false;
        if cursor.offset > length
            || (cursor.offset > 0 && anchor(&mut file, cursor.offset)? != cursor.anchor)
        {
            *cursor = Cursor::default();
            changed = true;
        }
        if cursor.malformed {
            warnings.insert("malformed");
        }
        cursor.modified = modified;
        if cursor.offset == length {
            return Ok(changed);
        }
        file.seek(SeekFrom::Start(cursor.offset))?;
        let mut reader = BufReader::new(file.take(length - cursor.offset));
        let mut line = Vec::new();
        let start = cursor.offset;
        loop {
            line.clear();
            let size = reader.read_until(b'\n', &mut line)?;
            if size == 0 {
                break;
            }
            // A writer may be partway through its last line. Retry it at the next poll.
            let complete = line.last() == Some(&b'\n');
            let text = std::str::from_utf8(&line).ok();
            let parsed = text.and_then(|s| {
                if source == "media" {
                    serde_json::from_str(s).ok().map(media::parse)
                } else {
                    parse_checked(s, source, &mut cursor.state).ok()
                }
            });
            // One project per session. A later working-directory change should not
            // split the conversation. Keep only the path fingerprint and basename.
            let mut claude_session = None;
            if source == "codex"
                && text.is_some_and(|s| s.contains("session_meta") || s.contains("turn_context"))
            {
                if let Ok(row) = serde_json::from_slice::<serde_json::Value>(&line) {
                    if row["type"] == "session_meta" {
                        cursor.session_start = cursor.offset;
                        cursor.session = row["payload"]["id"].as_str().map(fingerprint);
                        if let Some(session) = cursor.session {
                            if let Some(account) = codex_account(&row["payload"]) {
                                self.codex_accounts.insert(session, account);
                            }
                            if let Some(client) = island::Client::from_header(&row["payload"]) {
                                self.codex_clients.insert(session, client);
                            } else {
                                self.codex_clients.remove(&session);
                            }
                        }
                    }
                    if row["type"] == "session_meta" || row["type"] == "turn_context" {
                        if let Some(project) = Project::from_cwd(&row["payload"]["cwd"]) {
                            self.projects
                                .entry(format!("codex:{:016x}", cursor.codex_session(path)))
                                .or_insert(project);
                        }
                    }
                }
            } else if source == "claude"
                && (matches!(parsed, Some(Some(_))) || text.is_some_and(|s| s.contains(r#""cwd""#)))
            {
                if let Ok(row) = serde_json::from_slice::<serde_json::Value>(&line) {
                    let session =
                        transcript::claude_session(&row).unwrap_or_else(|| fingerprint(path));
                    claude_session = Some(session);
                    if let Some(project) = Project::from_cwd(&row["cwd"]) {
                        self.projects
                            .entry(format!("claude:{session:016x}"))
                            .or_insert(project);
                    }
                }
            }
            match parsed {
                Some(Some(mut event)) if source == "media" => {
                    // A receipt has no transcript. Never combine counters from
                    // repeated task polls. A later invoice may fill a missing bill.
                    let id = format!("media:{}", std::mem::take(&mut event.id));
                    self.events
                        .entry(id)
                        .and_modify(|old| {
                            if old.model == event.model {
                                if old.bill.is_none() {
                                    old.bill = event.bill.take();
                                }
                                if old.media.is_none() && !old.has_tokens() {
                                    event.bill = old.bill.take();
                                    *old = std::mem::take(&mut event);
                                }
                            }
                        })
                        .or_insert(event);
                }
                Some(Some(mut event)) => {
                    let id = if event.id.is_empty() {
                        format!(
                            "{:x}:{}:{:x}",
                            fingerprint(path.file_name()),
                            cursor.offset,
                            fingerprint(&line)
                        )
                    } else {
                        std::mem::take(&mut event.id)
                    };
                    let id = format!("{source}:{id}");
                    let session = claude_session.unwrap_or_else(|| cursor.codex_session(path));
                    self.locations.insert(
                        id.clone(),
                        Location {
                            file: key.clone(),
                            offset: cursor.offset,
                            line_hash: fingerprint(line.trim_ascii_end()),
                            session_start: cursor.session_start,
                            session,
                        },
                    );
                    self.events
                        .entry(id)
                        .and_modify(|old| {
                            if event.media.is_some() {
                                old.media = event.media.take();
                                old.model.clone_from(&event.model);
                            }
                            // Claude can emit several snapshots of one response.
                            old.provider = old.provider.clone().or_else(|| event.provider.clone());
                            if old.plan_type.is_none() {
                                old.plan_type.clone_from(&event.plan_type);
                            }
                            if old.plan_label.is_none() && old.plan_type == event.plan_type {
                                old.plan_label = event.plan_label;
                            }
                            old.input = old.input.max(event.input);
                            old.output = old.output.max(event.output);
                            old.total = old.total.max(event.total);
                            old.cache_read = old.cache_read.max(event.cache_read);
                            old.cache_write = old.cache_write.max(event.cache_write);
                            old.cache_write_long = old.cache_write_long.max(event.cache_write_long);
                        })
                        .or_insert(event);
                }
                Some(None) => {}
                None if !complete => break,
                None if line.iter().all(u8::is_ascii_whitespace) => {}
                None => {
                    cursor.malformed = true;
                    warnings.insert("malformed");
                }
            }
            cursor.offset += size as u64;
        }
        if cursor.offset != start {
            cursor.anchor = anchor(&mut reader.into_inner().into_inner(), cursor.offset)?;
            changed = true;
        }
        Ok(changed)
    }

    fn import_grok(
        &mut self,
        path: &Path,
        key: &str,
        length: u64,
        modified: Option<std::time::SystemTime>,
        warnings: &mut BTreeSet<&'static str>,
    ) -> io::Result<bool> {
        let meta = grok::load_meta(path)?;
        let mut file = File::open(path)?;
        let (start, mut changed) = {
            let cursor = self.files.entry(key.to_owned()).or_default();
            if length == cursor.offset && modified.is_some() && modified == cursor.modified {
                if cursor.malformed {
                    warnings.insert("malformed");
                }
                return Ok(false);
            }
            let mut changed = false;
            if cursor.offset > length
                || (cursor.offset > 0 && anchor(&mut file, cursor.offset)? != cursor.anchor)
            {
                *cursor = Cursor::default();
                changed = true;
            }
            if cursor.malformed {
                warnings.insert("malformed");
            }
            cursor.modified = modified;
            if meta.skip {
                cursor.offset = length;
                cursor.anchor = anchor(&mut file, length)?;
                return Ok(true);
            }
            (cursor.offset, changed)
        };
        if let Some(project) = meta.project.as_ref() {
            self.projects
                .entry(format!("grokbuild:{:016x}", meta.session))
                .or_insert_with(|| Project {
                    id: project.id.clone(),
                    name: project.name.clone(),
                });
        }
        if start == length {
            return Ok(changed);
        }
        file.seek(SeekFrom::Start(start))?;
        let mut reader = BufReader::new(file.take(length - start));
        let (entries, offset, malformed) = grok::parse_turns(&mut reader, key, &meta, start)?;
        if offset != start {
            let mut file = reader.into_inner().into_inner();
            let cursor = self.files.entry(key.to_owned()).or_default();
            if malformed {
                cursor.malformed = true;
            }
            cursor.offset = offset;
            cursor.anchor = anchor(&mut file, offset)?;
            changed = true;
        } else if malformed {
            self.files.entry(key.to_owned()).or_default().malformed = true;
        }
        if malformed {
            warnings.insert("malformed");
        }
        for (event, location) in entries {
            let id = format!("grokbuild:{}", event.id);
            match self.events.get(&id) {
                Some(old) if old.timestamp_secs <= event.timestamp_secs => {}
                _ => {
                    self.locations.insert(id.clone(), location);
                    self.events.insert(id, event);
                }
            }
            changed = true;
        }
        Ok(changed)
    }

    fn scan(&mut self, roots: &[(&str, PathBuf)], warnings: &mut BTreeSet<&'static str>) -> bool {
        self.paths.clear();
        let mut found = BTreeSet::new();
        let mut changed = false;
        for (source, root) in roots {
            #[cfg(target_os = "macos")]
            if *source == "minimax" {
                match minimax::import(self, root, warnings) {
                    Ok(updated) => changed |= updated,
                    Err(_) => {
                        warnings.insert("read_error");
                    }
                }
                continue;
            }
            let mut dirs = vec![root.clone()];
            while let Some(dir) = dirs.pop() {
                let entries = match fs::read_dir(&dir) {
                    Ok(entries) => entries,
                    Err(e) if e.kind() == io::ErrorKind::NotFound && dir == *root => continue,
                    Err(_) => {
                        warnings.insert("read_error");
                        continue;
                    }
                };
                found.insert(*source);
                for entry in entries {
                    let Ok((path, kind)) = entry.and_then(|e| Ok((e.path(), e.file_type()?)))
                    else {
                        warnings.insert("read_error");
                        continue;
                    };
                    if kind.is_dir() {
                        dirs.push(path);
                        continue;
                    }
                    if !kind.is_file() {
                        continue;
                    }
                    let failure = if *source == "dsh" {
                        match path.file_name().and_then(|name| name.to_str()) {
                            Some("session.v4.jsonl.zstd") => "dsh_compressed",
                            Some("session.v4.jsonl") => "read_error",
                            _ => continue,
                        }
                    } else if *source == "grokbuild" {
                        match path.file_name().and_then(|name| name.to_str()) {
                            Some("updates.jsonl") => "read_error",
                            #[cfg(target_os = "macos")]
                            Some("session.sqlite") => {
                                self.paths.insert(
                                    format!("grokbuild:{:x}", fingerprint(&path)),
                                    path.clone(),
                                );
                                match grok_desktop::import(self, &path, warnings) {
                                    Ok(updated) => changed |= updated,
                                    Err(_) => {
                                        warnings.insert("read_error");
                                    }
                                }
                                continue;
                            }
                            _ => continue,
                        }
                    } else if path.extension().is_some_and(|e| e == "jsonl") {
                        "read_error"
                    } else if path.to_string_lossy().ends_with(".jsonl.zst") {
                        warnings.insert("compressed");
                        continue;
                    } else {
                        continue;
                    };
                    match self.import(&path, source, warnings) {
                        Ok(updated) => changed |= updated,
                        Err(_) => {
                            warnings.insert(failure);
                        }
                    }
                }
            }
            if *source == "codex" && root.ends_with("sessions") {
                crate::local_calls::watch_codex(self.paths.iter().filter_map(|(key, path)| {
                    path.starts_with(root)
                        .then_some((self.files.get(key)?.modified?, path))
                }));
            }
        }
        if !found.contains("codex") {
            warnings.insert("codex_missing");
        }
        if !found.contains("claude") {
            warnings.insert("claude_missing");
        }
        changed
    }

    // Existing cursors may cover gigabytes of conversations. Seek only to indexed
    // accounting rows and the corresponding Codex session header, once per session.
    fn backfill_session_metadata(&mut self) {
        let mut files = BTreeMap::<(&str, &str), Vec<(&Location, Option<&mut Event>)>>::new();
        for (id, event) in &mut self.events {
            let Some(loc) = self.locations.get(id) else {
                continue;
            };
            let (source, official) = match loc.file.split_once(':') {
                Some(("codex", _)) if id.starts_with("codex:") => ("codex", "openai"),
                Some(("claude", _)) if id.starts_with("claude:") => ("claude", "anthropic"),
                _ => continue,
            };
            let needs_plan = !self.plan_labels_indexed
                && event.plan_label.is_none()
                && matches!(event.plan_type.as_deref(), None | Some("subscription"))
                && event
                    .provider
                    .as_ref()
                    .is_none_or(|p| p.eq_ignore_ascii_case(official));
            if needs_plan || (source == "codex" && !self.codex_accounts_indexed) {
                files
                    .entry((&loc.file, source))
                    .or_default()
                    .push((loc, needs_plan.then_some(event)));
            }
        }
        for ((key, source), mut entries) in files {
            let (Some(path), Some(cursor)) = (self.paths.get(key), self.files.get_mut(key)) else {
                continue;
            };
            if !path.symlink_metadata().is_ok_and(|m| m.is_file()) {
                continue;
            }
            let Ok(file) = File::open(path) else { continue };
            let mut reader = BufReader::with_capacity(1024, file);
            let mut read = |offset: u64| -> Option<String> {
                reader.seek(SeekFrom::Start(offset)).ok()?;
                let mut line = String::new();
                let limit = cursor.offset.checked_sub(offset)?.min(4 * 1024 * 1024);
                reader.by_ref().take(limit).read_line(&mut line).ok()?;
                Some(line)
            };
            entries.sort_unstable_by_key(|(loc, _)| loc.offset);
            for group in entries.chunk_by_mut(|a, b| a.0.session_start == b.0.session_start) {
                let first = group[0].0;
                let mut state = ParseState::default();
                if source == "codex" && first.session_start < first.offset {
                    if let Some(meta) = read(first.session_start) {
                        if !self.codex_accounts_indexed {
                            if let Some(account) = indexed_codex_account(&meta, first.session) {
                                self.codex_accounts.insert(first.session, account);
                            }
                        }
                        if !self.plan_labels_indexed {
                            state = cursor.state.indexed_session(&meta, first.session);
                        }
                    }
                }
                for (loc, event) in group {
                    let Some(event) = event else { continue };
                    let Some(text) = read(loc.offset) else {
                        continue;
                    };
                    if fingerprint(text.as_bytes().trim_ascii_end()) != loc.line_hash {
                        continue;
                    }
                    let Ok(Some(row)) = parse_checked(&text, source, &mut state.clone()) else {
                        continue;
                    };
                    if row.plan_label.is_some() && row.timestamp_secs == event.timestamp_secs {
                        event.plan_type = row.plan_type;
                        event.plan_label = row.plan_label;
                    }
                }
            }
        }
    }

    fn snapshot(&self, mut warnings: BTreeSet<&'static str>) -> Snapshot {
        let mut logs = Vec::with_capacity(self.events.len());
        for (key, e) in &self.events {
            let (agent_id, source, agent_name) = match key.split_once(':') {
                Some(("codex", _)) => (1, "codex", "Codex"),
                Some(("claude", _)) => (2, "claude", "Claude Code"),
                Some(("dsh", _)) => (3, "dsh", "DeepSeek Harness"),
                Some(("media", _)) => (4, "media", "Media API"),
                Some(("minimax", _)) => (5, "minimax", "MiniMax Code"),
                Some(("grokbuild", _)) => (6, "grokbuild", "Grok Build"),
                _ => continue,
            };
            if source != "media" && e.media.is_none() && (e.input.is_none() || e.output.is_none()) {
                warnings.insert("incomplete");
            }
            let location = self.locations.get(key);
            let session_id = location.map(|loc| format!("{source}:{:016x}", loc.session));
            let client = location
                .filter(|_| source == "codex")
                .and_then(|loc| self.codex_clients.get(&loc.session))
                .copied();
            let project = session_id.as_ref().and_then(|id| self.projects.get(id));
            // MiniMax Code stores the route separately from the model in the cache.
            // Restore it for DeepSeek here so old sessions group apart from direct calls.
            let model = if source == "minimax"
                && e.provider.as_deref() == Some("minimax")
                && e.model.split_once('-').is_some_and(|(family, suffix)| {
                    family.eq_ignore_ascii_case("deepseek")
                        && !suffix.is_empty()
                        && !suffix.contains('/')
                }) {
                format!("minimax/{}", e.model)
            } else {
                e.model.clone()
            };
            logs.push(LocalLog {
                timestamp_secs: e.timestamp_secs,
                agent_id,
                agent_type: source.into(),
                client,
                agent_name: agent_name.into(),
                event_id: key.clone(),
                session_id,
                session_account: location
                    .filter(|_| source == "codex")
                    .and_then(|loc| self.codex_accounts.get(&loc.session))
                    .map(|account| format!("{account:016x}")),
                project_id: project.map(|p| p.id.clone()),
                project_name: project.map(|p| p.name.clone()),
                provider: e.provider.clone().unwrap_or_else(|| "Unknown".into()),
                plan_type: e.plan_type.clone(),
                plan_label: e.plan_label,
                model,
                prompt_tokens: e.input,
                completion_tokens: e.output,
                cache_read_tokens: e.cache_read,
                cache_write_tokens: e.cache_write,
                cache_write_long_tokens: e.cache_write_long,
                usage_available: (!e.has_tokens()).then_some(false),
                media: e.media.clone(),
                bill: e.bill.clone(),
                total_tokens: e.total.unwrap_or_else(|| {
                    [e.input, e.output, e.cache_read, e.cache_write]
                        .into_iter()
                        .flatten()
                        .fold(0, u64::saturating_add)
                }),
                status: "200".into(),
                origin: None,
                latency_ms: 0,
            });
        }
        logs.sort_unstable_by_key(|log| std::cmp::Reverse(log.timestamp_secs));
        Snapshot {
            logs,
            excluded: Vec::new(),
            warnings,
            scanning: false,
        }
    }
}

#[derive(Default)]
struct Cache {
    imports: [sources::Import; 2],
    history: Option<History>,
    dirty: bool,
    last: Option<(Instant, u64, Snapshot)>,
}

impl Cache {
    fn refresh(&mut self, path: &Path, roots: &[(&str, PathBuf)]) -> Snapshot {
        let mut warnings = BTreeSet::new();
        let history = self.history.get_or_insert_with(|| {
            match File::open(path) {
                Ok(file) => {
                    if let Ok(mut history) =
                        serde_json::from_reader::<_, History>(BufReader::new(file))
                    {
                        // Replay once for old session/project/plan indexes, retaining
                        // historical counters whose sources no longer exist.
                        if !history.plans_indexed
                            || !history.projects_indexed
                            || (history.locations.is_empty()
                                && history.events.keys().any(|id| {
                                    !id.starts_with("media:") && !id.starts_with("minimax:")
                                }))
                        {
                            history.files.clear();
                        } else if !history.media_indexed {
                            // Replay only sessions with known media usage. Avoid
                            // rescanning large text-only histories on upgrade.
                            for (id, event) in &history.events {
                                if is_media_model(&event.model) {
                                    if let Some(loc) = history.locations.get(id) {
                                        history.files.remove(&loc.file);
                                    }
                                }
                            }
                        }
                        return history;
                    }
                }
                Err(e) if e.kind() == io::ErrorKind::NotFound => return History::default(),
                Err(_) => {}
            }
            warnings.insert("cache_error");
            History::default()
        });
        let backfill = (!history.plan_labels_indexed || !history.codex_accounts_indexed)
            && !history.files.is_empty()
            && !history.locations.is_empty();
        self.dirty |= history.scan(roots, &mut warnings);
        if backfill {
            history.backfill_session_metadata();
            self.dirty = true;
        }
        history.projects_indexed = true;
        history.plans_indexed = true;
        history.plan_labels_indexed = true;
        history.codex_accounts_indexed = true;
        history.media_indexed = true;
        if warnings.contains("cache_error") {
            // Keep an unreadable cache intact. It may contain history no longer present on disk.
            let snapshot = history.snapshot(warnings);
            self.history = None;
            return snapshot;
        }
        if self.dirty {
            match serde_json::to_vec(history)
                .map_err(|_| ())
                .and_then(|bytes| {
                    crate::atomic_write_with_rollback(path, &bytes, None).map_err(|_| ())
                }) {
                Ok(()) => self.dirty = false,
                Err(()) => {
                    warnings.insert("cache_error");
                }
            }
        }
        history.snapshot(warnings)
    }
}

#[derive(Default)]
pub struct UsageStore(Arc<Mutex<Cache>>);

pub(crate) fn validate_history(data: &[u8]) -> Result<(), String> {
    serde_json::from_slice::<History>(data)
        .map(|_| ())
        .map_err(|_| "invalid".into())
}

impl UsageStore {
    pub(crate) fn with_storage<T>(
        &self,
        invalidate: bool,
        work: impl FnOnce() -> Result<T, String>,
    ) -> Result<T, String> {
        let mut cache = self.0.lock().map_err(|_| "storage")?;
        // Never drop or back up an out-of-date copy after a failed history write.
        if cache.dirty || cache.imports.iter().any(|i| i.dirty) {
            return Err("unsaved".into());
        }
        let result = work()?;
        if invalidate {
            *cache = Cache::default();
        }
        Ok(result)
    }
}

#[tauri::command]
pub async fn get_local_usage(
    app: tauri::AppHandle,
    store: tauri::State<'_, UsageStore>,
) -> Result<Snapshot, String> {
    read_usage(&app, &store, Duration::from_secs(5), |snapshot, _| {
        snapshot.clone()
    })
    .await
}

pub fn island_updates(
    app: tauri::AppHandle,
    mut quotas: tokio::sync::watch::Receiver<crate::island_quota::Quota>,
) -> tokio::sync::watch::Receiver<IslandUsage> {
    use tauri::Manager;
    let (tx, rx) = tokio::sync::watch::channel(IslandUsage {
        scanning: true,
        ..IslandUsage::default()
    });
    tauri::async_runtime::spawn(async move {
        let store = app.state::<UsageStore>();
        let mut changes = sources::subscribe();
        let mut revision = *changes.borrow();
        loop {
            let latest = *changes.borrow_and_update();
            if revision != latest {
                revision = latest;
                // Clear the previous frame even if the new scan stalls or fails.
                tx.send_replace(IslandUsage {
                    scanning: true,
                    ..Default::default()
                });
            }
            // A permission change can arrive before the quota poller clears its old value.
            let quota = if sources::quota_allowed() && sources::local_allowed() {
                quotas.borrow_and_update().clone()
            } else {
                quotas.mark_unchanged();
                Default::default()
            };
            let result = read_usage(
                &app,
                &store,
                Duration::from_secs(55),
                move |snapshot, checked| snapshot.island_summary(checked, &quota),
            )
            .await;
            if changes.has_changed().unwrap_or(false) || quotas.has_changed().unwrap_or(false) {
                continue;
            }
            let next = match result {
                Ok(data) => data,
                Err(_) => {
                    let mut previous = tx.borrow().clone();
                    previous.failed = true;
                    previous.scanning = false;
                    if previous.checked == 0 {
                        previous.checked = crate::unix_timestamp();
                    }
                    previous
                }
            };
            if tx.send(next).is_err() {
                break;
            }
            tokio::select! {
                _ = tokio::time::sleep(Duration::from_secs(60)) => {},
                result = quotas.changed() => if result.is_err() { break },
                _ = changes.changed() => {},
            }
        }
    });
    rx
}

// Both readers share the same scanner, cursor cache and deduplicated history.
// Project the desired result on a blocking worker, without cloning raw logs for the island.
async fn read_usage<T: Send + 'static>(
    app: &tauri::AppHandle,
    store: &UsageStore,
    max_age: Duration,
    select: impl FnOnce(&Snapshot, u64) -> T + Send + 'static,
) -> Result<T, String> {
    let path = app
        .path_resolver()
        .app_data_dir()
        .ok_or("missing application data directory")?
        .join("usage-v1.json");
    let home = crate::home_dir_path()?;
    let config = |key: &str, fallback: &str| {
        std::env::var_os(key)
            .filter(|s| !s.is_empty())
            .map(PathBuf::from)
            .unwrap_or_else(|| home.join(fallback))
    };
    let codex = config("CODEX_HOME", ".codex");
    let mut roots = vec![
        ("codex", codex.join("sessions")),
        ("codex", codex.join("archived_sessions")),
        (
            "claude",
            config("CLAUDE_CONFIG_DIR", ".claude").join("projects"),
        ),
        ("dsh", home.join(".dsh/sessions")),
        ("media", home.join(".tokentier/media")),
        #[cfg(target_os = "macos")]
        (
            "minimax",
            home.join(".minimax/v2/sqlite/runtime-state.sqlite"),
        ),
    ];
    for root in crate::grok_paths::usage_roots() {
        roots.push(("grokbuild", root));
    }
    let cache = store.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut state = cache
            .lock()
            .map_err(|_| "usage store unavailable".to_string())?;
        if let Some((time, checked, snapshot)) = &state.last {
            if time.elapsed() < max_age {
                return Ok(select(snapshot, *checked));
            }
        }
        let prefs = sources::current();
        let mut snapshot = if prefs.local {
            state.refresh(&path, &roots)
        } else {
            Snapshot::default()
        };
        sources::append(
            &mut snapshot,
            &mut state.imports,
            sources::paths(&home),
            prefs,
            &path,
        );
        let checked = crate::unix_timestamp();
        let data = select(&snapshot, checked);
        state.last = Some((Instant::now(), checked, snapshot));
        Ok(data)
    })
    .await
    .map_err(|_| "usage scan failed".to_string())?
}

#[tauri::command]
pub async fn get_session_messages(
    event_id: String,
    store: tauri::State<'_, UsageStore>,
) -> Result<Transcript, String> {
    let cache = store.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let (location, path) = {
            let state = cache.lock().ok()?;
            if !sources::local_allowed() {
                return None;
            }
            let history = state.history.as_ref()?;
            let location = history.locations.get(&event_id)?;
            (location.clone(), history.paths.get(&location.file)?.clone())
        };
        transcript::read(&path, &location)
            .ok()
            .filter(|_| sources::local_allowed())
    })
    .await
    .ok()
    .flatten()
    .ok_or_else(|| "session unavailable".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn island_bins_only_recent_local_counters_without_transcript_metadata() {
        let now = 1_800_000_000;
        let mut history = History::default();
        for (source, age, total) in [
            ("codex", 1, 13),
            ("dsh", 900, 27),
            ("claude", 901, 8),
            ("codex", 190 * 86_400, 1),
            ("claude", 190 * 86_400 + 1, 3),
        ] {
            history.events.insert(
                format!("{source}:private-{age}"),
                Event {
                    timestamp_secs: now - age,
                    total: Some(total),
                    cache_read: Some(1),
                    model: "/Users/private/model".into(),
                    provider: Some("private-provider".into()),
                    ..Event::default()
                },
            );
        }
        history.events.insert(
            "codex:future".into(),
            Event {
                timestamp_secs: now + 1,
                total: Some(777),
                ..Event::default()
            },
        );
        let snapshot = history.snapshot(BTreeSet::from(["claude_missing"]));
        let usage = snapshot.island_usage(now);
        assert_eq!(
            usage.active_at,
            std::collections::BTreeMap::from([("codex", now - 1)])
        );
        assert_eq!(
            serde_json::to_value(usage).unwrap(),
            serde_json::json!({
                "checked": now, "scanning": false, "failed": false, "partial": false,
                "buckets": [[now - 190 * 86_400, 1, 1], [now - 1800, 8, 1], [now - 900, 40, 2]],
                "models": {"": [[now - 1800, 8, 1], [now - 900, 40, 2]]},
                "agents": {"codex": [[now - 900, 13, 1]], "dsh": [[now - 900, 27, 1]], "claude": [[now - 1800, 8, 1]]},
                "plans": {"": [[now - 1800, 8, 1], [now - 900, 40, 2]]},
                "tasks": {"": [[now - 1800, 8, 1], [now - 900, 40, 2]]}
            })
        );
    }

    #[test]
    fn island_limits_detail_without_losing_small_or_unknown_models_from_totals() {
        let mut history = History::default();
        for index in 0..300 {
            history.events.insert(
                format!("codex:{index}"),
                Event {
                    timestamp_secs: 1_800_000_000,
                    total: Some(1),
                    model: format!("model-{index}"),
                    ..Event::default()
                },
            );
        }
        let mut snapshot = history.snapshot(BTreeSet::new());
        for log in &mut snapshot.logs {
            log.session_id = Some(log.event_id.clone());
        }
        let usage = snapshot.island_usage(1_800_000_000);
        assert_eq!(usage.tasks.len(), 257);
        assert_eq!(usage.tasks[""], [[1_800_000_000, 44, 44]]);
        assert_eq!(usage.models.len(), 257);
        assert_eq!(usage.models[""], [[1_800_000_000, 44, 44]]);
        for field in [1, 2] {
            let sum: u64 = usage.models.values().flatten().map(|row| row[field]).sum();
            assert_eq!(sum, usage.buckets[0][field]);
        }
    }

    #[test]
    fn island_distinguishes_empty_history_from_unreadable_sources() {
        let mut data = Snapshot::default();
        assert!(!data.island_usage(10).failed);
        data.warnings.insert("read_error");
        assert!(data.island_usage(10).failed);
        let mut history = History::default();
        history.events.insert("codex:one".into(), Event::default());
        let usage = history.snapshot(data.warnings).island_usage(10);
        assert!(!usage.failed && usage.partial);
        assert_eq!(usage.buckets, vec![[0, 0, 1]]);
    }

    pub(super) struct Fixture(pub(super) PathBuf);
    impl Fixture {
        pub(super) fn new() -> Self {
            use std::sync::atomic::{AtomicUsize, Ordering};
            static NEXT: AtomicUsize = AtomicUsize::new(0);
            let path = std::env::temp_dir().join(format!(
                "tokentier-usage-{}-{}-{}",
                NEXT.fetch_add(1, Ordering::Relaxed),
                std::process::id(),
                std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .unwrap()
                    .as_nanos()
            ));
            fs::create_dir(&path).unwrap();
            Self(path)
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn message(n: usize) -> String {
        format!(
            "{}\n",
            serde_json::json!({
                "type":"assistant", "timestamp":"2026-06-01T12:03:04.000Z", "requestId":format!("request-{n}"),
                "message":{"id":format!("msg-{n}"),"content":"sensitive text","model":"claude-test",
                    "usage":{"input_tokens":3,"output_tokens":7,"cache_read_input_tokens":2,"cache_creation_input_tokens":1}}
            })
        )
    }

    #[test]
    fn cached_minimax_deepseek_rows_retain_their_route() {
        let mut history = History::default();
        let minimax = Some("minimax");
        let cases = [
            (
                "minimax:a",
                minimax,
                "DeepSeek-Flash",
                "minimax/DeepSeek-Flash",
            ),
            (
                "minimax:b",
                minimax,
                "deepseek-v4-pro",
                "minimax/deepseek-v4-pro",
            ),
            (
                "minimax:c",
                minimax,
                "minimax/DeepSeek-Flash",
                "minimax/DeepSeek-Flash",
            ),
            (
                "minimax:d",
                minimax,
                "MiniMax-M3.1-Flash",
                "MiniMax-M3.1-Flash",
            ),
            ("minimax:e", None, "DeepSeek-Flash", "DeepSeek-Flash"),
            (
                "minimax:f",
                Some("deepseek"),
                "DeepSeek-Flash",
                "DeepSeek-Flash",
            ),
            ("dsh:g", minimax, "DeepSeek-Flash", "DeepSeek-Flash"),
            ("minimax:h", minimax, "DeepSeek-X/other", "DeepSeek-X/other"),
        ];
        for (id, provider, model, _) in cases {
            history.events.insert(
                id.into(),
                Event {
                    provider: provider.map(str::to_owned),
                    model: model.into(),
                    total: Some(42),
                    ..Event::default()
                },
            );
        }
        let cache: History =
            serde_json::from_slice(&serde_json::to_vec(&history).unwrap()).unwrap();
        let snapshot = cache.snapshot(BTreeSet::new());
        assert_eq!(snapshot.logs.len(), cases.len());
        let usage = snapshot.island_usage(1);
        assert_eq!(usage.models["minimax/DeepSeek-Flash"], [[0, 84, 2]]);
        assert_eq!(usage.models["minimax/deepseek-v4-pro"], [[0, 42, 1]]);
        assert_eq!(usage.models["DeepSeek-Flash"], [[0, 126, 3]]);
        assert_eq!(usage.models["MiniMax-M3.1-Flash"], [[0, 42, 1]]);
        assert_eq!(usage.buckets, [[0, 336, 8]]);
        assert!(snapshot.island_usage(31 * 86400 + 1).models.is_empty());
        for (id, provider, model, expected) in cases {
            let row = snapshot.logs.iter().find(|log| log.event_id == id).unwrap();
            assert_eq!(row.model, expected, "{id}");
            assert_eq!(row.provider, provider.unwrap_or("Unknown"));
            assert_eq!(row.total_tokens, 42);
            assert!(row.plan_type.is_none() && row.bill.is_none());
            assert_eq!(cache.events[id].model, model);
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn minimax_import_is_private_incremental_and_shared_with_island() {
        let dir = Fixture::new();
        let db = dir.0.join("runtime-state.sqlite");
        let path = dir.0.join("cache.json");
        let roots = [("minimax", db.clone())];
        let write = |sql: &str| {
            assert!(std::process::Command::new("/usr/bin/sqlite3")
                .args(["-init", "/dev/null", "-batch", "-bail"])
                .arg(&db)
                .arg(sql)
                .status()
                .unwrap()
                .success());
        };
        let mut cache = Cache::default();
        assert!(!cache.refresh(&path, &roots).warnings.contains("read_error"));
        assert!(!db.exists());
        write(
            "CREATE TABLE local_runtime_token_usage(
            id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER, model TEXT, input_tokens INTEGER,
            output_tokens INTEGER, reasoning_tokens INTEGER, cache_read_tokens INTEGER,
            cache_write_tokens INTEGER, cost_usd REAL, raw TEXT);
            INSERT INTO local_runtime_token_usage VALUES
            (1,1797419250473,'minimax/MiniMax-M3.1-Flash',10,7,4,90,2,0,'private-text');",
        );
        let first = cache.refresh(&path, &roots);
        assert_eq!(first.logs.len(), 1);
        let row = &first.logs[0];
        assert_eq!(row.agent_type, "minimax");
        assert_eq!(row.agent_name, "MiniMax Code");
        assert_eq!(row.provider, "minimax");
        assert_eq!(row.model, "MiniMax-M3.1-Flash");
        assert_eq!(row.timestamp_secs, 1_797_419_250);
        assert_eq!(row.prompt_tokens, Some(10));
        assert_eq!(row.completion_tokens, Some(7));
        assert_eq!(
            (row.cache_read_tokens, row.cache_write_tokens),
            (Some(90), Some(2))
        );
        assert_eq!(row.total_tokens, 109);
        assert!(row.session_id.is_none() && row.bill.is_none() && row.plan_type.is_none());
        assert!(!fs::read_to_string(&path).unwrap().contains("private-text"));
        assert_eq!(cache.refresh(&path, &roots).logs.len(), 1);

        write(
            "INSERT INTO local_runtime_token_usage VALUES
            (2,1797419250473,NULL,2,3,0,0,0,0,NULL),
            (3,1797419250474,'bad',-2,3,0,0,0,0,NULL);",
        );
        let second = Cache::default().refresh(&path, &roots);
        assert_eq!(second.logs.len(), 2);
        assert!(second.warnings.contains("malformed"));
        let island = second.island_usage(1_797_419_300);
        assert_eq!(island.buckets, [[1_797_418_800, 114, 2]]);
        assert_eq!(
            island.models["MiniMax-M3.1-Flash"],
            [[1_797_418_800, 109, 1]]
        );
        assert_eq!(island.models[""], [[1_797_418_800, 5, 1]]);

        // A recreated database can reuse row ids for later calls.
        write(
            "DELETE FROM local_runtime_token_usage;
            INSERT INTO local_runtime_token_usage VALUES
            (1,1797419251473,'minimax/MiniMax-M4',1,2,0,0,0,0,NULL);",
        );
        let third = Cache::default().refresh(&path, &roots);
        assert_eq!(third.logs.len(), 3);
        assert_eq!(third.logs[0].total_tokens, 3);
        assert_eq!(Cache::default().refresh(&path, &roots).logs.len(), 3);
    }

    #[test]
    fn media_import_deduplicates_completed_tasks_and_keeps_only_accounting_fields() {
        let dir = Fixture::new();
        let file = dir.0.join("media.jsonl");
        let path = dir.0.join("cache.json");
        let roots = [("media", dir.0.clone())];
        let image = serde_json::json!({
            "timestamp":"2026-12-15T05:00:00Z", "id":"private-id", "model":"gpt-image-1",
            "provider":"OpenAI", "request":{"prompt":"private prompt","n":5},
            "response":{"data":[{"url":"https://private/image"}]},
            "media":{"generatedImages":1, "private":"secret"},
            "billed_amount":"0.0239","billed_currency":"USD"
        });
        let video = serde_json::json!({"provider":"Ark","response":{
            "id":"private-id","status":"succeeded","model":"doubao-seedance-2-0-260128",
            "created_at":1797400000, "resolution":"720p", "usage":{"completion_tokens":1400}
        }, "request":{"content":[{"type":"video_url","video_url":{"url":"https://private/video"}}]}});
        let mut pending = video.clone();
        pending["response"]["status"] = "running".into();
        pending["response"]["id"] = "unbilled".into();
        let invoice = serde_json::json!({"provider":"ark","id":"private-id","timestamp":1797400001,
            "model":"doubao-seedance-2-0-260128","billed_amount":"0.037","billed_currency":"CNY"});
        fs::write(
            &file,
            format!("{image}\n{image}\n{video}\n{pending}\n{invoice}\n"),
        )
        .unwrap();
        for _ in 0..2 {
            let mut cache = Cache::default();
            let snapshot = cache.refresh(&path, &roots);
            assert_eq!(snapshot.logs.len(), 2);
            assert!(!snapshot.warnings.contains("incomplete"));
            assert!(cache.history.unwrap().locations.is_empty());
            let rows = serde_json::to_value(&snapshot.logs).unwrap();
            let (image, video) = (&rows[1], &rows[0]);
            assert_eq!(image["agentType"], "media");
            assert_eq!(image["agentName"], "Media API");
            assert_eq!(image["usageAvailable"], false);
            assert_eq!(image["totalTokens"], 0);
            assert_eq!(image["media"]["generatedImages"], 1);
            assert_eq!(image["billedAmount"], "0.0239");
            assert_eq!(image["billedCurrency"], "USD");
            assert_eq!(image["planType"], "api");
            assert_eq!(video["totalTokens"], 1400);
            assert_eq!(video["completionTokens"], 1400);
            assert_eq!(video["billedAmount"], "0.037");
            assert!(video["promptTokens"].is_null());
            assert_eq!(video["media"]["hasVideoInput"], true);
            for content in [fs::read_to_string(&path).unwrap(), rows.to_string()] {
                assert!(!content.contains("private") && !content.contains("secret"));
            }
        }
    }

    #[test]
    fn media_agent_metadata_replays_from_old_token_caches_without_new_calls() {
        let dir = Fixture::new();
        let path = dir.0.join("cache.json");
        let codex = dir.0.join("codex");
        let claude = dir.0.join("claude");
        fs::create_dir(&codex).unwrap();
        fs::create_dir(&claude).unwrap();
        let roots = [("codex", codex.clone()), ("claude", claude.clone())];
        fs::write(codex.join("rollout.jsonl"), concat!(
            r#"{"type":"session_meta","payload":{"id":"one","model":"gpt-text"}}"#, "\n",
            r#"{"type":"event_msg","timestamp":10,"payload":{"type":"token_count","info":{"last_token_usage":{"model":"gpt-image-1","input_tokens":20,"input_tokens_details":{"image_tokens":15,"text_tokens":5},"output_tokens":10,"total_tokens":30}}}}"#, "\n",
            r#"{"type":"event_msg","timestamp":12,"payload":{"type":"token_count","info":{"last_token_usage":{"model":"whisper-1","seconds":25}}}}"#, "\n"
        )).unwrap();
        fs::write(claude.join("chat.jsonl"), concat!(
            r#"{"type":"assistant","timestamp":11,"message":{"id":"msg","model":"gpt-audio","usage":{"input_tokens":50,"input_tokens_details":{"audio_tokens":42},"output_tokens":8}}}"#, "\n",
            r#"{"type":"assistant","timestamp":13,"message":{"id":"failed","status":"failed","model":"gpt-audio","usage":{"input_tokens":7,"output_tokens":3}}}"#, "\n"
        )).unwrap();
        let initial = Cache::default().refresh(&path, &roots);
        let rows = serde_json::to_value(&initial.logs).unwrap();
        assert_eq!(initial.logs.len(), 3);
        assert_eq!(rows[0]["usageAvailable"], false);
        assert_eq!(rows[0]["media"]["durationSeconds"].as_f64(), Some(25.));
        assert_eq!(rows[1]["media"]["audioInputTokens"], 42);
        assert_eq!(rows[2]["model"], "gpt-image-1");
        assert_eq!(rows[2]["media"]["imageInputTokens"], 15);
        assert_eq!(rows[2]["totalTokens"], 30);

        let mut old: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        old.as_object_mut().unwrap().remove("media_indexed");
        for event in old["events"].as_object_mut().unwrap().values_mut() {
            event.as_object_mut().unwrap().remove("media");
        }
        fs::write(&path, old.to_string()).unwrap();
        let refreshed = Cache::default().refresh(&path, &roots);
        assert_eq!(serde_json::to_value(&refreshed.logs).unwrap(), rows);
    }

    #[test]
    fn media_bills_require_a_valid_amount_and_currency_without_inventing_usage() {
        let dir = Fixture::new();
        let path = dir.0.join("cache.json");
        let roots = [("media", dir.0.clone())];
        fs::write(dir.0.join("media.jsonl"), concat!(
            r#"{"id":"a","model":"whisper-1","timestamp":10,"usage":{"seconds":9},"billed_amount":"-10","billed_currency":"USD"}"#, "\n",
            r#"{"id":"b","model":"tts-1","timestamp":11,"billed_amount":"2","billed_currency":"not-money"}"#, "\n",
            r#"{"id":"c","model":"tts-1","timestamp":12,"billed_amount":"2","billed_currency":"CNY"}"#, "\n",
            r#"{"id":"d","model":"tts-1","timestamp":13,"billed_amount":"2","billed_currency":"USD","status":"failed"}"#, "\n",
            r#"{"model":"tts-1","timestamp":14,"media":{"characters":100}}"#, "\n"
        )).unwrap();
        let snapshot = Cache::default().refresh(&path, &roots);
        let rows = serde_json::to_value(&snapshot.logs).unwrap();
        assert_eq!(snapshot.logs.len(), 2);
        assert_eq!(rows[0]["billedCurrency"], "CNY");
        assert_eq!(rows[0]["usageAvailable"], false);
        assert!(rows[1].get("billedAmount").is_none());
        assert_eq!(rows[1]["media"]["durationSeconds"].as_f64(), Some(9.));
    }

    #[test]
    fn restart_append_partial_truncate_and_private_cache() {
        let dir = Fixture::new();
        let file = dir.0.join("session.jsonl");
        let path = dir.0.join("cache.json");
        let roots = [("claude", dir.0.clone())];
        fs::write(&file, (0..150).map(message).collect::<String>()).unwrap();
        let first = Cache::default().refresh(&path, &roots);
        assert_eq!(first.logs.len(), 150);
        assert_eq!(first.logs[0].total_tokens, 13);
        assert!(first.logs[0].event_id.starts_with("claude:"));
        assert_eq!(first.logs[0].provider, "Unknown");
        let raw = fs::read_to_string(&path).unwrap();
        for secret in ["sensitive text", "session.jsonl", "request-", "msg-"] {
            assert!(!raw.contains(secret));
        }
        let mut cache = Cache::default();
        assert_eq!(cache.refresh(&path, &roots).logs.len(), 150);
        let mut writer = fs::OpenOptions::new().append(true).open(&file).unwrap();
        let next = message(150);
        writer.write_all(&next.as_bytes()[..20]).unwrap();
        assert_eq!(cache.refresh(&path, &roots).logs.len(), 150);
        writer.write_all(&next.as_bytes()[20..]).unwrap();
        assert_eq!(cache.refresh(&path, &roots).logs.len(), 151);
        fs::write(&file, format!("broken\n{}{}", message(150), message(151))).unwrap();
        let updated = cache.refresh(&path, &roots);
        assert_eq!(updated.logs.len(), 152);
        assert!(updated.warnings.contains("malformed"));
        assert_eq!(Cache::default().refresh(&path, &roots).logs.len(), 152);
    }

    #[test]
    fn claude_long_writes_survive_legacy_cache_and_repeated_snapshots() {
        let dir = Fixture::new();
        let file = dir.0.join("session.jsonl");
        let path = dir.0.join("cache.json");
        let roots = [("claude", dir.0.clone())];
        fs::write(&file, message(1)).unwrap();
        Cache::default().refresh(&path, &roots);
        assert!(!fs::read_to_string(&path)
            .unwrap()
            .contains("cache_write_long"));

        let mut row: serde_json::Value = serde_json::from_str(&message(1)).unwrap();
        row["message"]["usage"]["cache_creation"] =
            serde_json::json!({"ephemeral_1h_input_tokens": 1, "ephemeral_5m_input_tokens": 0});
        let mut writer = fs::OpenOptions::new().append(true).open(&file).unwrap();
        writeln!(writer, "{row}\n{row}").unwrap();
        for _ in 0..2 {
            let snapshot = Cache::default().refresh(&path, &roots);
            assert_eq!(snapshot.logs.len(), 1);
            let log = serde_json::to_value(&snapshot.logs[0]).unwrap();
            assert_eq!(log["cacheWriteLongTokens"], 1);
            assert_eq!(log["cacheWriteTokens"], 1);
            assert_eq!(log["totalTokens"], 13);
        }
    }

    #[test]
    fn codex_archival_does_not_double_count() {
        let dir = Fixture::new();
        let path = dir.0.join("cache.json");
        let active = dir.0.join("active");
        let archive = dir.0.join("archive");
        fs::create_dir(&active).unwrap();
        let roots = [("codex", active.clone()), ("codex", archive.clone())];
        let file = active.join("rollout.jsonl");
        let line = |n| {
            format!(
                "{}\n",
                serde_json::json!({"type":"event_msg","timestamp":"2026-01-02T00:00:00Z","payload":{"type":"token_count","info":{"total_token_usage":{"input_tokens":n,"output_tokens":0,"cached_input_tokens":20}}}})
            )
        };
        fs::write(
            &file,
            format!(
                "{}\n{}",
                r#"{"type":"session_meta","payload":{"id":"example"}}"#,
                line(100)
            ),
        )
        .unwrap();
        let snapshot = Cache::default().refresh(&path, &roots);
        assert_eq!(snapshot.logs[0].total_tokens, 100);
        fs::OpenOptions::new()
            .append(true)
            .open(&file)
            .unwrap()
            .write_all(format!("{}{}", line(150), line(150)).as_bytes())
            .unwrap();
        assert_eq!(Cache::default().refresh(&path, &roots).logs.len(), 2);
        fs::create_dir(&archive).unwrap();
        fs::rename(file, archive.join("rollout.jsonl")).unwrap();
        fs::write(archive.join("rollout.jsonl.zst"), "").unwrap();
        let snapshot = Cache::default().refresh(&path, &roots);
        assert!(snapshot.warnings.contains("compressed"));
        assert!(!snapshot.warnings.contains("codex_missing"));
        assert_eq!(
            snapshot.logs.iter().map(|l| l.total_tokens).sum::<u64>(),
            150
        );
    }

    #[test]
    fn total_only_snapshots_preserve_unknown_breakdown() {
        let dir = Fixture::new();
        let rows = [100, 150, 150].map(|total| {
            serde_json::json!({
                "type":"event_msg","timestamp":100,
                "payload":{"type":"token_count","info":{"total_token_usage":{"total_tokens":total}}}
            })
            .to_string()
        });
        fs::write(dir.0.join("events.jsonl"), rows.join("\n")).unwrap();
        let report =
            Cache::default().refresh(&dir.0.join("cache.json"), &[("codex", dir.0.clone())]);
        assert_eq!(report.logs.iter().map(|l| l.total_tokens).sum::<u64>(), 150);
        assert!(report
            .logs
            .iter()
            .all(|l| l.prompt_tokens.is_none() && l.completion_tokens.is_none()));
        assert!(report.warnings.contains("incomplete"));
    }

    #[test]
    fn corrupt_cache_is_not_overwritten() {
        let dir = Fixture::new();
        let path = dir.0.join("cache.json");
        fs::write(&path, "bad").unwrap();
        fs::write(dir.0.join("example.jsonl"), message(1)).unwrap();
        let snapshot = Cache::default().refresh(&path, &[("claude", dir.0.clone())]);
        assert!(snapshot.warnings.contains("cache_error"));
        assert_eq!(snapshot.logs.len(), 1);
        assert_eq!(fs::read_to_string(path).unwrap(), "bad");
    }
    fn transcript(cache: &Cache, id: &str) -> serde_json::Value {
        let history = cache.history.as_ref().unwrap();
        let location = &history.locations[id];
        serde_json::to_value(transcript::read(&history.paths[&location.file], location).unwrap())
            .unwrap()
    }

    #[test]
    fn deepseek_harness_usage_and_visible_transcript_survive_rescan() {
        let dir = Fixture::new();
        let file = dir.0.join("session.v4.jsonl");
        let cache_path = dir.0.join("cache.json");
        let roots = [("dsh", dir.0.clone())];
        let session = concat!(
            r#"{"type":"session","id":"private-session","cwd":"/private/work/app","isSeeded":true}"#,
            "\n",
            r#"{"type":"assistant/message","time":1797325000000,"data":{"message":{"id":"old"},"usage":{"totalTokens":999}}}"#,
            "\n",
            r#"{"type":"session/end-seed"}"#,
            "\n",
            r#"{"type":"request/context","data":{"provider":"deepseek-account","model":"deepseek-flash"}}"#,
            "\n",
            r#"{"type":"user/message","data":{"source":{"kind":"runtime-context"},"role":"user","content":[{"type":"text","text":"private context"}]}}"#,
            "\n",
            r#"{"type":"user/message","time":1797325200000,"data":{"source":{"kind":"user"},"role":"user","content":[{"type":"text","text":"private prompt"}]}}"#,
            "\n",
            r#"{"type":"assistant/attempt","time":1797325200500,"data":{"usage":{"totalTokens":123}}}"#,
            "\n",
            r#"{"type":"assistant/message","time":1797325201000,"data":{"message":{"id":"private-answer","role":"assistant","content":[{"type":"reasoning","text":"hidden"},{"type":"text","text":"private reply"}]},"usage":{"inputTokens":10,"outputTokens":3,"cacheReadTokens":100,"cacheWriteTokens":2,"totalTokens":115}}}"#,
            "\n",
        );
        fs::write(&file, session).unwrap();
        let mut cache = Cache::default();
        let snapshot = cache.refresh(&cache_path, &roots);
        assert_eq!(snapshot.logs.len(), 1);
        let log = &snapshot.logs[0];
        assert_eq!(log.agent_type, "dsh");
        assert_eq!(log.agent_name, "DeepSeek Harness");
        assert_eq!(log.project_name.as_deref(), Some("app"));
        assert_eq!(log.provider, "deepseek");
        assert_eq!(log.model, "deepseek-flash");
        assert_eq!(log.timestamp_secs, 1797325201);
        assert_eq!(log.plan_type, None);
        assert_eq!(
            (
                log.prompt_tokens,
                log.completion_tokens,
                log.cache_read_tokens,
                log.cache_write_tokens,
                log.total_tokens
            ),
            (Some(10), Some(3), Some(100), Some(2), 115)
        );
        assert!(!fs::read_to_string(&cache_path).unwrap().contains("private"));
        let mut restarted = Cache::default();
        assert_eq!(restarted.refresh(&cache_path, &roots).logs.len(), 1);
        let messages = transcript(&restarted, &log.event_id);
        let messages = messages["messages"].as_array().unwrap();
        assert_eq!(messages.len(), 2);
        assert_eq!(messages[0]["text"], "private prompt");
        assert_eq!(messages[1]["text"], "private reply");
        assert_eq!(messages[1]["focused"], true);
        let next = r#"{"type":"assistant/message","time":1797328800000,"data":{"message":{"id":"new","source":{"provider":"deepseek-official","model":"deepseek-pro"}},"usage":{"inputTokens":7,"outputTokens":2}}}"#;
        fs::write(&file, format!("{session}{next}\n{next}\n")).unwrap();
        let updated = restarted.refresh(&cache_path, &roots);
        assert_eq!(updated.logs.len(), 2);
        assert_eq!(updated.logs[0].model, "deepseek-pro");
        assert_eq!(updated.logs[0].total_tokens, 9);
    }

    #[test]
    fn deepseek_compressed_frames_retry_after_incomplete_write() {
        let dir = Fixture::new();
        let file = dir.0.join("session.v4.jsonl.zstd");
        let path = dir.0.join("cache.json");
        let roots = [("dsh", dir.0.clone())];
        let mut cache = Cache::default();
        fs::write(&file, b"broken").unwrap();
        let broken = cache.refresh(&path, &roots);
        assert!(broken.warnings.contains("dsh_compressed"));
        assert!(broken.logs.is_empty());
        let Ok(zstd) = dsh::decoder() else { return };
        let frame = |text: &str| {
            let input = dir.0.join("source.txt");
            fs::write(&input, text).unwrap();
            let output = std::process::Command::new(zstd)
                .arg("-qc")
                .arg(input)
                .output()
                .unwrap();
            assert!(output.status.success());
            output.stdout
        };
        let mut data = frame(concat!(
            r#"{"type":"session","id":"compressed-test"}"#,
            "\n",
            r#"{"type":"assistant/message","seq":1,"time":1797325201000,"data":{"message":{"role":"assistant","content":[{"type":"text","text":"reply"}]},"usage":{"totalTokens":25}}}"#,
            "\n",
        ));
        fs::write(&file, &data).unwrap();
        let first = cache.refresh(&path, &roots);
        assert_eq!(first.logs.len(), 1);
        assert_eq!(
            transcript(&cache, &first.logs[0].event_id)["messages"][0]["text"],
            "reply"
        );
        data.extend(frame(concat!(
            r#"{"type":"assistant/message","seq":2,"time":1797325202000,"data":{"usage":{"totalTokens":16}}}"#, "\n",
        )));
        fs::write(&file, &data[..data.len() - 2]).unwrap();
        let partial = cache.refresh(&path, &roots);
        assert!(partial.warnings.contains("dsh_compressed"));
        assert_eq!(partial.logs.len(), 1);
        fs::write(&file, &data).unwrap();
        let complete = cache.refresh(&path, &roots);
        assert!(!complete.warnings.contains("dsh_compressed"));
        assert_eq!(complete.logs.len(), 2);
        assert_eq!(
            complete
                .logs
                .iter()
                .map(|row| row.total_tokens)
                .sum::<u64>(),
            41
        );
        assert_eq!(Cache::default().refresh(&path, &roots).logs.len(), 2);
    }

    #[test]
    fn grok_build_counts_completed_turns_without_transcripts() {
        let dir = Fixture::new();
        let session = dir.0.join("%2Fprivate%2Fwork%2Fapp").join("sess-1");
        fs::create_dir_all(&session).unwrap();
        let file = session.join("updates.jsonl");
        let cache_path = dir.0.join("cache.json");
        let roots = [("grokbuild", dir.0.clone())];
        fs::write(
            session.join("summary.json"),
            r#"{"info":{"id":"sess-1","cwd":"/private/work/app"},"current_model_id":"grok-4.5-build"}"#,
        )
        .unwrap();
        let turn = concat!(
            r#"{"timestamp":1750000000,"method":"_x.ai/session/update","params":{"sessionId":"sess-1","update":{"sessionUpdate":"turn_completed","prompt_id":"private-prompt","usage":{"inputTokens":100,"outputTokens":20,"cachedReadTokens":40,"cacheCreationTokens":10,"reasoningTokens":8,"totalTokens":120,"modelUsage":{"grok-4.5-build":{"inputTokens":100,"outputTokens":20,"cachedReadTokens":40,"cacheCreationTokens":10,"reasoningTokens":8,"totalTokens":120}}}},"_meta":{"eventId":"evt-1"}}}"#,
            "\n",
        );
        fs::write(
            &file,
            format!(
                "{}{}{}",
                r#"{"timestamp":1749999999,"params":{"update":{"sessionUpdate":"user_message","content":"private prompt"}}}"#,
                "\n",
                turn
            ),
        )
        .unwrap();
        let mut cache = Cache::default();
        let snapshot = cache.refresh(&cache_path, &roots);
        assert_eq!(snapshot.logs.len(), 1);
        let log = &snapshot.logs[0];
        assert_eq!(log.agent_type, "grokbuild");
        assert_eq!(log.agent_name, "Grok Build");
        assert_eq!(log.project_name.as_deref(), Some("app"));
        assert_eq!(log.provider, "xai");
        assert_eq!(log.model, "grok-4.5-build");
        assert_eq!(
            (
                log.prompt_tokens,
                log.completion_tokens,
                log.cache_read_tokens,
                log.cache_write_tokens,
                log.total_tokens
            ),
            (Some(50), Some(20), Some(40), Some(10), 120)
        );
        let cached = fs::read_to_string(&cache_path).unwrap();
        assert!(!cached.contains("private"));
        assert!(!cached.contains("updates.jsonl"));

        let fork = dir.0.join("%2Fprivate%2Fwork%2Ffork").join("sess-2");
        fs::create_dir_all(&fork).unwrap();
        fs::write(
            fork.join("summary.json"),
            r#"{"session_kind":"fork","info":{"id":"sess-2","cwd":"/private/work/fork"}}"#,
        )
        .unwrap();
        fs::write(
            fork.join("updates.jsonl"),
            turn.replace("1750000000", "1750000900"),
        )
        .unwrap();
        let sub = dir.0.join("%2Fprivate%2Fwork%2Fapp").join("sess-sub");
        fs::create_dir_all(&sub).unwrap();
        fs::write(
            sub.join("summary.json"),
            r#"{"session_kind":"subagent","info":{"id":"sess-sub","cwd":"/private/work/app"}}"#,
        )
        .unwrap();
        fs::write(sub.join("updates.jsonl"), turn).unwrap();
        let deduped = cache.refresh(&cache_path, &roots);
        assert_eq!(deduped.logs.len(), 1);
        assert_eq!(deduped.logs[0].timestamp_secs, 1750000000);
        assert_eq!(deduped.logs[0].total_tokens, 120);

        let daemon = dir.0.join("agent-host-daemon").join("sessions").join("desk-1");
        fs::create_dir_all(&daemon).unwrap();
        fs::write(
            daemon.join("summary.json"),
            r#"{"info":{"id":"desk-1","cwd":"/private/work/desktop"},"current_model_id":"grok-4.7"}"#,
        )
        .unwrap();
        fs::write(
            daemon.join("updates.jsonl"),
            turn.replace("1750000000", "1750001800")
                .replace("sess-1", "desk-1")
                .replace("evt-1", "evt-desk")
                .replace("private-prompt", "desk-prompt"),
        )
        .unwrap();
        let desktop = Cache::default().refresh(
            &dir.0.join("daemon-cache.json"),
            &[("grokbuild", dir.0.join("agent-host-daemon").join("sessions"))],
        );
        assert_eq!(desktop.logs.len(), 1);
        assert_eq!(desktop.logs[0].timestamp_secs, 1750001800);
        assert_eq!(desktop.logs[0].agent_type, "grokbuild");

        #[cfg(target_os = "macos")]
        {
            let desktop_session = dir.0.join("agent-host-daemon").join("sessions").join("desk-sqlite");
            fs::create_dir_all(&desktop_session).unwrap();
            fs::write(
                desktop_session.join("meta.json"),
                r#"{"sessionId":"desk-sqlite","createdAtMs":1798136191508,"updatedAtMs":1798160109057,"workspacePaths":["/private/work/desktop"],"title":"private title"}"#,
            )
            .unwrap();
            let db = desktop_session.join("session.sqlite");
            let blob = br#"{"cacheReadTokens":40,"cacheWriteTokens":10,"inputTokens":100,"loop":"local_loop","modelName":"grok-4.7","outputTokens":20,"usedTokens":120,"prompt":"private prompt"}"#;
            let hex: String = blob.iter().map(|b| format!("{b:02X}")).collect();
            let status = std::process::Command::new("/usr/bin/sqlite3")
                .arg(&db)
                .arg(format!(
                    "CREATE TABLE cursorDiskKV(key TEXT, value BLOB); INSERT INTO cursorDiskKV VALUES ('a', X'{hex}'); INSERT INTO cursorDiskKV VALUES ('b', X'{hex}');"
                ))
                .status()
                .unwrap();
            assert!(status.success());
            let sqlite = Cache::default().refresh(
                &dir.0.join("sqlite-cache.json"),
                &[("grokbuild", dir.0.join("agent-host-daemon").join("sessions"))],
            );
            let desktop_log = sqlite.logs.iter().find(|log| log.model == "grok-4.7").unwrap();
            assert_eq!(sqlite.logs.len(), 2);
            assert_eq!(desktop_log.total_tokens, 120);
            assert_eq!(desktop_log.timestamp_secs, 1_798_160_109);
            let cached = fs::read_to_string(dir.0.join("sqlite-cache.json")).unwrap();
            assert!(!cached.contains("private"));
        }
    }

    #[test]
    fn session_boundaries_migration_and_archive() {
        let dir = Fixture::new();
        let path = dir.0.join("cache.json");
        let active = dir.0.join("active");
        let archive = dir.0.join("archive");
        fs::create_dir(&active).unwrap();
        let roots = [("codex", active.clone()), ("codex", archive.clone())];
        let file = active.join("rollout.jsonl");
        fs::write(&file, concat!(
            r#"{"type":"session_meta","payload":{"id":"first"}}"#, "\n",
            r#"{"type":"response_item","payload":{"type":"message","role":"developer","content":"internal"}}"#, "\n",
            r#"{"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"ask"}]}}"#, "\n",
            r#"{"type":"event_msg","timestamp":1,"payload":{"type":"user_message","message":"ask"}}"#, "\n",
            r#"{"type":"event_msg","timestamp":2,"payload":{"type":"agent_message","message":"answer"}}"#, "\n",
            r#"{"type":"event_msg","timestamp":3,"payload":{"type":"token_count","info":{"last_token_usage":{"total_tokens":10}}}}"#, "\n",
            r#"{"type":"session_meta","payload":{"id":"second"}}"#, "\n",
            r#"{"type":"event_msg","timestamp":4,"payload":{"type":"user_message","message":"other"}}"#, "\n",
            r#"{"type":"event_msg","timestamp":5,"payload":{"type":"token_count","info":{"last_token_usage":{"total_tokens":5}}}}"#, "\n"
        )).unwrap();
        let snapshot = Cache::default().refresh(&path, &roots);
        assert_ne!(snapshot.logs[0].session_id, snapshot.logs[1].session_id);
        let raw = fs::read_to_string(&path).unwrap();
        assert!(!raw.contains("answer") && !raw.contains("rollout.jsonl"));
        let mut old: serde_json::Value = serde_json::from_str(&raw).unwrap();
        old.as_object_mut().unwrap().remove("locations");
        fs::write(&path, old.to_string()).unwrap();
        let mut cache = Cache::default();
        assert_eq!(cache.refresh(&path, &roots).logs.len(), 2);
        let id = &snapshot.logs[1].event_id;
        let result = transcript(&cache, id);
        assert_eq!(
            result["messages"],
            serde_json::json!([
                {"role":"user","text":"ask","timestampSecs":1,"focused":false},
                {"role":"assistant","text":"answer","timestampSecs":2,"focused":true}
            ])
        );
        assert_eq!(
            transcript(&cache, &snapshot.logs[0].event_id)["messages"]
                .as_array()
                .unwrap()
                .len(),
            1
        );
        fs::create_dir(&archive).unwrap();
        fs::rename(&file, archive.join("rollout.jsonl")).unwrap();
        assert_eq!(cache.refresh(&path, &roots).logs.len(), 2);
        assert_eq!(transcript(&cache, id), result);
    }

    #[test]
    fn claude_filters_hidden_tool_and_unrelated_messages_and_detects_replacement() {
        let dir = Fixture::new();
        let path = dir.0.join("cache.json");
        let file = dir.0.join("chat.jsonl");
        fs::write(&file,concat!(
            r#"{"type":"user","sessionId":"other","message":{"content":"different session"}}"#, "\n",
            r#"{"type":"user","sessionId":"active","isMeta":true,"message":{"content":"meta"}}"#, "\n",
            r#"{"type":"user","sessionId":"active","message":{"content":"question"}}"#, "\n",
            r#"{"type":"user","sessionId":"active","message":{"content":[{"type":"tool_result","content":"result"}]}}"#, "\n",
            r#"{"type":"assistant","sessionId":"active","timestamp":3,"message":{"id":"msg","usage":{"input_tokens":1},"content":[{"type":"thinking","text":"hidden"},{"type":"text","text":"visible"}]}}"#, "\n"
        )).unwrap();
        let mut cache = Cache::default();
        let snapshot = cache.refresh(&path, &[("claude", dir.0.clone())]);
        let id = &snapshot.logs[0].event_id;
        let result = transcript(&cache, id);
        assert_eq!(result["messages"].as_array().unwrap().len(), 2);
        assert_eq!(result["messages"][0]["text"], "question");
        assert_eq!(result["messages"][1]["text"], "visible");
        assert_eq!(result["messages"][1]["focused"], true);
        fs::write(&file, "x".repeat(800)).unwrap();
        assert!(transcript::read(&file, &cache.history.as_ref().unwrap().locations[id]).is_err());
    }

    #[test]
    fn codex_session_accounts_survive_header_only_upgrade_without_exposing_ids() {
        let dir = Fixture::new();
        let path = dir.0.join("cache.json");
        let roots = [("codex", dir.0.clone())];
        let file = dir.0.join("rollout.jsonl");
        let mut lines = String::new();
        for (index, account) in ["private-A", "private-B", "private-A", ""]
            .iter()
            .enumerate()
        {
            lines.push_str(&format!(r#"{{"type":"session_meta","payload":{{"id":"s{index}","model_provider":"openai","plan_type":"plus","creator_account_id":"{account}"}}}}"#));
            lines.push('\n');
            lines.push_str(&format!(r#"{{"type":"event_msg","timestamp":{},"payload":{{"type":"token_count","info":{{"last_token_usage":{{"total_tokens":10}}}}}}}}"#, index + 1));
            lines.push('\n');
        }
        fs::write(&file, lines).unwrap();
        let read = || serde_json::to_value(Cache::default().refresh(&path, &roots).logs).unwrap();
        let initial = read();
        let key = initial[1]["sessionAccount"].as_str().unwrap();
        assert_eq!(key.len(), 16);
        assert_eq!(initial[3]["sessionAccount"], key);
        assert_ne!(initial[2]["sessionAccount"], key);
        assert!(initial[0].get("sessionAccount").is_none());
        assert!(!initial.to_string().contains("private-"));
        let raw = fs::read_to_string(&path).unwrap();
        assert!(!raw.contains("private-"));
        let mut old: serde_json::Value = serde_json::from_str(&raw).unwrap();
        old.as_object_mut().unwrap().remove("codex_accounts");
        old.as_object_mut()
            .unwrap()
            .remove("codex_accounts_indexed");
        old["locations"][initial[2]["eventId"].as_str().unwrap()]["session_start"] = 0.into();
        fs::write(&path, old.to_string()).unwrap();
        let upgraded = read();
        assert_eq!(upgraded[1]["sessionAccount"], key);
        assert_eq!(upgraded[3]["sessionAccount"], key);
        assert!(upgraded[2].get("sessionAccount").is_none());
        assert_eq!(upgraded, read());
    }

    #[test]
    fn plan_label_upgrade_seeks_only_verified_locations_and_keeps_the_cursor() {
        let dir = Fixture::new();
        let path = dir.0.join("cache.json");
        let roots = [("codex", dir.0.clone())];
        let file = dir.0.join("rollout.jsonl");
        fs::write(&file, concat!(
            r#"{"type":"session_meta","payload":{"id":"one","model_provider":"openai","plan_type":"plus"}}"#, "\n",
            r#"{"type":"event_msg","timestamp":1,"payload":{"type":"token_count","info":{"last_token_usage":{"total_tokens":10}}}}"#, "\n",
            r#"{"type":"event_msg","timestamp":2,"payload":{"type":"token_count","info":{"last_token_usage":{"total_tokens":20}}}}"#, "\n",
            r#"{"type":"event_msg","timestamp":3,"payload":{"type":"token_count","rate_limits":{"plan_type":"promax"},"info":{"last_token_usage":{"total_tokens":30}}}}"#, "\n",
            r#"{"type":"event_msg","timestamp":4,"payload":{"type":"token_count","info":{"last_token_usage":{"total_tokens":40}}}}"#, "\n"
        )).unwrap();
        let initial = Cache::default().refresh(&path, &roots);
        let mut old: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        old.as_object_mut().unwrap().remove("plan_labels_indexed");
        for cursor in old["files"].as_object_mut().unwrap().values_mut() {
            cursor["state"]["session_plan"] = serde_json::Value::Null;
            cursor["state"]
                .as_object_mut()
                .unwrap()
                .remove("session_plan_label");
        }
        for event in old["events"].as_object_mut().unwrap().values_mut() {
            event.as_object_mut().unwrap().remove("plan_label");
        }
        // A replay would reimport this deliberately unindexed row.
        let omitted = &initial.logs[2].event_id;
        old["events"].as_object_mut().unwrap().remove(omitted);
        old["locations"].as_object_mut().unwrap().remove(omitted);
        old["locations"][&initial.logs[0].event_id]["line_hash"] = 0.into();
        fs::write(&path, old.to_string()).unwrap();
        let upgraded = Cache::default().refresh(&path, &roots);
        assert_eq!(upgraded.logs.len(), 3);
        assert_eq!(upgraded.logs[0].plan_label, None);
        assert_eq!(upgraded.logs[1].plan_label, Some("ChatGPT Pro 500"));
        assert_eq!(upgraded.logs[2].plan_label, Some("ChatGPT Plus"));
        let stored: serde_json::Value = serde_json::from_slice(&fs::read(&path).unwrap()).unwrap();
        assert_eq!(stored["plan_labels_indexed"], true);
        let mut append = fs::OpenOptions::new().append(true).open(&file).unwrap();
        append.write_all(b"{\"type\":\"event_msg\",\"timestamp\":5,\"payload\":{\"type\":\"token_count\",\"info\":{\"last_token_usage\":{\"total_tokens\":50}}}}\n").unwrap();
        let resumed = Cache::default().refresh(&path, &roots);
        assert_eq!(resumed.logs.len(), 4);
        assert_eq!(resumed.logs[0].plan_label, Some("ChatGPT Plus"));
    }

    #[test]
    fn old_caches_replay_plan_metadata_without_losing_history() {
        let dir = Fixture::new();
        let path = dir.0.join("cache.json");
        let roots = [("codex", dir.0.clone())];
        fs::write(dir.0.join("rollout.jsonl"), concat!(
            r#"{"type":"session_meta","payload":{"id":"one","cwd":"/private/repo","model_provider":"openai"}}"#, "\n",
            r#"{"type":"event_msg","timestamp":1,"payload":{"type":"token_count","rate_limits":{"plan_type":"pro","other":"private-data"},"info":{"last_token_usage":{"total_tokens":4}}}}"#, "\n"
        )).unwrap();
        let initial = Cache::default().refresh(&path, &roots);
        let expected = serde_json::to_value(&initial.logs).unwrap();
        assert_eq!(expected[0]["planType"], "subscription");
        assert_eq!(expected[0]["planLabel"], "ChatGPT Pro 200");
        let raw = fs::read_to_string(&path).unwrap();
        assert!(!raw.contains("private-data"));
        for index in ["plans_indexed", "plan_labels_indexed"] {
            let mut old: serde_json::Value = serde_json::from_str(&raw).unwrap();
            old.as_object_mut().unwrap().remove(index);
            for event in old["events"].as_object_mut().unwrap().values_mut() {
                if index == "plans_indexed" {
                    event.as_object_mut().unwrap().remove("plan_type");
                }
                event.as_object_mut().unwrap().remove("plan_label");
            }
            fs::write(&path, old.to_string()).unwrap();
            for _ in 0..2 {
                let snapshot = Cache::default().refresh(&path, &roots);
                assert_eq!(serde_json::to_value(&snapshot.logs).unwrap(), expected);
            }
        }
        // A removed source cannot be replayed. Retain counters and discard untrusted labels.
        fs::remove_file(dir.0.join("rollout.jsonl")).unwrap();
        for (legacy, tier) in [
            ("ChatGPT Pro Lite", "ChatGPT Pro 100"),
            ("ChatGPT Pro", "ChatGPT Pro"),
            ("ChatGPT Pro Max", "ChatGPT Pro 500"),
        ] {
            fs::write(&path, raw.replace("ChatGPT Pro 200", legacy)).unwrap();
            let snapshot = Cache::default().refresh(&path, &roots);
            assert_eq!(snapshot.logs.len(), 1);
            assert_eq!(snapshot.logs[0].plan_label, Some(tier));
            assert_eq!(snapshot.logs[0].total_tokens, 4);
        }
        let mut old: serde_json::Value =
            serde_json::from_str(&raw.replace("ChatGPT Pro 200", "private-account")).unwrap();
        old.as_object_mut().unwrap().remove("plan_labels_indexed");
        fs::write(&path, old.to_string()).unwrap();
        let snapshot = Cache::default().refresh(&path, &roots);
        assert_eq!(snapshot.logs.len(), 1);
        assert_eq!(snapshot.logs[0].total_tokens, 4);
        assert_eq!(snapshot.logs[0].plan_label, None);
        assert!(!serde_json::to_string(&snapshot)
            .unwrap()
            .contains("private-account"));
    }

    #[test]
    fn project_index_groups_sources_isolates_names_and_replays_old_cache() {
        let dir = Fixture::new();
        let path = dir.0.join("cache.json");
        let codex = dir.0.join("codex");
        let claude = dir.0.join("claude");
        fs::create_dir(&codex).unwrap();
        fs::create_dir(&claude).unwrap();
        let roots = [("codex", codex.clone()), ("claude", claude.clone())];
        fs::write(codex.join("rollout.jsonl"), concat!(
            r#"{"type":"session_meta","payload":{"id":"one","cwd":"/private/alice/repo"}}"#, "\n",
            r#"{"type":"turn_context","payload":{"cwd":"/private/alice/repo/src"}}"#, "\n",
            r#"{"type":"event_msg","timestamp":1,"payload":{"type":"token_count","info":{"last_token_usage":{"total_tokens":4}}}}"#, "\n",
            r#"{"type":"session_meta","payload":{"id":"two"}}"#, "\n",
            r#"{"type":"turn_context","payload":{"cwd":"/private/bob/repo"}}"#, "\n",
            r#"{"type":"event_msg","timestamp":2,"payload":{"type":"token_count","info":{"last_token_usage":{"total_tokens":7}}}}"#, "\n",
            r#"{"type":"session_meta","payload":{"id":"three"}}"#, "\n",
            r#"{"type":"event_msg","timestamp":3,"payload":{"type":"token_count","info":{"last_token_usage":{"total_tokens":6}}}}"#, "\n"
        )).unwrap();
        fs::write(claude.join("chat.jsonl"), concat!(
            r#"{"type":"user","sessionId":"other","cwd":"/private/bob/other"}"#, "\n",
            r#"{"type":"user","sessionId":"active","cwd":"/private/alice/repo/"}"#, "\n",
            r#"{"type":"assistant","sessionId":"active","timestamp":4,"message":{"id":"msg","usage":{"input_tokens":1}}}"#, "\n"
        )).unwrap();
        let snapshot = Cache::default().refresh(&path, &roots);
        assert_eq!(snapshot.logs.len(), 4);
        let logs = &snapshot.logs;
        assert_eq!(logs[0].project_name.as_deref(), Some("repo"));
        assert_eq!(logs[0].project_id, logs[3].project_id);
        assert!(logs[0].project_id.is_some());
        assert_eq!(logs[1].project_name, None);
        assert_eq!(logs[1].project_id, None);
        assert_eq!(logs[2].project_name.as_deref(), Some("repo"));
        assert_ne!(logs[2].project_id, logs[3].project_id);
        let raw = fs::read_to_string(&path).unwrap();
        assert!(!raw.contains("/private/") && !raw.contains("alice") && !raw.contains("bob"));
        let mut old: serde_json::Value = serde_json::from_str(&raw).unwrap();
        old.as_object_mut().unwrap().remove("projects_indexed");
        old.as_object_mut().unwrap().remove("projects");
        fs::write(&path, old.to_string()).unwrap();
        for _ in 0..2 {
            let restarted = Cache::default().refresh(&path, &roots);
            assert_eq!(
                serde_json::to_value(&restarted.logs).unwrap(),
                serde_json::to_value(logs).unwrap()
            );
        }
    }

    #[test]
    fn long_transcript_retains_focused_message() {
        let dir = Fixture::new();
        let mut cache = Cache::default();
        fs::write(
            dir.0.join("chat.jsonl"),
            (0..200)
                .map(|n| message(n).replace("sensitive text", &format!("reply {n}")))
                .collect::<String>(),
        )
        .unwrap();
        let snapshot = cache.refresh(&dir.0.join("cache.json"), &[("claude", dir.0.clone())]);
        assert_eq!(snapshot.logs.len(), 200);
        let history = cache.history.as_ref().unwrap();
        let mut calls: Vec<_> = history.locations.iter().collect();
        calls.sort_by_key(|(_, location)| location.offset);
        let result = transcript(&cache, calls[20].0);
        assert_eq!(result["truncated"], false);
        let messages = result["messages"].as_array().unwrap();
        assert_eq!(messages.len(), 200);
        for (index, message) in messages.iter().enumerate() {
            assert_eq!(message["text"], format!("reply {index}"));
            assert_eq!(message["focused"], index == 20);
        }
    }
}
