//! DeepSeek Harness v4. Read completed model messages, not attempts or session totals.
use super::{fingerprint, Event, Location, Project};
use crate::usage_parser::{label, recorded_plan, timestamp};
use serde_json::Value;
use std::{
    fs::File,
    io::{self, BufRead, BufReader},
    path::Path,
    process::{Command, Stdio},
};

pub(super) struct Session {
    pub id: u64,
    pub project: Option<Project>,
    pub entries: Vec<(Event, Location)>,
}

// Finder-launched apps do not inherit a shell's Homebrew PATH. Pass the already
// opened file on stdin and stream the output without writing plaintext to disk.
pub(super) fn decoder() -> io::Result<&'static Path> {
    [
        "/usr/bin/zstd",
        "/opt/homebrew/bin/zstd",
        "/usr/local/bin/zstd",
    ]
    .into_iter()
    .map(Path::new)
    .find(|p| p.is_file())
    .ok_or_else(|| io::ErrorKind::NotFound.into())
}

pub(super) fn read<T>(
    path: &Path,
    parse: impl FnOnce(&mut dyn BufRead) -> io::Result<T>,
) -> io::Result<T> {
    let file = File::open(path)?;
    if path.extension().is_some_and(|e| e == "jsonl") {
        return parse(&mut BufReader::new(file));
    }
    let mut child = Command::new(decoder()?)
        .env_clear()
        .arg("-qdc")
        .stdin(file)
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()?;
    let result = parse(&mut BufReader::new(
        child.stdout.take().expect("piped stdout"),
    ));
    if !child.wait()?.success() {
        return Err(io::ErrorKind::InvalidData.into());
    }
    result
}

pub(super) fn parse(reader: &mut dyn BufRead, file: &str) -> io::Result<Session> {
    let mut line = Vec::new();
    let mut offset = reader.read_until(b'\n', &mut line)? as u64;
    let header: Value = serde_json::from_slice(&line)?;
    if header["type"] != "session" {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let id = fingerprint(label(&header["id"]).ok_or(io::ErrorKind::InvalidData)?);
    let mut session = Session {
        id,
        project: Project::from_cwd(&header["cwd"]),
        entries: Vec::new(),
    };
    let mut seeded = header["isSeeded"] == true;
    let mut context = Value::Null;
    loop {
        line.clear();
        let size = reader.read_until(b'\n', &mut line)?;
        if size == 0 {
            break;
        }
        let at = offset;
        offset += size as u64;
        let mut row: Value = serde_json::from_slice(&line)?;
        match row["type"].as_str() {
            Some("session/end-seed") => seeded = false,
            Some("request/context") => context = row["data"].take(),
            Some("assistant/message") if !seeded => {
                if let Some(event) = usage(&row, &context, id) {
                    session.entries.push((
                        event,
                        Location {
                            file: file.to_owned(),
                            offset: at,
                            line_hash: fingerprint(line.trim_ascii_end()),
                            session_start: 0,
                            session: id,
                        },
                    ));
                }
            }
            _ => {}
        }
    }
    Ok(session)
}

fn usage(row: &Value, context: &Value, session: u64) -> Option<Event> {
    let data = &row["data"];
    let message = &data["message"];
    let source = &message["source"];
    let usage = &data["usage"];
    let id = match label(&message["id"]) {
        Some(id) => fingerprint(id),
        None => fingerprint((session, row["seq"].as_u64()?)),
    };
    let provider = source["provider"]
        .as_str()
        .or_else(|| context["provider"].as_str());
    let event = Event {
        id: format!("{id:016x}"),
        timestamp_secs: timestamp(&row["time"])?,
        provider: match provider {
            Some("deepseek-account" | "deepseek-official" | "deepseek") => Some("deepseek".into()),
            _ => None,
        },
        plan_type: recorded_plan(&[source, data, usage], None),
        model: label(&source["model"])
            .or_else(|| label(&context["model"]))
            .unwrap_or_else(|| "unknown".into()),
        // Harness inputTokens already excludes cache reads and writes.
        input: usage["inputTokens"].as_u64(),
        output: usage["outputTokens"].as_u64(),
        cache_read: usage["cacheReadTokens"].as_u64(),
        cache_write: usage["cacheWriteTokens"].as_u64(),
        total: usage["totalTokens"].as_u64(),
        ..Event::default()
    };
    event.has_tokens().then_some(event)
}
