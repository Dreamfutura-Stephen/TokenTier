//! Grok Build desktop writes a per-step context counter, not an account limit.
//! Input includes cache reads. Do not add usedTokens or maxTokens to the split.
use super::{merge::import_label, Event};
use crate::usage_parser::timestamp;
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::{sync::LazyLock, time::SystemTime};

pub(super) const LOG: &str = ".grok/agent-host-daemon/daemon.log";
const PLAIN: &str = "debug @anysphere/agent: Setting token details for client token ring ";
const TIMED: &str = "DEBUG Setting token details for client token ring ";

#[derive(Default, Serialize, Deserialize)]
pub(super) struct Clock {
    last: Option<u64>,
    pub(super) approximate: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Counts {
    model_name: String,
    used_tokens: u64,
    input_tokens: u64,
    output_tokens: u64,
    cache_read_tokens: u64,
    cache_write_tokens: u64,
}

impl Clock {
    pub(super) fn parse(
        &mut self,
        line: &str,
        modified: Option<SystemTime>,
    ) -> Result<Option<Event>, ()> {
        let plain = line.strip_prefix(PLAIN);
        let data = if let Some(body) = plain {
            serde_json::from_str::<Counts>(body).map_err(|_| ())?
        } else {
            let Some((date, rest)) = line.split_once(' ') else {
                return Ok(None);
            };
            if !matches!(
                rest.split_whitespace().next(),
                Some("DEBUG" | "INFO" | "ERROR" | "WARN" | "TRACE")
            ) {
                return Ok(None);
            }
            let Some(at) = timestamp(&serde_json::Value::from(date)) else {
                return Ok(None);
            };
            self.last = Some(at);
            let Some(message) = rest.strip_prefix(TIMED) else {
                return Ok(None);
            };
            let (_, meta) = message.split_once("meta=").ok_or(())?;
            // The timestamped logger prints unquoted object keys. Accept only
            // the flat accounting object after the exact event marker.
            static KEYS: LazyLock<Regex> =
                LazyLock::new(|| Regex::new(r"([,{]\s*)([a-zA-Z]+):").unwrap());
            serde_json::from_str(&KEYS.replace_all(meta, r#"$1"$2":"#)).map_err(|_| ())?
        };
        if data.input_tokens.checked_add(data.output_tokens) != Some(data.used_tokens)
            || data.used_tokens > (1 << 53) - 1
        {
            return Err(());
        }
        let input = data
            .input_tokens
            .checked_sub(data.cache_read_tokens)
            .and_then(|n| n.checked_sub(data.cache_write_tokens))
            .ok_or(())?;
        if data.used_tokens == 0 {
            return Ok(None);
        }
        let model = import_label(&data.model_name).ok_or(())?;
        let timestamp_secs = self
            .last
            .or_else(|| {
                Some(
                    modified?
                        .duration_since(SystemTime::UNIX_EPOCH)
                        .ok()?
                        .as_secs(),
                )
            })
            .ok_or(())?;
        self.approximate |= plain.is_some();
        Ok(Some(Event {
            timestamp_secs,
            model: model.into(),
            input: Some(input),
            output: Some(data.output_tokens),
            cache_read: Some(data.cache_read_tokens),
            cache_write: Some(data.cache_write_tokens),
            total: Some(data.used_tokens),
            ..Default::default()
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::super::{tests::Fixture, Cache};
    use std::{fs, io::Write};

    const LINE: &str = r#"debug @anysphere/agent: Setting token details for client token ring {"loop":"local_loop","action":"userMessageAction","modelName":"grok-4.7","usedTokens":113,"maxTokens":256000,"inputTokens":100,"outputTokens":13,"cacheReadTokens":80,"cacheWriteTokens":5}"#;
    const TIMED: &str = r#"2026-12-22T12:56:20.118Z DEBUG Setting token details for client token ring ctx=private-context meta={loop: "local_loop", action: "backgroundTaskCompletionAction", modelName: "composer-2.5", usedTokens: 93, maxTokens: 200000, inputTokens: 89, outputTokens: 4, cacheReadTokens: 40, cacheWriteTokens: 0}"#;

    #[test]
    fn grokbuild_import_is_incremental_private_and_counts_cache_once() {
        let dir = Fixture::new();
        let path = dir.0.join("daemon.log");
        let roots = [("grokbuild", path.clone())];
        let cache = dir.0.join("cache.json");
        let mut state = Cache::default();
        assert!(!state
            .refresh(&cache, &roots)
            .warnings
            .contains("read_error"));
        assert!(!path.exists());
        fs::write(
            &path,
            format!("2026-12-22T12:56:19.000Z INFO private-text\n{LINE}\n{TIMED}\n{LINE}"),
        )
        .unwrap();
        let snap = state.refresh(&cache, &roots);
        assert_eq!(snap.logs.len(), 2);
        assert_eq!(snap.logs[0].model, "composer-2.5");
        let log = &snap.logs[1];
        assert_eq!(log.agent_name, "Grok Build");
        assert_eq!(log.timestamp_secs + 1, snap.logs[0].timestamp_secs);
        assert_eq!(
            (
                log.prompt_tokens,
                log.cache_read_tokens,
                log.cache_write_tokens,
                log.completion_tokens
            ),
            (Some(15), Some(80), Some(5), Some(13))
        );
        assert_eq!(log.total_tokens, 113);
        assert!(log.session_id.is_none());
        assert!(snap.warnings.contains("grokbuild_time"));
        assert!(!fs::read_to_string(&cache).unwrap().contains("private-"));
        let mut state = Cache::default();
        let mut f = fs::OpenOptions::new().append(true).open(&path).unwrap();
        writeln!(f, "\n{LINE}").unwrap();
        for _ in 0..2 {
            let snap = state.refresh(&cache, &roots);
            assert_eq!(snap.logs.len(), 4);
            assert!(snap.warnings.contains("grokbuild_time"));
            assert_eq!(
                snap.island_usage(snap.logs[0].timestamp_secs).agents["grokbuild"][0][1],
                432
            );
        }
        fs::write(
            &path,
            format!("2026-12-22T14:00:01.000Z INFO newer\n{LINE}\n"),
        )
        .unwrap();
        assert_eq!(state.refresh(&cache, &roots).logs.len(), 5);
    }

    #[test]
    fn grokbuild_ignores_resets_inconsistent_counters_and_unrelated_log_text() {
        let dir = Fixture::new();
        let path = dir.0.join("daemon.log");
        let zero = LINE
            .replace("113", "0")
            .replace("100", "0")
            .replace("13", "0")
            .replace("80", "0")
            .replace(":5}", ":0}");
        fs::write(
            &path,
            format!(
                "{TIMED}\n{zero}\nuser says {LINE}\n{}\n{}\n{}\n",
                LINE.replace("113", "200"),
                LINE.replace("80", "120"),
                LINE.replace("grok-4.7", "sk-private")
            ),
        )
        .unwrap();
        let snap = Cache::default().refresh(&dir.0.join("cache.json"), &[("grokbuild", path)]);
        assert_eq!(snap.logs.len(), 1);
        assert!(snap.warnings.contains("malformed"));
        assert!(!snap.warnings.contains("grokbuild_time"));
    }

    #[test]
    fn grokbuild_excludes_legacy_blob_matches_without_dropping_cli_or_native_calls() {
        use super::super::{fingerprint, Cursor, Event, History, Location};
        let mut history = History::default();
        let file = "grokbuild:session".to_string();
        history.files.insert(
            file.clone(),
            Cursor {
                offset: 1,
                ..Default::default()
            },
        );
        for (id, total) in [("blob", 93), ("example", 120), ("native", 93), ("cli", 93)] {
            let key = format!("grokbuild:{id}");
            history.events.insert(
                key.clone(),
                Event {
                    id: id.to_string(),
                    total: Some(total),
                    model: "grok-4.7".into(),
                    ..Default::default()
                },
            );
            if id != "native" {
                history.locations.insert(
                    key,
                    Location {
                        file: file.clone(),
                        offset: 2,
                        session_start: 100,
                        session: 1,
                        line_hash: if id == "cli" {
                            fingerprint(b"actual turn")
                        } else {
                            fingerprint(id)
                        },
                    },
                );
            }
        }
        let snap = history.snapshot(Default::default());
        assert_eq!(snap.logs.len(), 2);
        assert!(snap
            .logs
            .iter()
            .all(|log| matches!(log.event_id.as_str(), "grokbuild:cli" | "grokbuild:native")));
        assert_eq!(history.events.len(), 4);
    }

    #[test]
    #[ignore = "Read-only check of authorized local Grok Build counters"]
    fn grokbuild_device_totals() {
        use super::super::{sources, History};
        assert!(sources::local_allowed());
        let path = crate::home_dir_path().unwrap().join(super::LOG);
        let mut history = History::default();
        let mut warnings = Default::default();
        let roots = [("grokbuild", path)];
        assert!(history.scan(&roots, &mut warnings));
        assert!(!history.scan(&roots, &mut warnings));
        let snapshot = history.snapshot(warnings);
        assert!(!snapshot.logs.is_empty());
        assert!(!snapshot.warnings.contains("malformed"));
        let mut totals = [0_u64; 5];
        for log in &snapshot.logs {
            assert_eq!(log.agent_type, "grokbuild");
            for (sum, value) in totals.iter_mut().zip([
                log.total_tokens,
                log.prompt_tokens.unwrap(),
                log.cache_read_tokens.unwrap(),
                log.cache_write_tokens.unwrap(),
                log.completion_tokens.unwrap(),
            ]) {
                *sum += value;
            }
        }
        assert_eq!(totals[0], totals[1..].iter().sum::<u64>());
        eprintln!(
            "Grok Build records={} total/fresh/read/write/output={totals:?}",
            snapshot.logs.len()
        );
    }
}
