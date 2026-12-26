//! The local transcript stays canonical. Imports are joined at snapshot time so
//! switching off a source also removes its metadata, including from the island.
use super::*;
use std::collections::HashSet;

pub(super) fn import_label(value: &str) -> Option<&str> {
    let name = island_model(value);
    (!name.is_empty()
        && !name
            .split('/')
            .any(|part| part.get(..3).is_some_and(|p| p.eq_ignore_ascii_case("sk-"))))
    .then_some(name)
}

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct External {
    pub id: u64,
    pub agent: String,
    pub session: Option<u64>,
    pub event: Event,
    pub status: u16,
    pub latency: u64,
    pub first_token: Option<u64>,
    pub account: Option<u64>,
    pub requested_model: Option<String>,
    pub from_session: bool,
    pub response: Option<u64>,
}

#[derive(Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub(super) struct Provenance {
    sources: Vec<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    route_account: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    requested_model: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    first_token_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    excluded_reason: Option<&'static str>,
    // A session importer adds provenance without changing the billing route.
    pub(super) routed: bool,
}

impl External {
    fn log(&self, source: &'static str) -> LocalLog {
        let e = &self.event;
        let name = match self.agent.as_str() {
            "codex" => "Codex",
            "claude" => "Claude Code",
            "dsh" => "DeepSeek Harness",
            "minimax" => "MiniMax Code",
            "grokbuild" => "Grok Build",
            "gemini" => "Gemini CLI",
            "opencode" => "OpenCode",
            other => other,
        };
        let mut row = LocalLog {
            event_id: format!("{source}:{:016x}", self.id),
            session_account: None,
            session_id: self.session.map(|s| format!("{}:{s:016x}", self.agent)),
            project_id: None,
            project_name: None,
            timestamp_secs: e.timestamp_secs,
            agent_id: if source == "magpie" { 6 } else { 7 },
            agent_name: name.to_owned().into(),
            agent_type: self.agent.clone().into(),
            client: None,
            provider: e.provider.clone().unwrap_or_else(|| "Unknown".into()),
            plan_type: e.plan_type.clone(),
            plan_label: e.plan_label,
            model: e.model.clone(),
            prompt_tokens: e.input,
            completion_tokens: e.output,
            cache_read_tokens: e.cache_read,
            cache_write_tokens: e.cache_write,
            cache_write_long_tokens: e.cache_write_long,
            usage_available: (!e.has_tokens()).then_some(false),
            media: None,
            bill: None,
            total_tokens: e.total.unwrap_or_else(|| {
                [e.input, e.output, e.cache_read, e.cache_write]
                    .into_iter()
                    .flatten()
                    .fold(0, u64::saturating_add)
            }),
            latency_ms: 0,
            status: self.status.to_string().into(),
            origin: Some(Box::default()),
        };
        self.enrich(&mut row, source);
        row
    }

    fn enrich(&self, log: &mut LocalLog, source: &'static str) {
        let meta = log.origin.get_or_insert_with(|| {
            Box::new(Provenance {
                sources: vec!["local"],
                ..Default::default()
            })
        });
        if !meta.sources.contains(&source) {
            meta.sources.push(source);
        }
        if self.from_session || meta.routed {
            return;
        }
        meta.routed = true;
        meta.first_token_ms = self.first_token;
        meta.requested_model = self.requested_model.clone();
        meta.route_account = self.account.map(|id| format!("{source}:{id:016x}"));
        // Fill missing billing evidence on a matched transcript, preserving
        // explicit local attribution and the original single usage event.
        if log.plan_type.is_none() {
            log.plan_type.clone_from(&self.event.plan_type);
        }
        log.latency_ms = self.latency;
        log.status = self.status.to_string().into();
        if let Some(provider) = self.event.provider.as_ref() {
            log.provider.clone_from(provider);
        }
        if self.event.model != "unknown" {
            log.model.clone_from(&self.event.model);
        }
    }
}

// Index by short time bucket. Only compare rows from other collectors. Never
// merge two native events or two separate calls with the same usage in a source.
#[derive(Default)]
struct Index {
    buckets: HashMap<(u64, u64), Vec<usize>>,
    responses: HashMap<u64, usize>,
}

fn key(log: &LocalLog) -> (u64, u64) {
    (
        fingerprint(log.agent_type.as_ref()),
        log.timestamp_secs / 30,
    )
}
fn matching_counts(a: &LocalLog, b: &LocalLog) -> bool {
    a.total_tokens == b.total_tokens
        && a.total_tokens > 0
        && a.prompt_tokens == b.prompt_tokens
        && a.completion_tokens == b.completion_tokens
        && a.cache_read_tokens.unwrap_or_default() == b.cache_read_tokens.unwrap_or_default()
        && a.cache_write_tokens.unwrap_or_default() == b.cache_write_tokens.unwrap_or_default()
}

impl Index {
    fn find(
        &self,
        logs: &[LocalLog],
        row: &LocalLog,
        call: &External,
        source: &str,
    ) -> Result<Option<usize>, ()> {
        if let Some(i) = call.response.and_then(|id| self.responses.get(&id)) {
            return Ok(Some(*i));
        }
        let (agent, bin) = key(row);
        let mut best = None;
        let mut ambiguous = false;
        let mut tie = false;
        for t in bin.saturating_sub(10)..=bin + 10 {
            let Some(ids) = self.buckets.get(&(agent, t)) else {
                continue;
            };
            for &i in ids {
                let hit = &logs[i];
                let delta = hit.timestamp_secs.abs_diff(row.timestamp_secs);
                if hit.agent_type != row.agent_type || delta > 300 {
                    continue;
                }
                let same_session = match (&hit.session_id, &row.session_id) {
                    // CC Switch can derive a different ID when importing a native
                    // session. Only the full split and a near-identical timestamp
                    // can establish a match in that case. Distinct live sessions
                    // are always separate, even for simultaneous identical calls.
                    (Some(a), Some(b)) if a == b => true,
                    (Some(_), Some(_)) if !call.from_session || delta > 2 => continue,
                    _ => false,
                };
                // A stream may be logged at dispatch by one source and completion
                // by another. Only extend the window for a matching session.
                if delta > 30 && !same_session {
                    continue;
                }
                let exact = matching_counts(hit, row);
                let same_model = hit.model.eq_ignore_ascii_case(&row.model)
                    || call
                        .requested_model
                        .as_ref()
                        .is_some_and(|m| m.eq_ignore_ascii_case(&hit.model))
                    || (row.agent_type == "minimax"
                        && hit
                            .model
                            .trim_start_matches("minimax/")
                            .eq_ignore_ascii_case(&row.model));
                if delta > 30 && !(exact && same_model) {
                    continue;
                }
                if let Some(meta) = &hit.origin {
                    if meta.sources.contains(&source) {
                        // CC Switch also re-imports native logs. Do not count a
                        // matching session copy alongside that tool's proxy row.
                        if call.from_session && meta.routed && exact && same_model {
                            ambiguous = true;
                        }
                        continue;
                    }
                }
                if exact && same_model && (same_session || delta <= 2) {
                    let rank = (!same_session, delta);
                    if best.is_none_or(|(previous, _)| rank < previous) {
                        best = Some((rank, i));
                        tie = false;
                    } else if best.is_some_and(|(previous, _)| rank == previous) {
                        tie = true;
                    }
                } else if same_session || (same_model && (exact || delta <= 2)) {
                    ambiguous = true;
                }
            }
        }
        match best {
            Some(_) if tie => Err(()),
            Some((_, i)) => Ok(Some(i)),
            None if ambiguous => Err(()),
            None => Ok(None),
        }
    }
}

pub(super) fn combine(snapshot: &mut Snapshot, magpie: &[External], cc: &[External]) {
    if magpie.is_empty() && cc.is_empty() {
        return;
    }
    let mut index = Index::default();
    for (i, log) in snapshot.logs.iter().enumerate() {
        index.buckets.entry(key(log)).or_default().push(i);
    }
    let mut seen = HashSet::new();
    for session in [false, true] {
        for (source, rows) in [("magpie", magpie), ("cc_switch", cc)] {
            for call in rows.iter().filter(|c| c.from_session == session) {
                if !seen.insert((source, call.id)) {
                    continue;
                }
                let mut log = call.log(source);
                let decision = if !(200..300).contains(&call.status) {
                    Err("failed")
                } else if log.usage_available == Some(false) || log.total_tokens == 0 {
                    Err("missing")
                } else {
                    index
                        .find(&snapshot.logs, &log, call, source)
                        .map_err(|_| "ambiguous")
                };
                let i = match decision {
                    Err(reason) => {
                        log.origin.as_mut().unwrap().excluded_reason = Some(reason);
                        snapshot.excluded.push(log);
                        continue;
                    }
                    Ok(Some(i)) => {
                        call.enrich(&mut snapshot.logs[i], source);
                        i
                    }
                    Ok(None) => {
                        let i = snapshot.logs.len();
                        index.buckets.entry(key(&log)).or_default().push(i);
                        snapshot.logs.push(log);
                        i
                    }
                };
                if let Some(response) = call.response {
                    index.responses.insert(response, i);
                }
            }
        }
    }
    snapshot
        .logs
        .sort_unstable_by_key(|l| std::cmp::Reverse(l.timestamp_secs));
}

#[cfg(test)]
mod tests {
    use super::*;
    fn call(id: u64, t: u64) -> External {
        External {
            id,
            session: Some(45),
            agent: "codex".into(),
            status: 200,
            latency: 321,
            account: Some(99),
            event: Event {
                model: "test".into(),
                timestamp_secs: t,
                input: Some(5),
                output: Some(7),
                cache_read: Some(8),
                ..Default::default()
            },
            ..Default::default()
        }
    }
    #[test]
    fn exported_origin_distinguishes_session_copies_from_proxy_calls() {
        let mut session = call(1, 102);
        let mut local = session.log("local");
        local.origin = None;
        session.from_session = true;
        session.enrich(&mut local, "cc_switch");
        assert_eq!(serde_json::to_value(&local).unwrap()["routed"], false);
        call(2, 102).enrich(&mut local, "magpie");
        assert_eq!(serde_json::to_value(&local).unwrap()["routed"], true);
    }

    #[test]
    fn joins_once_without_replacing_the_transcript() {
        let m = call(1, 102);
        let mut local = m.log("local");
        local.origin = None;
        local.event_id = "codex:123".into();
        local.project_id = Some("project".into());
        let mut snapshot = Snapshot {
            logs: vec![local],
            ..Default::default()
        };
        let mut c = call(2, 100);
        c.from_session = true;
        combine(&mut snapshot, &[m.clone(), m], &[c]);
        assert_eq!(snapshot.logs.len(), 1);
        let row = &snapshot.logs[0];
        assert_eq!(row.event_id, "codex:123");
        assert_eq!(row.project_id.as_deref(), Some("project"));
        assert_eq!(
            row.origin.as_ref().unwrap().sources,
            ["local", "magpie", "cc_switch"]
        );
        assert_eq!(snapshot.island_usage(105).buckets, [[0, 20, 1]]);
    }
    #[test]
    fn merged_calls_keep_explicit_billing_without_guessing_from_gateway() {
        let mut proxy = call(1, 102);
        let mut local = proxy.log("local");
        local.origin = None;
        proxy.event.plan_type = Some("api".into());
        let mut snapshot = Snapshot {
            logs: vec![local.clone()],
            ..Default::default()
        };
        combine(&mut snapshot, std::slice::from_ref(&proxy), &[]);
        assert_eq!(snapshot.logs.len(), 1);
        assert_eq!(snapshot.logs[0].plan_type.as_deref(), Some("api"));

        local.plan_type = Some("subscription".into());
        proxy.enrich(&mut local, "magpie");
        assert_eq!(local.plan_type.as_deref(), Some("subscription"));
    }

    #[test]
    fn repeated_equal_requests_survive_and_conflicts_stay_out_of_totals() {
        let mut s = Snapshot::default();
        let mut failed = call(3, 100);
        failed.status = 502;
        let mut conflict = call(4, 102);
        conflict.event.output = Some(31);
        let mut separate = call(6, 100);
        separate.session = Some(46);
        combine(
            &mut s,
            &[call(1, 100), call(2, 101), failed],
            &[conflict, call(5, 100), separate, call(7, 450)],
        );
        assert_eq!(s.logs.len(), 4);
        assert_eq!(s.excluded.len(), 2);
        assert_eq!(s.island_usage(500).buckets, [[0, 80, 4]]);
    }

    #[test]
    fn delayed_stream_needs_matching_session_and_breakdown() {
        let mut s = Snapshot::default();
        let mut unrelated = call(3, 350);
        unrelated.session = None;
        combine(&mut s, &[call(1, 100)], &[call(2, 310), unrelated]);
        assert_eq!(s.logs.len(), 2);
        assert_eq!(
            s.logs[1].origin.as_ref().unwrap().sources,
            ["magpie", "cc_switch"]
        );
    }

    #[test]
    fn session_import_with_an_alternate_id_needs_unique_precise_match() {
        let mut imported = call(3, 100);
        imported.session = Some(91);
        imported.from_session = true;
        let mut s = Snapshot::default();
        combine(&mut s, &[call(1, 100)], &[imported.clone()]);
        assert_eq!(s.logs.len(), 1);
        assert!(s.excluded.is_empty());
        let mut s = Snapshot::default();
        combine(&mut s, &[call(1, 100), call(2, 100)], &[imported]);
        assert_eq!(s.logs.len(), 2);
        assert_eq!(
            s.excluded[0].origin.as_ref().unwrap().excluded_reason,
            Some("ambiguous")
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    #[ignore = "Read-only comparison on a machine with a native history cache and both sources"]
    fn compare_device_counts() {
        let home = crate::home_dir_path().unwrap();
        let cache = File::open(
            home.join("Library/Application Support/com.tokentier.desktop/usage-v1.json"),
        )
        .unwrap();
        let mut history: History = serde_json::from_reader(BufReader::new(cache)).unwrap();
        let mut issues = Default::default();
        history.scan(
            &[
                ("codex", home.join(".codex/sessions")),
                ("codex", home.join(".codex/archived_sessions")),
                ("claude", home.join(".claude/projects")),
                ("grokbuild", home.join(super::super::grokbuild::LOG)),
                (
                    "minimax",
                    home.join(".minimax/v2/sqlite/runtime-state.sqlite"),
                ),
            ],
            &mut issues,
        );
        let mut snapshot = history.snapshot(issues);
        let mut warnings = Default::default();
        let m = super::super::magpie::read(&home.join(".config/magpie/usage.jsonl"), &mut warnings)
            .unwrap();
        let cc =
            super::super::cc_switch::read(&home.join(".cc-switch/cc-switch.db"), &mut warnings)
                .unwrap();
        let original = snapshot.logs.len();
        let now = Instant::now();
        combine(&mut snapshot, &m, &cc);
        let mut counts = BTreeMap::new();
        for row in snapshot.logs.iter().chain(snapshot.excluded.iter()) {
            if let Some(meta) = &row.origin {
                *counts
                    .entry((meta.sources.join("+"), meta.excluded_reason))
                    .or_insert(0usize) += 1;
            }
        }
        eprintln!(
            "native={} magpie={} cc={} merged={} excluded={} elapsed={:?} breakdown={:?}",
            original,
            m.len(),
            cc.len(),
            snapshot.logs.len(),
            snapshot.excluded.len(),
            now.elapsed(),
            counts
        );
        assert!(snapshot.logs.len() >= original);
        assert!(snapshot.logs.len() + snapshot.excluded.len() <= original + m.len() + cc.len());
    }
}
