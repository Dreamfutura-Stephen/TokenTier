//! Projections of the same deduplicated requests. Never forward a transcript,
//! route account, configured URL or arbitrary collector label to the island.
use super::{add_bucket, LocalLog};
use crate::island_quota::{Quota, Window};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

#[derive(Default)]
pub(super) struct Breakdown {
    by_name: BTreeMap<String, Vec<[u64; 3]>>,
    rows: usize,
}

impl Breakdown {
    // Keep the totals even when a high-cardinality source reaches the IPC budget.
    pub(super) fn add(&mut self, name: &str, start: u64, tokens: u64, limit: usize) {
        let current = self.by_name.get(name);
        let new_row = current.and_then(|rows| rows.last()).map(|r| r[0]) != Some(start);
        let overflow =
            (self.by_name.len() >= 256 && current.is_none()) || (self.rows >= limit && new_row);
        let key = if overflow { "" } else { name };
        if !self.by_name.contains_key(key) {
            self.by_name.insert(key.to_owned(), Vec::new());
        }
        let rows = self.by_name.get_mut(key).unwrap();
        let before = rows.len();
        add_bucket(rows, start, tokens);
        self.rows += rows.len() - before;
    }

    pub(super) fn finish(mut self) -> BTreeMap<String, Vec<[u64; 3]>> {
        for rows in self.by_name.values_mut() {
            rows.reverse();
        }
        self.by_name
    }
}

// A client can share the Codex login without being the Codex app. Only use
// explicit client IDs from the native session, never infer from a model or path.
#[derive(Clone, Copy, Serialize, Deserialize)]
pub(super) enum Client {
    Vscode,
    Cursor,
    Windsurf,
    Opencode,
}

impl Client {
    pub(super) fn from_header(payload: &serde_json::Value) -> Option<Self> {
        match payload["originator"]
            .as_str()?
            .to_ascii_lowercase()
            .as_str()
        {
            "codex_vscode" | "vscode" => Some(Self::Vscode),
            "cursor" => Some(Self::Cursor),
            "windsurf" => Some(Self::Windsurf),
            "opencode" => Some(Self::Opencode),
            _ => None,
        }
    }

    pub(super) fn id(self) -> &'static str {
        match self {
            Self::Vscode => "vscode",
            Self::Cursor => "cursor",
            Self::Windsurf => "windsurf",
            Self::Opencode => "opencode",
        }
    }
}

pub(super) fn agent_id(raw: &str) -> &'static str {
    match raw {
        "gemini" => "gemini",
        "agy" => "agy",
        "grokbuild" => "grokbuild",
        "media" => "media",
        _ => crate::island_agent_id(raw).unwrap_or_default(),
    }
}

#[derive(Clone, Default, Serialize)]
struct Counts {
    tokens: u64,
    calls: u64,
    seconds: u64,
    #[serde(skip)]
    last: Option<u64>,
}

impl Counts {
    // The snapshot is newest-first. Concurrent calls occupy the same active minute.
    fn record(&mut self, log: &LocalLog) {
        if self.last.map(|t| t / 60) != Some(log.timestamp_secs / 60) {
            self.seconds += 60;
        }
        self.last = Some(log.timestamp_secs);
        self.tokens = self.tokens.saturating_add(log.total_tokens);
        self.calls += 1;
    }
}

#[derive(Clone, Serialize)]
struct Share {
    minutes: u64,
    reset: u64,
    percent: f64,
    #[serde(flatten)]
    counts: Counts,
}

#[derive(Clone, Serialize)]
pub(crate) struct PlanActivity {
    source: String,
    agent: &'static str,
    recent: bool,
    #[serde(skip)]
    latest: u64,
    #[serde(flatten)]
    counts: Counts,
    windows: Vec<Share>,
}

impl PlanActivity {
    pub(crate) fn at(&self, now: u64) -> Self {
        let mut row = self.clone();
        row.recent = self.latest <= now && now - self.latest <= crate::ISLAND_ACTIVITY_SECS;
        row
    }
}

struct Login<'a> {
    source: String,
    title: String,
    provider: &'a str,
    since: Option<u64>,
    api: bool,
    start: u64,
    windows: Vec<&'a Window>,
    callers: BTreeMap<&'static str, PlanActivity>,
}

pub(super) struct Logins<'a>(BTreeMap<&'static str, Login<'a>>);

fn api_name(provider: &str) -> &'static str {
    match provider {
        "openai" => "OpenAI API",
        "anthropic" => "Anthropic API",
        "minimax" => "MiniMax API",
        "deepseek" => "DeepSeek API",
        "bedrock" => "Amazon Bedrock API",
        "vertex" => "Vertex AI API",
        "foundry" => "Microsoft Foundry API",
        _ => "API",
    }
}

impl<'a> Logins<'a> {
    pub(super) fn new(quota: &'a Quota, now: u64) -> Self {
        let mut logins = BTreeMap::new();
        for (id, default_provider, fallback) in [
            ("codex", "openai", "ChatGPT"),
            ("claude", "anthropic", "Claude"),
            ("minimax", "minimax", "MiniMax"),
            ("mmx", "minimax", "MiniMax CLI"),
        ] {
            let route = quota.routes.iter().find(|r| r.agent_type == id);
            let provider = route.map_or(default_provider, |r| r.provider.as_str());
            let (tier, limits) = quota.subscription(id);
            let tier = tier.or_else(|| route.and_then(|r| r.plan_label));
            let mode = route.and_then(|r| r.plan_type).or_else(|| {
                if id == "codex" && provider == "openai" {
                    quota.mode
                } else {
                    None
                }
            });
            let api = mode == Some("api");
            let windows: Vec<_> = limits
                .iter()
                .filter(|w| {
                    !api && w.remaining <= 100
                        && (1..=31 * 1440).contains(&w.minutes)
                        && w.reset
                            .is_some_and(|reset| reset > now && reset - now <= w.minutes * 60 + 60)
                })
                .collect();
            if !api
                && (provider != default_provider
                    || mode == Some("local")
                    || (tier.is_none() && windows.is_empty() && mode != Some("subscription")))
            {
                continue;
            }
            let start = windows
                .iter()
                .filter_map(|w| Some(w.reset?.saturating_sub(w.minutes * 60)))
                .min()
                .unwrap_or_else(|| now.saturating_sub(86400));
            let (source, title) = if api {
                (
                    format!("local/{id}/{provider}"),
                    api_name(provider).to_owned(),
                )
            } else {
                let title = match (id, tier) {
                    ("minimax", Some(t)) => {
                        format!("MiniMax {}", t.trim_start_matches("M Plan · "))
                    }
                    _ => tier.unwrap_or(fallback).to_owned(),
                };
                (format!("subscription/{id}"), title)
            };
            logins.insert(
                id,
                Login {
                    source,
                    title,
                    provider,
                    since: route.and_then(|r| r.since),
                    api,
                    start,
                    windows,
                    callers: BTreeMap::new(),
                },
            );
        }
        Self(logins)
    }

    pub(super) fn record(&mut self, agent: &'static str, log: &LocalLog) -> &str {
        let owner = agent_id(&log.agent_type);
        let mode = log.plan_type.as_deref();
        let historical = log.plan_label.unwrap_or_else(|| match mode {
            Some("api") => api_name(&log.provider),
            Some("subscription") => match owner {
                "codex" => "ChatGPT",
                "claude" => "Claude",
                "minimax" => "MiniMax",
                _ => "",
            },
            _ => "",
        });
        // Proxy account IDs cannot be equated with an app's own login. The
        // same model (e.g. DeepSeek) may be served by entirely different plans.
        if agent.is_empty() || log.origin.as_ref().is_some_and(|m| m.routed) {
            return historical;
        }
        let Some(login) = self.0.get_mut(owner) else {
            return historical;
        };
        let explicit_provider =
            !log.provider.is_empty() && !log.provider.eq_ignore_ascii_case("unknown");
        if log.timestamp_secs < login.start
            || (explicit_provider && !login.provider.eq_ignore_ascii_case(&log.provider))
            || log.plan_label.is_some_and(|tier| tier != login.title)
            || mode.is_some_and(|m| m != if login.api { "api" } else { "subscription" })
            || (mode.is_none() && login.since.is_some_and(|at| log.timestamp_secs < at))
            || (login.api && !explicit_provider && login.since.is_none())
        {
            return historical;
        }
        let activity = login.callers.entry(agent).or_insert_with(|| PlanActivity {
            source: login.source.clone(),
            agent,
            recent: false,
            latest: log.timestamp_secs,
            counts: Counts::default(),
            windows: login
                .windows
                .iter()
                .map(|w| Share {
                    minutes: w.minutes,
                    reset: w.reset.unwrap(),
                    percent: 0.,
                    counts: Counts::default(),
                })
                .collect(),
        });
        activity.counts.record(log);
        for share in &mut activity.windows {
            if log.timestamp_secs >= share.reset.saturating_sub(share.minutes * 60) {
                share.counts.record(log);
            }
        }
        &login.title
    }

    pub(super) fn finish(self) -> Vec<PlanActivity> {
        let mut output = Vec::new();
        for login in self.0.into_values() {
            let mut rows: Vec<_> = login.callers.into_values().collect();
            for (i, w) in login.windows.iter().enumerate() {
                let total: f64 = rows.iter().map(|r| r.windows[i].counts.tokens as f64).sum();
                for row in &mut rows {
                    let share = &mut row.windows[i];
                    if total > 0. {
                        share.percent =
                            (100 - w.remaining) as f64 * (share.counts.tokens as f64 / total);
                    }
                }
            }
            output.extend(rows);
        }
        output
    }
}

#[cfg(test)]
mod tests {
    use super::super::{tests::Fixture, Cache, History};
    use super::*;
    use crate::usage_parser::Event;
    use serde_json::json;
    use std::{collections::BTreeSet, fs};

    const NOW: u64 = 1_800_000_000;

    fn limits() -> Vec<Window> {
        vec![
            Window {
                minutes: 300,
                reset: Some(NOW + 17_400),
                remaining: 80,
            },
            Window {
                minutes: 10_080,
                reset: Some(NOW + 3_600),
                remaining: 30,
            },
        ]
    }

    #[test]
    fn shared_login_splits_each_window_independently_after_cache_reload() {
        let dir = Fixture::new();
        let file = dir.0.join("rollout.jsonl");
        let roots = [("codex", dir.0.clone())];
        let path = dir.0.join("cache.json");
        let mut lines = String::new();
        // The first session has two calls in one minute, one in an earlier
        // minute and one outside the weekly window. Only the last two are recent.
        for (client, calls) in [
            (
                "private-session-name",
                &[(601201, 501), (601, 30), (9, 4), (3, 6)][..],
            ),
            ("codex_vscode", &[(600, 20), (60, 10)][..]),
        ] {
            lines += &format!(
                "{}\n",
                json!({"type":"session_meta","payload":{"id":client,"originator":client,"model_provider":"openai","plan_type":"pro"}})
            );
            for &(age, tokens) in calls {
                lines += &format!(
                    "{}\n",
                    json!({"type":"event_msg","timestamp":NOW-age,
                    "payload":{"type":"token_count","info":{"last_token_usage":{"total_tokens":tokens}}}})
                );
            }
        }
        fs::write(&file, lines).unwrap();
        let quota = Quota::test_subscription("codex", "ChatGPT Pro", limits());
        for _ in 0..2 {
            let snapshot = Cache::default().refresh(&path, &roots);
            let data = snapshot.island_summary(NOW, &quota);
            assert_eq!(data.activity.len(), 2);
            assert_eq!(data.agents.len(), 2);
            assert_eq!(data.plans.len(), 1);
            let codex = data.activity[0].at(NOW);
            assert!(codex.recent && !codex.at(NOW + 301).recent);
            assert_eq!(codex.source, "subscription/codex");
            assert_eq!(
                (
                    codex.counts.tokens,
                    codex.counts.calls,
                    codex.counts.seconds
                ),
                (40, 3, 120)
            );
            assert_eq!(codex.windows[0].counts.tokens, 10);
            assert_eq!(codex.windows[0].percent, 5.);
            assert_eq!(codex.windows[1].percent, 40.);
            let other = &data.activity[1];
            assert_eq!(other.agent, "vscode");
            assert_eq!(other.windows[0].percent, 15.);
            assert_eq!(other.windows[1].percent, 30.);
            let payload = json!({"usage": data, "planActivity": data.activity});
            assert_eq!(payload["planActivity"][0]["windows"][1]["tokens"], 40);
            assert!(payload["usage"].get("activity").is_none());
            assert!(!payload.to_string().contains("private-session-name"));
        }
    }

    #[test]
    fn minimax_route_stays_separate_from_api_and_expired_limits() {
        let mut history = History::default();
        for (key, provider, mode) in [
            ("minimax:a", "minimax", None),
            ("minimax:b", "minimax", Some("api")),
            ("minimax:c", "deepseek", None),
            ("dsh:a", "deepseek", Some("api")),
        ] {
            history.events.insert(
                key.into(),
                Event {
                    timestamp_secs: NOW - 750,
                    total: Some(11),
                    provider: Some(provider.into()),
                    plan_type: mode.map(String::from),
                    model: "DeepSeek-Flash".into(),
                    ..Default::default()
                },
            );
        }
        let snapshot = history.snapshot(BTreeSet::new());
        let mut windows = limits();
        windows.push(Window {
            minutes: 300,
            remaining: 99,
            reset: Some(NOW),
        });
        let quota = Quota::test_subscription("minimax", "M Plan · Build", windows);
        let usage = snapshot.island_summary(NOW, &quota);
        assert_eq!(usage.activity.len(), 1);
        let row = usage.activity[0].at(NOW);
        assert_eq!(row.source, "subscription/minimax");
        assert_eq!(row.counts.tokens, 11);
        assert!(!row.recent);
        assert_eq!(row.windows.len(), 2);
        assert_eq!(row.windows[0].percent, 0.);
        assert_eq!(row.windows[1].percent, 70.);
        assert_eq!(usage.plans["MiniMax Build"][0][1], 11);
        for dim in [&usage.plans, &usage.models, &usage.agents] {
            assert_eq!(dim.values().flatten().map(|row| row[1]).sum::<u64>(), 44);
        }
        assert!(snapshot.island_usage(NOW).activity.is_empty());
    }

    #[test]
    fn changed_tiers_proxy_records_and_other_api_logins_are_not_reassigned() {
        let mut history = History::default();
        for (i, label) in [Some("ChatGPT Plus"), None, None, None]
            .into_iter()
            .enumerate()
        {
            history.events.insert(
                format!("codex:{i}"),
                Event {
                    timestamp_secs: NOW - i as u64,
                    total: Some(4),
                    provider: Some("openai".into()),
                    plan_type: Some(
                        if label.is_some() {
                            "subscription"
                        } else {
                            "api"
                        }
                        .into(),
                    ),
                    plan_label: label,
                    ..Default::default()
                },
            );
        }
        let mut snapshot = history.snapshot(BTreeSet::new());
        snapshot.logs[1].origin = Some(Box::default());
        snapshot.logs[1].origin.as_mut().unwrap().routed = true;
        snapshot.logs[2].provider = "private".into();
        let mut quota = Quota::test_subscription("codex", "ChatGPT Pro", limits());
        assert!(snapshot.island_summary(NOW, &quota).activity.is_empty());
        quota.mode = Some("api");
        let usage = snapshot.island_summary(NOW, &quota);
        assert_eq!(usage.activity.len(), 1);
        assert_eq!(usage.activity[0].source, "local/codex/openai");
        assert!(usage.activity[0].windows.is_empty());
        assert_eq!(usage.activity[0].counts.calls, 1);
        assert_eq!(usage.plans["ChatGPT Plus"][0][1], 4);
        assert!(!json!(usage).to_string().contains("private"));
    }
}
