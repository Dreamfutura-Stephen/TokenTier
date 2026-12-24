//! Grok Build completed turns. Read usage counters and session labels only.
use super::{fingerprint, Event, Location, Project};
use crate::usage_parser::{label, timestamp};
use serde_json::Value;
use std::{
    fs,
    io::{self, BufRead},
    path::Path,
};

pub(super) struct Meta {
    pub session: u64,
    pub project: Option<Project>,
    pub model: Option<String>,
    pub skip: bool,
}

pub(super) fn load_meta(updates: &Path) -> io::Result<Meta> {
    let session_dir = updates.parent().unwrap_or(updates);
    let fallback_id = session_dir
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("unknown");
    let mut session = fingerprint(fallback_id);
    let mut project = session_dir
        .parent()
        .and_then(|dir| dir.file_name())
        .and_then(|name| name.to_str())
        .and_then(|name| Project::from_cwd(&Value::String(decode_segment(name))));
    let mut model = None;
    let mut skip = false;
    let summary = session_dir.join("summary.json");
    match fs::read(&summary) {
        Ok(bytes) => {
            let row: Value = serde_json::from_slice(&bytes)?;
            // Subagent usage is already folded into the coordinator turn.
            // A corrupt summary might hide that marker, so fail closed.
            skip = row["session_kind"]
                .as_str()
                .is_some_and(|kind| kind.starts_with("subagent"));
            if let Some(id) = label(&row["info"]["id"]) {
                session = fingerprint(id);
            }
            if let Some(found) = Project::from_cwd(&row["info"]["cwd"])
                .or_else(|| Project::from_cwd(&row["cwd"]))
                .or_else(|| Project::from_cwd(&row["git_root_dir"]))
            {
                project = Some(found);
            }
            model = label(&row["current_model_id"]);
        }
        Err(error) if error.kind() == io::ErrorKind::NotFound => {}
        Err(error) => return Err(error),
    }
    Ok(Meta {
        session,
        project,
        model,
        skip,
    })
}

pub(super) fn parse_turns(
    reader: &mut dyn BufRead,
    file: &str,
    meta: &Meta,
    mut offset: u64,
) -> io::Result<(Vec<(Event, Location)>, u64, bool)> {
    let mut entries = Vec::new();
    let mut malformed = false;
    let mut line = Vec::new();
    loop {
        line.clear();
        let size = reader.read_until(b'\n', &mut line)?;
        if size == 0 {
            break;
        }
        // A writer may be partway through its last line. Retry it next poll.
        if line.last() != Some(&b'\n') {
            break;
        }
        let at = offset;
        offset += size as u64;
        if !contains(&line, br#""turn_completed""#) {
            continue;
        }
        let Ok(row) = serde_json::from_slice::<Value>(&line) else {
            malformed = true;
            continue;
        };
        for event in turns(&row, meta) {
            entries.push((
                event,
                Location {
                    file: file.to_owned(),
                    offset: at,
                    line_hash: fingerprint(line.trim_ascii_end()),
                    session_start: 0,
                    session: meta.session,
                },
            ));
        }
    }
    Ok((entries, offset, malformed))
}

fn turns(row: &Value, meta: &Meta) -> Vec<Event> {
    let update = &row["params"]["update"];
    if update["sessionUpdate"] != "turn_completed" {
        return Vec::new();
    }
    let usage = &update["usage"];
    if !usage.is_object() {
        return Vec::new();
    }
    let Some(timestamp_secs) = timestamp_of(row) else {
        return Vec::new();
    };
    let prompt = label(&update["prompt_id"]).or_else(|| label(&row["params"]["_meta"]["eventId"]));
    let models = usage
        .get("modelUsage")
        .or_else(|| usage.get("model_usage"))
        .and_then(Value::as_object)
        .filter(|models| !models.is_empty());
    let rows: Vec<(String, &Value)> = match models {
        Some(models) => models
            .iter()
            .map(|(name, value)| (name.clone(), value))
            .collect(),
        None => vec![(
            meta.model.clone().unwrap_or_else(|| "unknown".into()),
            usage,
        )],
    };
    rows.into_iter()
        .filter_map(|(model, value)| event(value, &model, prompt.as_deref(), timestamp_secs, meta))
        .collect()
}

fn event(
    usage: &Value,
    model: &str,
    prompt: Option<&str>,
    timestamp_secs: u64,
    meta: &Meta,
) -> Option<Event> {
    let input = count(field(usage, "inputTokens", "input_tokens"));
    let output = count(field(usage, "outputTokens", "output_tokens"));
    let read = count(field(usage, "cachedReadTokens", "cached_read_tokens")).unwrap_or(0);
    let write = count(field(usage, "cacheCreationTokens", "cache_creation_tokens")).unwrap_or(0);
    let recorded = count(field(usage, "totalTokens", "total_tokens"));
    let (uncached, cache_read, cache_write, total) = match (input, output, recorded) {
        (Some(input), output, recorded) => {
            // Grok inputTokens already includes cache reads and writes.
            let (uncached, cache_read, cache_write) = split_input(input, read, write);
            let output = output.unwrap_or(0);
            let total = recorded.unwrap_or_else(|| {
                uncached
                    .saturating_add(output)
                    .saturating_add(cache_read)
                    .saturating_add(cache_write)
            });
            (Some(uncached), Some(cache_read), Some(cache_write), Some(total))
        }
        (None, Some(output), recorded) => (None, None, None, recorded.or(Some(output))),
        (None, None, Some(total)) => (None, None, None, Some(total)),
        _ => return None,
    };
    let event = Event {
        id: format!(
            "{:016x}",
            match prompt {
                Some(prompt) => fingerprint(("grokbuild", prompt, model)),
                None => fingerprint((
                    "grokbuild",
                    meta.session,
                    timestamp_secs,
                    model,
                    uncached,
                    output,
                    cache_read,
                    cache_write,
                    total
                )),
            }
        ),
        timestamp_secs,
        provider: Some("xai".into()),
        model: label(&Value::String(model.to_owned())).unwrap_or_else(|| "unknown".into()),
        input: uncached,
        output,
        cache_read,
        cache_write,
        total,
        ..Event::default()
    };
    [
        event.total,
        event.input,
        event.output,
        event.cache_read,
        event.cache_write,
    ]
    .into_iter()
    .flatten()
    .any(|count| count > 0)
    .then_some(event)
}

fn timestamp_of(row: &Value) -> Option<u64> {
    timestamp(&row["params"]["_meta"]["agentTimestampMs"]).or_else(|| timestamp(&row["timestamp"]))
}

fn split_input(input: u64, read: u64, write: u64) -> (u64, u64, u64) {
    let cache_read = read.min(input);
    let rest = input - cache_read;
    let cache_write = write.min(rest);
    (rest - cache_write, cache_read, cache_write)
}

fn field<'a>(value: &'a Value, camel: &str, snake: &str) -> &'a Value {
    let camel = &value[camel];
    if camel.is_null() {
        &value[snake]
    } else {
        camel
    }
}

fn count(value: &Value) -> Option<u64> {
    value
        .as_u64()
        .or_else(|| value.as_i64().and_then(|n| u64::try_from(n).ok()))
}

fn contains(line: &[u8], needle: &[u8]) -> bool {
    line.windows(needle.len()).any(|window| window == needle)
}

fn decode_segment(raw: &str) -> String {
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            if let (Some(hi), Some(lo)) = (from_hex(bytes[i + 1]), from_hex(bytes[i + 2])) {
                out.push((hi << 4) | lo);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8(out).unwrap_or_else(|_| raw.to_owned())
}

fn from_hex(byte: u8) -> Option<u8> {
    match byte {
        b'0'..=b'9' => Some(byte - b'0'),
        b'a'..=b'f' => Some(byte - b'a' + 10),
        b'A'..=b'F' => Some(byte - b'A' + 10),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    fn meta() -> Meta {
        Meta {
            session: 1,
            project: None,
            model: Some("grok-4.5-build".into()),
            skip: false,
        }
    }

    #[test]
    fn splits_inclusive_input_and_ignores_reasoning() {
        let line = concat!(
            r#"{"timestamp":1750000000,"params":{"sessionId":"sess-1","update":{"sessionUpdate":"turn_completed","prompt_id":"p1","usage":{"inputTokens":100,"outputTokens":20,"cachedReadTokens":40,"cacheCreationTokens":10,"reasoningTokens":8,"totalTokens":120,"modelUsage":{"grok-4.5-build":{"inputTokens":100,"outputTokens":20,"cachedReadTokens":40,"cacheCreationTokens":10,"reasoningTokens":8,"totalTokens":120}}}},"_meta":{"eventId":"evt-1"}}}"#,
            "\n"
        );
        let (entries, _, malformed) =
            parse_turns(&mut Cursor::new(line), "file", &meta(), 0).unwrap();
        assert!(!malformed);
        assert_eq!(entries.len(), 1);
        let event = &entries[0].0;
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
        assert_eq!(event.timestamp_secs, 1750000000);
        assert_eq!(event.provider.as_deref(), Some("xai"));
        assert!(!serde_json::to_string(event).unwrap().contains("p1"));
    }

    #[test]
    fn skips_incomplete_turns_and_retries_a_partial_line() {
        let complete = concat!(
            r#"{"timestamp":1,"params":{"update":{"sessionUpdate":"user_message","content":"private prompt"}}}"#,
            "\n",
            r#"{"timestamp":2,"params":{"update":{"sessionUpdate":"turn_completed","prompt_id":"p2"}}}"#,
            "\n",
        );
        let partial = format!(
            "{complete}{}",
            r#"{"timestamp":3,"params":{"update":{"sessionUpdate":"turn_completed""#
        );
        let (entries, offset, _) =
            parse_turns(&mut Cursor::new(partial.as_bytes()), "file", &meta(), 0).unwrap();
        assert!(entries.is_empty());
        assert_eq!(offset, complete.len() as u64);
    }
}
