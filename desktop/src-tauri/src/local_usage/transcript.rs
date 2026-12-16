//! Read one local conversation on demand, retaining only its visible messages.
use super::fingerprint;
use crate::usage_parser::timestamp;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    fs::{self, File},
    io::{self, BufRead, BufReader, Read, Seek, SeekFrom},
    path::Path,
};

#[derive(Clone, Serialize, Deserialize)]
pub(super) struct Location {
    pub file: String,
    pub offset: u64,
    pub line_hash: u64,
    pub session_start: u64,
    pub session: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Message {
    role: &'static str,
    text: String,
    timestamp_secs: Option<u64>,
    focused: bool,
}

#[derive(Serialize)]
pub struct Transcript {
    messages: Vec<Message>,
    truncated: bool,
}

pub(super) fn claude_session(row: &Value) -> Option<u64> {
    row["sessionId"]
        .as_str()
        .filter(|s| !s.is_empty())
        .map(fingerprint)
}

// Whitelist visible conversation text. Never include tool inputs, tool results,
// reasoning, system/developer messages, or raw records as a fallback.
fn visible(row: &Value, source: &str) -> Option<(&'static str, String, bool)> {
    if row["isMeta"] == true || row["isCompactSummary"] == true {
        return None;
    }
    let payload = &row["payload"];
    let kind = row["type"].as_str()?;
    if source == "codex" && kind == "event_msg" {
        let role = match payload["type"].as_str()? {
            "user_message" => "user",
            "agent_message" => "assistant",
            _ => return None,
        };
        return visible_text(role, payload["message"].as_str()?.to_owned(), true);
    }
    let message = if source == "dsh" {
        let data = &row["data"];
        match kind {
            "user/message" if data["source"]["kind"] == "user" => data,
            "assistant/message" => &data["message"],
            _ => return None,
        }
    } else if source == "codex" {
        if kind != "response_item" || payload["type"] != "message" {
            return None;
        }
        payload
    } else {
        if !matches!(kind, "user" | "assistant") || row["toolUseResult"].is_object() {
            return None;
        }
        &row["message"]
    };
    let role = match message["role"].as_str().unwrap_or(kind) {
        "user" => "user",
        "assistant" => "assistant",
        _ => return None,
    };
    let content = &message["content"];
    let text = match content.as_str() {
        Some(s) => s.to_owned(),
        None => content
            .as_array()?
            .iter()
            .filter_map(|block| match block["type"].as_str()? {
                "text" | "input_text" | "output_text" => block["text"].as_str(),
                _ => None,
            })
            .collect::<Vec<_>>()
            .join("\n"),
    };
    visible_text(role, text, false)
}

fn visible_text(
    role: &'static str,
    text: String,
    event: bool,
) -> Option<(&'static str, String, bool)> {
    if text.trim().is_empty() {
        return None;
    }
    if role == "user"
        && [
            "<environment_context>",
            "<permissions instructions>",
            "# AGENTS.md instructions",
            "<system-reminder>",
            "<local-command-",
        ]
        .iter()
        .any(|prefix| text.trim_start().starts_with(prefix))
    {
        return None;
    }
    Some((role, text, event))
}

pub(super) fn read(path: &Path, location: &Location) -> io::Result<Transcript> {
    if !fs::symlink_metadata(path)?.is_file() {
        return Err(io::ErrorKind::InvalidData.into());
    }
    if location.file.starts_with("dsh:") {
        return super::dsh::read(path, |reader| scan(reader, path, location));
    }
    let mut file = File::open(path)?;
    let length = file.metadata()?.len();
    if location.offset < location.session_start || location.offset >= length {
        return Err(io::ErrorKind::InvalidData.into());
    }
    file.seek(SeekFrom::Start(location.session_start))?;
    // Bound the scan to the file snapshot even while new messages are being appended.
    let reader = BufReader::new(file.take(length - location.session_start));
    scan(reader, path, location)
}

fn scan(mut reader: impl BufRead, path: &Path, location: &Location) -> io::Result<Transcript> {
    let invalid = || io::Error::from(io::ErrorKind::InvalidData);
    let source = location.file.split_once(':').ok_or_else(invalid)?.0;
    let fallback = fingerprint(path);
    let mut offset = location.session_start;
    let mut verified = false;
    let mut messages: Vec<Message> = Vec::new();
    let mut focus = 0;
    let mut unmatched = None;
    let mut line = Vec::new();
    loop {
        line.clear();
        let size = reader.read_until(b'\n', &mut line)?;
        if size == 0 {
            break;
        }
        let at = offset;
        offset += size as u64;
        let Ok(row) = serde_json::from_slice::<Value>(&line) else {
            continue;
        };
        if source == "codex" && row["type"] == "session_meta" {
            if at != location.session_start {
                break;
            }
            if row["payload"]["id"]
                .as_str()
                .is_some_and(|id| fingerprint(id) != location.session)
            {
                return Err(invalid());
            }
        }
        if source == "dsh"
            && at == 0
            && (row["type"] != "session"
                || row["id"].as_str().map(fingerprint) != Some(location.session))
        {
            return Err(invalid());
        }
        if source == "claude" && claude_session(&row).unwrap_or(fallback) != location.session {
            continue;
        }
        if at == location.offset {
            if fingerprint(line.trim_ascii_end()) != location.line_hash {
                return Err(invalid());
            }
            verified = true;
        }
        let Some((role, text, event)) = visible(&row, source) else {
            continue;
        };
        let time = timestamp(&row[if source == "dsh" { "time" } else { "timestamp" }]);
        // Pair adjacent event/item representations exactly once. Repeated turns and
        // response-only messages remain visible, including those before compaction.
        if let Some(last) = messages.last_mut() {
            if unmatched == Some(!event) && last.role == role && last.text == text {
                if event {
                    last.timestamp_secs = time.or(last.timestamp_secs);
                }
                unmatched = None;
                continue;
            }
        }
        unmatched = Some(event);
        if at <= location.offset {
            focus = messages.len();
        }
        messages.push(Message {
            role,
            text,
            timestamp_secs: time,
            focused: false,
        });
    }
    if !verified {
        return Err(invalid());
    }
    if let Some(message) = messages.get_mut(focus) {
        message.focused = true;
    }
    Ok(Transcript {
        messages,
        truncated: false,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_long_messages_and_mixed_codex_turns_on_both_sides_of_target() {
        let text = "多字节".repeat(50_000);
        let item = serde_json::json!({"type":"response_item","payload":{"type":"message","role":"assistant","content":"same"}});
        let event = serde_json::json!({"type":"event_msg","payload":{"type":"agent_message","message":"same"}});
        let only_item = serde_json::json!({"type":"response_item","payload":{"type":"message","role":"assistant","content":text}});
        let hidden = serde_json::json!({"type":"event_msg","payload":{"type":"user_message","message":"<environment_context>private"}});
        let target = r#"{"type":"event_msg","payload":{"type":"token_count"}}"#;
        let before = format!("{only_item}\n{hidden}\n{item}\n{event}\n");
        let input = format!("{before}{target}\n{event}\n{item}\n{only_item}\n");
        let location = Location {
            file: "codex:example".into(),
            session: 0,
            session_start: 0,
            offset: before.len() as u64,
            line_hash: fingerprint(target.as_bytes()),
        };
        let result = scan(input.as_bytes(), Path::new("example"), &location).unwrap();
        assert!(!result.truncated);
        assert_eq!(result.messages.len(), 4);
        assert_eq!(result.messages[0].text, text);
        assert_eq!(result.messages[3].text, text);
        assert!(result.messages[1].focused);
        assert_eq!(result.messages[2].text, "same");
    }
}
