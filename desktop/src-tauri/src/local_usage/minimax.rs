//! MiniMax Code writes one counter row per request. Read committed WAL entries as well
//! as the main database, without touching sessions, credentials or raw responses.
use super::{Event, History};
use crate::usage_parser::{fingerprint, label};
use serde_json::Value;
use std::{collections::BTreeSet, io, path::Path, process::Command};

const PAGE: usize = 4096;

fn rows(path: &Path, after: u64, stamp: u64) -> io::Result<Vec<Value>> {
    // Only integer checkpoints enter the query. If the database was replaced or
    // compacted, replay from its first row and deduplicate against existing history.
    let sql = format!(
        "SELECT id, CASE WHEN typeof(ts) = 'integer' AND ts > 0 THEN ts ELSE 0 END AS ts,
                CASE WHEN typeof(model) = 'text' AND length(model) <= 256 THEN model END AS model,
                input_tokens, output_tokens, cache_read_tokens, cache_write_tokens
         FROM local_runtime_token_usage
         WHERE id > COALESCE((SELECT id FROM local_runtime_token_usage
                               WHERE id = {after} AND (ts = {stamp} OR {stamp} = 0)), 0)
         ORDER BY id LIMIT {PAGE}"
    );
    let output = Command::new("/usr/bin/sqlite3")
        .args([
            "-init",
            "/dev/null",
            "-batch",
            "-bail",
            "-safe",
            "-readonly",
            "-json",
        ])
        .arg(path)
        .arg(sql)
        .output()?;
    if !output.status.success() {
        return Err(io::Error::other("MiniMax usage unavailable"));
    }
    if output.stdout.is_empty() {
        return Ok(Vec::new());
    }
    Ok(serde_json::from_slice(&output.stdout)?)
}

fn event(row: &Value, stamp: u64) -> Option<Event> {
    let model = label(&row["model"]).unwrap_or_else(|| "unknown".into());
    let (provider, model) = match model.split_once('/') {
        Some((prefix, id)) if prefix.eq_ignore_ascii_case("minimax") && !id.is_empty() => {
            (Some("minimax".into()), id.to_owned())
        }
        _ => (None, model),
    };
    // Input excludes cache reads and writes. Don't add reasoning again on top of output.
    // cost_usd is not a confirmed invoice, and says nothing about the user's plan.
    let input = row["input_tokens"].as_u64()?;
    let output = row["output_tokens"].as_u64()?;
    let read = row["cache_read_tokens"].as_u64()?;
    let write = row["cache_write_tokens"].as_u64()?;
    let total = input
        .checked_add(output)?
        .checked_add(read)?
        .checked_add(write)?;
    if total > (1 << 53) - 1 || !(1_000_000_000_000..10_000_000_000_000).contains(&stamp) {
        return None;
    }
    Some(Event {
        timestamp_secs: stamp / 1000,
        model,
        provider,
        input: Some(input),
        output: Some(output),
        cache_read: Some(read),
        cache_write: Some(write),
        total: Some(total),
        ..Event::default()
    })
}

pub(super) fn import(
    history: &mut History,
    path: &Path,
    warnings: &mut BTreeSet<&'static str>,
) -> io::Result<bool> {
    match path.symlink_metadata() {
        Err(e) if e.kind() == io::ErrorKind::NotFound => return Ok(false),
        Ok(meta) if !meta.is_file() => return Ok(false),
        Err(e) => return Err(e),
        _ => {}
    }
    let key = format!("minimax:{:x}", fingerprint(path));
    let cursor = history.files.entry(key).or_default();
    let mut changed = false;
    loop {
        let page = rows(path, cursor.offset, cursor.anchor)?;
        for row in &page {
            let id = row["id"].as_u64().ok_or(io::ErrorKind::InvalidData)?;
            let stamp = row["ts"].as_u64().ok_or(io::ErrorKind::InvalidData)?;
            cursor.offset = id;
            cursor.anchor = stamp;
            changed = true;
            if let Some(event) = event(row, stamp) {
                let key = format!("minimax:{:016x}", fingerprint((id, stamp)));
                history.events.insert(key, event);
            } else {
                cursor.malformed = true;
            }
        }
        if page.len() < PAGE {
            break;
        }
    }
    if cursor.malformed {
        warnings.insert("malformed");
    }
    Ok(changed)
}

#[cfg(test)]
#[test]
#[ignore = "requires a local MiniMax Code installation with recorded usage"]
fn live_usage() {
    let path = crate::home_dir_path()
        .unwrap()
        .join(".minimax/v2/sqlite/runtime-state.sqlite");
    let mut history = History::default();
    let mut warnings = BTreeSet::new();
    assert!(import(&mut history, &path, &mut warnings).unwrap());
    assert!(!history.events.is_empty());
    let snapshot = history.snapshot(warnings);
    let tokens: u64 = snapshot.logs.iter().map(|row| row.total_tokens).sum();
    println!(
        "MiniMax Code: {} calls, {tokens} tokens",
        snapshot.logs.len()
    );
}
