//! The local request ledger is available even when Magpie isn't running.
//! Never read settings, account secrets, message bodies or proxy debug logs.
use super::{island_model, External};
use crate::usage_parser::{fingerprint, recorded_plan, timestamp, Event};
use serde_json::Value;
use std::{
    collections::BTreeSet,
    fs::File,
    io::{self, BufRead, BufReader, Read},
    path::Path,
};

pub(super) fn read(
    path: &Path,
    warnings: &mut BTreeSet<&'static str>,
) -> io::Result<Vec<External>> {
    let file = match File::open(path) {
        Ok(file) => file,
        Err(err) if err.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(err) => return Err(err),
    };
    // Read a consistent prefix. A concurrent append or replacement is picked
    // up by the next snapshot, without persisting a stale file offset.
    let length = file.metadata()?.len();
    read_lines(BufReader::new(file.take(length)), warnings)
}

fn read_lines(
    mut reader: impl BufRead,
    warnings: &mut BTreeSet<&'static str>,
) -> io::Result<Vec<External>> {
    const MAX_LINE: u64 = 512 * 1024;
    let mut rows = Vec::new();
    let mut line = Vec::new();
    loop {
        line.clear();
        let n = reader
            .by_ref()
            .take(MAX_LINE)
            .read_until(b'\n', &mut line)?;
        if n == 0 {
            break;
        }
        if n as u64 == MAX_LINE && !line.ends_with(b"\n") {
            reader.skip_until(b'\n')?;
            warnings.insert("magpie_partial");
            continue;
        }
        if line.iter().all(u8::is_ascii_whitespace) {
            continue;
        }
        let parsed = match serde_json::from_slice::<Value>(&line) {
            Ok(row) if row["source"] == "probe" || row["kind"] == "probe" => continue,
            Ok(row) => parse(&row),
            // Magpie may be in the middle of writing the final record.
            Err(error) if error.is_eof() && !line.ends_with(b"\n") => break,
            Err(_) => None,
        };
        if let Some(row) = parsed {
            rows.push(row);
        } else {
            warnings.insert("magpie_partial");
        }
    }
    Ok(rows)
}

fn identifier(value: &Value) -> Option<&str> {
    let text = value.as_str()?.trim();
    (!text.is_empty() && text.len() <= 512 && !text.chars().any(char::is_control)).then_some(text)
}

fn model(value: &Value) -> Option<&str> {
    let name = island_model(identifier(value)?);
    (!name.is_empty() && !name.split('/').any(|s| s.starts_with("sk-"))).then_some(name)
}

fn parse(row: &Value) -> Option<External> {
    let source = row["source"].as_str().unwrap_or_default();
    let timestamp_secs = timestamp(&row["t"]).filter(|t| (1..=253_402_300_799).contains(t))?;
    let status = u16::try_from(row["status"].as_u64()?).ok()?;
    if status != 0 && !(100..=599).contains(&status) {
        return None;
    }
    let agent = match model(&row["agent"])
        .unwrap_or_default()
        .to_ascii_lowercase()
        .as_str()
    {
        "claudecode" | "claude-code" | "claude_code" => "claude".into(),
        "mcode" | "minimax-code" => "minimax".into(),
        "deepseek-harness" => "dsh".into(),
        "" => "magpie".into(),
        name => name.to_owned(),
    };
    let provider = model(&row["provider"]).map(str::to_owned);
    let requested = model(&row["req"]).or_else(|| model(&row["model"]));
    let served = model(&row["served"])
        .or_else(|| model(&row["model"]))
        .or(requested)
        .unwrap_or("unknown");
    let session = identifier(&row["native_session"])
        .or_else(|| identifier(&row["session"]))
        .map(fingerprint);
    let response = identifier(&row["response_id"]).map(fingerprint);
    let account = identifier(&row["providerAccount"])
        .or_else(|| identifier(&row["providerKeyId"]))
        .map(fingerprint);
    // req is a model alias, not a unique request ID. route_id is local to the
    // running process, so include the original timestamp at full precision.
    let id = response
        .or_else(|| identifier(&row["request_id"]).map(fingerprint))
        .unwrap_or_else(|| {
            fingerprint((
                row["route_id"].as_u64(),
                &row["t"],
                &agent,
                &provider,
                account,
                session,
                served,
                status,
            ))
        });
    // Magpie's "in" already excludes reads and writes. "reasoning" is a
    // subset of output. Costs in this ledger are estimates, never invoices.
    let mut counts = [None; 4];
    for (count, field) in counts
        .iter_mut()
        .zip(["in", "out", "cache_read", "cache_write"])
    {
        if !row[field].is_null() {
            *count = Some(row[field].as_u64()?);
        }
    }
    if counts.iter().flatten().all(|n| *n == 0) {
        counts = [None; 4];
    }
    let [input, output, cache_read, cache_write] = counts;
    Some(External {
        id,
        agent,
        session,
        event: Event {
            timestamp_secs,
            provider,
            model: served.into(),
            plan_type: recorded_plan(&[row], None),
            input,
            output,
            cache_read,
            cache_write,
            ..Event::default()
        },
        status,
        latency: row["ms"].as_u64().unwrap_or_default(),
        first_token: row["ttft_ms"].as_u64(),
        account,
        requested_model: requested.map(str::to_owned),
        from_session: matches!(source, "session" | "direct") || source.ends_with("_session"),
        response,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn maps_native_sessions_and_keeps_only_accounting_data() {
        let row = json!({
            "t":"2026-12-17T21:14:59.18905+08:00", "status":200, "agent":"codex",
            "session":"proxy-session", "native_session":"real-session",
            "model":"mapped", "served":"actual", "req":"alias", "response_id":"resp-private",
            "provider":"codex", "providerAccount":"private@example.test",
            "host":"private.example", "err":"private text", "providerKeyId":"key-private",
            "ms":1712, "ttft_ms":345, "in":10, "out":50, "reasoning":45,
            "cache_read":400, "cache_write":20, "cost":3.1
        });
        let call = parse(&row).unwrap();
        assert_eq!(call.session, Some(fingerprint("real-session")));
        assert_eq!(call.id, fingerprint("resp-private"));
        assert_eq!(call.account, Some(fingerprint("private@example.test")));
        assert_eq!(call.requested_model.as_deref(), Some("alias"));
        assert_eq!(call.event.model, "actual");
        assert_eq!(
            call.event.timestamp_secs,
            timestamp(&json!("2026-12-17T13:14:59Z")).unwrap()
        );
        assert_eq!((call.latency, call.first_token), (1712, Some(345)));
        assert_eq!((call.event.input, call.event.output), (Some(10), Some(50)));
        assert_eq!(
            (call.event.cache_read, call.event.cache_write),
            (Some(400), Some(20))
        );
        assert!(call.event.bill.is_none() && call.event.plan_type.is_none());
        assert!(!serde_json::to_string(&call.event)
            .unwrap()
            .contains("private"));
    }

    #[test]
    fn skips_probes_and_does_not_treat_missing_usage_as_free_tokens() {
        let data = concat!(
            "{\"source\":\"probe\",\"status\":401}\n",
            "{\"agent\":\"codex\",\"t\":1797400000,\"route_id\":1,\"status\":499,\"in\":0,\"out\":0}\n",
            "{\"agent\":\"codex\",\"t\":1797400000,\"route_id\":2,\"status\":499}\n",
            "{\"agent\":\"codex\",\"t\":1797400000,\"route_id\":3,\"status\":200,\"cache_read\":0}\n",
            "{\"t\":"
        );
        let mut warnings = BTreeSet::new();
        let calls = read_lines(data.as_bytes(), &mut warnings).unwrap();
        assert!(warnings.is_empty());
        assert_eq!(calls.len(), 3);
        assert_ne!(calls[0].id, calls[1].id);
        assert_eq!(calls[0].status, 499);
        assert!(calls.iter().all(|c| !c.event.has_tokens()));
    }

    #[test]
    fn skips_invalid_records_without_losing_other_calls_or_leaking_labels() {
        let data = concat!(
            "not json\n",
            "{\"t\":123,\"status\":200,\"in\":-1}\n",
            "{\"agent\":\"claude-code\",\"t\":123,\"status\":200,\"provider\":\"a@b.org\",",
            "\"req\":\"sk-secret\",\"model\":\"private/../file\",\"out\":33,\"source\":\"direct\"}"
        );
        let mut warnings = BTreeSet::new();
        let calls = read_lines(data.as_bytes(), &mut warnings).unwrap();
        assert!(warnings.contains("magpie_partial"));
        assert_eq!(calls.len(), 1);
        assert_eq!(calls[0].agent, "claude");
        assert!(calls[0].from_session);
        assert_eq!(calls[0].event.output, Some(33));
        assert_eq!(calls[0].event.model, "unknown");
        assert!(calls[0].requested_model.is_none() && calls[0].event.provider.is_none());
    }

    #[test]
    fn rereads_a_completed_tail_and_keeps_distinct_retries() {
        let mut warnings = BTreeSet::new();
        let mut data = String::from(
            r#"{"t":1797400000,"route_id":1,"status":499,"agent":"codex","req":"model","in":5}"#,
        );
        data.push_str("\n{\"t\":1797400000,");
        let before = read_lines(data.as_bytes(), &mut warnings).unwrap();
        assert_eq!(before.len(), 1);
        assert_eq!(before[0].event.input, Some(5));
        data.push_str(r#""route_id":2,"status":200,"agent":"codex","req":"model","in":5}"#);
        let after = read_lines(data.as_bytes(), &mut warnings).unwrap();
        assert_eq!(after.len(), 2);
        assert_eq!(before[0].id, after[0].id);
        assert_ne!(after[0].id, after[1].id);
        assert!(warnings.is_empty());
    }
}
