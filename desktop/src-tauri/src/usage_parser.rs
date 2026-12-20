//! Read only accounting fields from a single local session record.
//! A cursor belongs to one file and must be saved with its byte offset.
use crate::media_usage::{self, MediaUsage};
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::hash_map::DefaultHasher;
use std::hash::{Hash, Hasher};
use std::sync::OnceLock;

// Cache records use static labels from the allowlist, never slices borrowed from the input.
pub(crate) type PlanLabel = &'static str;

#[derive(Clone, Default, Serialize, Deserialize)]
pub struct Event {
    pub id: String,
    pub timestamp_secs: u64,
    pub model: String,
    pub provider: Option<String>,
    pub plan_type: Option<String>,
    #[serde(
        default,
        deserialize_with = "read_plan_label",
        skip_serializing_if = "Option::is_none"
    )]
    pub plan_label: Option<PlanLabel>,
    /// Uncached input. Cached tokens must only be counted once.
    pub input: Option<u64>,
    pub output: Option<u64>,
    pub total: Option<u64>,
    pub cache_read: Option<u64>,
    pub cache_write: Option<u64>,
    /// Subset of cache_write billed at the 1-hour rate, never an additional token count.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cache_write_long: Option<u64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub media: Option<Box<MediaUsage>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub bill: Option<Box<Bill>>,
}

impl Event {
    pub fn has_tokens(&self) -> bool {
        [
            self.total,
            self.input,
            self.output,
            self.cache_read,
            self.cache_write,
        ]
        .iter()
        .any(Option::is_some)
    }
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Bill {
    pub billed_amount: String,
    pub billed_currency: String,
}

#[derive(Clone, Default, Serialize, Deserialize)]
pub struct ParseState {
    session: Option<u64>,
    model: Option<String>,
    provider: Option<String>,
    session_plan: Option<String>,
    #[serde(
        default,
        deserialize_with = "read_plan_label",
        skip_serializing_if = "Option::is_none"
    )]
    session_plan_label: Option<PlanLabel>,
    previous: Option<Counts>,
    sequence: u64,
}

impl ParseState {
    // Parse only the indexed session header. Never change the cumulative counters or
    // sequence of the persisted cursor while restoring its tier for future appends.
    pub fn indexed_session(&mut self, line: &str, id: u64) -> Self {
        let mut header = Self::default();
        let _ = parse_checked(line, "codex", &mut header);
        if header.session != Some(id) {
            return Self::default();
        }
        if self.session == Some(id)
            && self.provider == header.provider
            && header.session_plan_label.is_some()
            && (self.session_plan.is_none() || self.session_plan == header.session_plan)
        {
            self.session_plan.clone_from(&header.session_plan);
            self.session_plan_label = header.session_plan_label;
        }
        header
    }
}

#[derive(Clone, Default, PartialEq, Hash, Serialize, Deserialize)]
struct Counts {
    input: Option<u64>,
    output: Option<u64>,
    cached: Option<u64>,
    total: Option<u64>,
}

impl Counts {
    fn read(value: &Value) -> Option<Self> {
        let counts = Self {
            input: value["input_tokens"].as_u64(),
            output: value["output_tokens"].as_u64(),
            cached: value["cached_input_tokens"].as_u64(),
            total: value["total_tokens"].as_u64(),
        };
        (counts != Self::default()).then_some(counts)
    }

    fn advance(&self, last: &Self) -> Self {
        let add = |a: Option<u64>, b: Option<u64>| a?.checked_add(b?);
        Self {
            input: add(self.input, last.input),
            output: add(self.output, last.output),
            cached: add(self.cached, last.cached),
            total: add(self.total, last.total),
        }
    }

    fn delta(&self, previous: &Self) -> Option<Self> {
        let diff = |new: Option<u64>, old: Option<u64>| match (new, old) {
            (Some(current), Some(prev)) => current.checked_sub(prev).map(Some),
            (None, None) => Some(None),
            _ => None,
        };
        // A counter reset or a changed set of fields starts a new baseline.
        Some(Self {
            input: diff(self.input, previous.input)?,
            output: diff(self.output, previous.output)?,
            cached: diff(self.cached, previous.cached)?,
            total: diff(self.total, previous.total)?,
        })
    }
}

pub(crate) fn fingerprint(key: impl Hash) -> u64 {
    let mut hash = DefaultHasher::new();
    key.hash(&mut hash);
    hash.finish()
}

pub(crate) fn label(value: &Value) -> Option<String> {
    let text = value.as_str()?.trim();
    (!text.is_empty() && text.len() <= 256 && !text.chars().any(char::is_control))
        .then(|| text.to_owned())
}

// Do not forward arbitrary account fields, limit names or unrecognized plan IDs.
pub(crate) fn codex_plan(id: &str) -> Option<PlanLabel> {
    let id = id.trim().to_ascii_lowercase();
    // An old display label lacks the tier evidence of Codex's wire ID "pro".
    if id == "chatgpt pro" {
        return Some("ChatGPT Pro");
    }
    Some(match id.strip_prefix("chatgpt ").unwrap_or(&id) {
        "free" => "ChatGPT Free",
        "go" => "ChatGPT Go",
        "plus" => "ChatGPT Plus",
        // Codex has distinct wire IDs for each personal Pro tier. These labels
        // are also the keys used by the island and the monthly price catalog.
        "prolite" | "pro_lite" | "pro-lite" | "pro lite" | "pro100" | "pro 100" | "pro_100"
        | "pro-100" => "ChatGPT Pro 100",
        "pro" | "pro200" | "pro 200" | "pro_200" | "pro-200" => "ChatGPT Pro 200",
        "promax" | "pro_max" | "pro-max" | "pro max" | "pro500" | "pro 500" | "pro_500"
        | "pro-500" => "ChatGPT Pro 500",
        "team" => "ChatGPT Team",
        "business" | "self_serve_business_prolite" | "self_serve_business_usage_based" => {
            "ChatGPT Business"
        }
        "enterprise" | "enterprise_cbp_automation" | "enterprise_cbp_usage_based" | "ent26" => {
            "ChatGPT Enterprise"
        }
        "edu" => "ChatGPT Edu",
        "edu_plus" | "edu plus" => "ChatGPT Edu Plus",
        "edu_pro" | "edu pro" => "ChatGPT Edu Pro",
        "api" | "api_key" | "apikey" | "pay_as_you_go" => "OpenAI API",
        _ => return None,
    })
}

pub(crate) fn claude_plan(id: &str, rate_tier: Option<&str>) -> Option<PlanLabel> {
    let id = id.trim().to_ascii_lowercase();
    Some(match id.strip_prefix("claude ").unwrap_or(&id) {
        "pro" => "Claude Pro",
        "ultra" => "Claude Ultra",
        "max" => match rate_tier {
            Some("default_claude_max_5x") => "Claude Max 5x",
            Some("default_claude_max_20x") => "Claude Max 20x",
            _ => "Claude Max",
        },
        "max_5x" | "max5x" | "max-5x" | "max 5x" => "Claude Max 5x",
        "max_20x" | "max20x" | "max-20x" | "max 20x" => "Claude Max 20x",
        "team" => "Claude Team",
        "enterprise" => "Claude Enterprise",
        _ => return None,
    })
}

// Revalidate labels on cache reload too. Never deserialize account-provided free text as a label.
fn read_plan_label<'de, D: serde::Deserializer<'de>>(d: D) -> Result<Option<PlanLabel>, D::Error> {
    let value = Option::<String>::deserialize(d)?;
    Ok(value.as_deref().and_then(|id| {
        // Only the exact labels emitted by previous versions may be migrated.
        if matches!(id, "ChatGPT Pro Lite" | "ChatGPT Pro Max") {
            return codex_plan(id);
        }
        codex_plan(id)
            .or_else(|| claude_plan(id, None))
            .filter(|&label| label == id && !matches!(label, "ChatGPT Free" | "OpenAI API"))
    }))
}

pub(crate) fn plan_mode(value: &str) -> Option<&'static str> {
    match value.trim().to_ascii_lowercase().as_str() {
        "subscription" | "codingplan" => Some("subscription"),
        "api" | "api_key" | "apikey" | "pay_as_you_go" => Some("api"),
        "trial" => Some("trial"),
        "local" => Some("local"),
        id => match codex_plan(id).or_else(|| claude_plan(id, None)) {
            None | Some("ChatGPT Free" | "OpenAI API") => None,
            Some(_) => Some("subscription"),
        },
    }
}

const PLAN_FIELDS: [&str; 4] = [
    "plan_type",
    "planType",
    "subscription_type",
    "subscriptionType",
];

// Only inspect explicit billing fields. A provider, model name, or service tier
// can be shared by several billing modes.
pub(crate) fn recorded_plan(fields: &[&Value], fallback: Option<&str>) -> Option<String> {
    let mut mode = None;
    for row in fields {
        for candidate in PLAN_FIELDS
            .into_iter()
            .chain(["billing_type", "billingType", "auth_mode", "authMode"])
            .filter_map(|key| row[key].as_str().and_then(plan_mode))
            .chain((row["isSubscription"] == true).then_some("subscription"))
            .chain((row["isApiKey"] == true).then_some("api"))
        {
            if mode.is_some_and(|found| found != candidate) {
                return None;
            }
            mode = Some(candidate);
        }
    }
    mode.or(fallback).map(str::to_owned)
}

// A concrete historical tier requires an official route and unambiguous metadata.
// Never infer it from today's login. An explicit event overrides session metadata.
fn recorded_billing(
    fields: &[&Value],
    provider: Option<&str>,
    official: &str,
    session: Option<&ParseState>,
) -> (Option<String>, Option<PlanLabel>) {
    let fallback = session.filter(|s| {
        s.session_plan.is_some()
            && !fields
                .iter()
                .any(|row| PLAN_FIELDS.iter().any(|key| row[*key].is_string()))
    });
    let mode = recorded_plan(fields, fallback.and_then(|s| s.session_plan.as_deref()));
    if mode.as_deref() != Some("subscription")
        || provider.is_some_and(|p| !p.eq_ignore_ascii_case(official))
    {
        return (mode, None);
    }
    let mut label = fallback.and_then(|s| s.session_plan_label);
    for row in fields {
        for id in PLAN_FIELDS.iter().filter_map(|key| row[*key].as_str()) {
            let candidate = if official == "openai" {
                codex_plan(id)
            } else {
                claude_plan(
                    id,
                    row["rateLimitTier"]
                        .as_str()
                        .or_else(|| row["rate_limit_tier"].as_str()),
                )
            };
            if let Some(name) = candidate {
                if matches!(name, "ChatGPT Free" | "OpenAI API")
                    || label.is_some_and(|other| other != name)
                {
                    return (mode, None);
                }
                label = Some(name);
            }
        }
    }
    (mode, label)
}

pub fn parse_checked(
    line: &str,
    source: &str,
    state: &mut ParseState,
) -> Result<Option<Event>, serde_json::Error> {
    let row: Value = serde_json::from_str(line)?;
    Ok(parse_row(&row, source, state))
}

fn parse_row(row: &Value, source: &str, state: &mut ParseState) -> Option<Event> {
    let mut event = match source {
        "codex" => codex(row, state)?,
        "claude" => claude(row)?,
        _ => return None,
    };
    if !event.has_tokens() && event.media.is_none() {
        return None;
    }
    if media_usage::is_media_model(&event.model) {
        let (response, usage) = if source == "codex" {
            (&row["payload"], &row["payload"]["info"]["last_token_usage"])
        } else {
            (&row["message"], &row["message"]["usage"])
        };
        if ![row, response, usage]
            .into_iter()
            .all(media_usage::completed)
        {
            return None;
        }
    }
    if event.model.is_empty() {
        event.model = "unknown".into();
    }
    Some(event)
}

fn codex(row: &Value, state: &mut ParseState) -> Option<Event> {
    let payload = &row["payload"];
    match row["type"].as_str()? {
        "session_meta" => {
            let session = label(&payload["id"]).map(fingerprint);
            if state.session != session {
                *state = ParseState {
                    session,
                    ..Default::default()
                };
            }
            state.provider = label(&payload["model_provider"]);
            (state.session_plan, state.session_plan_label) = recorded_billing(
                &[payload, &payload["rate_limits"]],
                state.provider.as_deref(),
                "openai",
                None,
            );
            state.model = label(&payload["model"]);
            return None;
        }
        "turn_context" => {
            state.model = label(&payload["model"]).or_else(|| label(&payload["settings"]["model"]));
            return None;
        }
        "event_msg" if payload["type"] == "token_count" => {}
        _ => return None,
    }
    let timestamp_secs = timestamp(&row["timestamp"])?;
    let info = &payload["info"];
    let usage = &info["last_token_usage"];
    let model = label(&usage["model"])
        .or_else(|| label(&info["model"]))
        .or_else(|| label(&payload["model"]))
        .or_else(|| state.model.clone())
        .unwrap_or_default();
    let media = media_usage::extract(&model, usage, None).map(Box::new);
    let (plan_type, plan_label) = recorded_billing(
        &[&payload["rate_limits"], payload, info],
        state.provider.as_deref(),
        "openai",
        Some(state),
    );
    let cumulative = Counts::read(&info["total_token_usage"]);
    let last = Counts::read(usage);
    if last.is_none() && cumulative.is_none() && media.is_some() {
        // A standalone duration or image count must not move the token cursor
        // or renumber previously indexed Codex calls.
        return Some(Event {
            timestamp_secs,
            provider: state.provider.clone(),
            model,
            plan_type,
            plan_label,
            media,
            ..Event::default()
        });
    }
    let counts = if let Some(current) = &cumulative {
        if state.previous.as_ref() == Some(current) {
            return None;
        }
        let delta = state.previous.as_ref().and_then(|prev| current.delta(prev));
        state.previous = cumulative.clone();
        delta
            .filter(|d| d.total.is_some() || d.input.is_some() || d.output.is_some())
            .or(last)
            .unwrap_or_else(|| current.clone())
    } else {
        let counts = last?;
        // The next cumulative snapshot must not replay this last-only event.
        state.previous = Some(match state.previous.as_ref() {
            Some(previous) => previous.advance(&counts),
            None => counts.clone(),
        });
        counts
    };
    state.sequence = state.sequence.saturating_add(1);
    let id = state
        .session
        .map(|session| {
            format!(
                "codex:{:016x}",
                fingerprint((session, state.sequence, cumulative))
            )
        })
        .unwrap_or_default();

    // Codex includes cache reads in input and reasoning in output.
    Some(Event {
        id,
        timestamp_secs,
        provider: state.provider.clone(),
        plan_type,
        plan_label,
        model,
        media,
        bill: None,
        input: counts
            .input
            .and_then(|n| n.checked_sub(counts.cached.unwrap_or(0))),
        output: counts.output,
        total: counts.total,
        cache_read: counts.cached,
        cache_write: None,
        cache_write_long: None,
    })
}

pub(crate) fn long_cache_write(usage: &Value) -> Option<u64> {
    usage["cache_creation"]["ephemeral_1h_input_tokens"]
        .as_u64()
        .filter(|&count| count > 0)
}

fn claude(row: &Value) -> Option<Event> {
    if row["type"] != "assistant" {
        return None;
    }
    let message = &row["message"];
    let usage = &message["usage"];
    let model = label(&message["model"]).unwrap_or_default();
    let request = label(&row["requestId"]);
    let message_id = label(&message["id"]);
    let id = if request.is_some() || message_id.is_some() {
        format!("claude:{:016x}", fingerprint((message_id, request)))
    } else {
        String::new()
    };
    // Claude reports cache creation and reads outside input_tokens.
    let provider = label(&row["provider"]);
    let (plan_type, plan_label) = recorded_billing(
        &[row, message, usage],
        provider.as_deref(),
        "anthropic",
        None,
    );
    Some(Event {
        id,
        timestamp_secs: timestamp(&row["timestamp"])?,
        provider,
        plan_type,
        plan_label,
        media: media_usage::extract(&model, message, None).map(Box::new),
        model,
        bill: None,
        input: usage["input_tokens"].as_u64(),
        output: usage["output_tokens"].as_u64(),
        total: None,
        cache_read: usage["cache_read_input_tokens"].as_u64(),
        cache_write: usage["cache_creation_input_tokens"].as_u64(),
        cache_write_long: long_cache_write(usage),
    })
}

// Session timestamps use RFC 3339. Normalize offsets before grouping by the
// device's local day. Reject invalid dates instead of assigning them to today.
pub(crate) fn timestamp(value: &Value) -> Option<u64> {
    if let Some(raw) = value.as_u64() {
        return Some(if raw >= 1_000_000_000_000 {
            raw / 1000
        } else {
            raw
        });
    }
    static RFC3339: OnceLock<Regex> = OnceLock::new();
    let parts = RFC3339.get_or_init(|| Regex::new(
        r"^([0-9]{4})-([0-9]{2})-([0-9]{2})[Tt]([0-9]{2}):([0-9]{2}):([0-9]{2})(?:\.[0-9]+)?(?:[Zz]|([+-])([0-9]{2}):([0-9]{2}))$"
    ).unwrap()).captures(value.as_str()?)?;
    let number = |i| parts.get(i)?.as_str().parse::<i64>().ok();
    let (year, month, day) = (number(1)?, number(2)?, number(3)?);
    let (hour, minute, second) = (number(4)?, number(5)?, number(6)?);
    let leap = year % 4 == 0 && (year % 100 != 0 || year % 400 == 0);
    let months = [
        31,
        if leap { 29 } else { 28 },
        31,
        30,
        31,
        30,
        31,
        31,
        30,
        31,
        30,
        31,
    ];
    let index = usize::try_from(month - 1).ok()?;
    if day == 0 || day > *months.get(index)? || hour > 23 || minute > 59 || second > 59 {
        return None;
    }
    let offset = match parts.get(7) {
        None => 0,
        Some(sign) => {
            let (h, m) = (number(8)?, number(9)?);
            if h > 23 || m > 59 {
                return None;
            }
            (h * 3600 + m * 60) * if sign.as_str() == "-" { -1 } else { 1 }
        }
    };
    let days_before = |year: i64| {
        let y = year - 1;
        y * 365 + y / 4 - y / 100 + y / 400
    };
    let days =
        days_before(year) - days_before(1970) + months[..index].iter().sum::<i64>() + day - 1;
    u64::try_from(days * 86400 + hour * 3600 + minute * 60 + second - offset).ok()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn codex_record(input: u64, cached: u64, output: u64) -> String {
        json!({
            "type":"event_msg","timestamp":"2024-02-29T09:00:00.345+08:00",
            "payload":{"type":"token_count","info":{"total_token_usage":{
                "input_tokens":input,"cached_input_tokens":cached,
                "output_tokens":output,"reasoning_output_tokens":3,"total_tokens":input+output
            }}}
        })
        .to_string()
    }

    #[test]
    fn codex_plan_evidence_is_scoped_and_does_not_change_usage_ids() {
        let mut state = ParseState::default();
        let meta = r#"{"type":"session_meta","payload":{"id":"one","model_provider":"openai","plan_type":"plus"}}"#;
        parse_checked(meta, "codex", &mut state).unwrap();
        let mut row: Value = serde_json::from_str(&codex_record(1, 0, 1)).unwrap();
        let mut control = state.clone();
        let baseline = codex(&row, &mut control).unwrap();
        assert_eq!(baseline.plan_type, Some("subscription".to_owned()));
        assert_eq!(baseline.plan_label, Some("ChatGPT Plus"));
        row["payload"]["rate_limits"] = json!({"plan_type":"api"});
        let api = codex(&row, &mut state).unwrap();
        assert_eq!(api.plan_type, Some("api".to_owned()));
        assert_eq!(api.plan_label, None);
        assert_eq!(baseline.id, api.id);
        assert_eq!(api.provider.as_deref(), Some("openai"));

        parse_checked(
            r#"{"type":"session_meta","payload":{"id":"two","model_provider":"openai"}}"#,
            "codex",
            &mut state,
        )
        .unwrap();
        let plain = parse_checked(&codex_record(3, 0, 3), "codex", &mut state)
            .unwrap()
            .unwrap();
        assert_eq!(plain.plan_type, None);
        assert_eq!(plain.plan_label, None);
        row["payload"]["rate_limits"] = json!({"plan_type":"pro"});
        assert_eq!(
            codex(&row, &mut state).unwrap().plan_type,
            Some("subscription".to_owned())
        );
    }

    #[test]
    fn codex_tiers_only_use_recognized_evidence_and_respect_event_overrides() {
        let mut state = ParseState::default();
        let meta = r#"{"type":"session_meta","payload":{"id":"one","plan_type":"plus"}}"#;
        parse_checked(meta, "codex", &mut state).unwrap();
        let persisted = serde_json::to_string(&state).unwrap();
        let state: ParseState = serde_json::from_str(&persisted).unwrap();
        let mut row: Value = serde_json::from_str(&codex_record(1, 0, 1)).unwrap();
        assert_eq!(
            codex(&row, &mut state.clone()).unwrap().plan_label,
            Some("ChatGPT Plus")
        );
        for (id, label) in [
            ("prolite", "ChatGPT Pro 100"),
            ("pro", "ChatGPT Pro 200"),
            ("promax", "ChatGPT Pro 500"),
            ("pro_100", "ChatGPT Pro 100"),
            ("Pro200", "ChatGPT Pro 200"),
            ("ChatGPT Pro", "ChatGPT Pro"),
            ("ChatGPT Pro 500", "ChatGPT Pro 500"),
            ("self_serve_business_prolite", "ChatGPT Business"),
            ("edu_pro", "ChatGPT Edu Pro"),
        ] {
            row["payload"]["rate_limits"] = json!({"plan_type": id});
            let event = codex(&row, &mut state.clone()).unwrap();
            assert_eq!(event.plan_type.as_deref(), Some("subscription"));
            assert_eq!(event.plan_label, Some(label));
        }
        for evidence in [
            json!({"plan_type":"private"}),
            json!({"plan_type":"free"}),
            json!({"plan_type":"plus","subscriptionType":"pro"}),
            json!({"plan_type":"pro","isApiKey":true}),
        ] {
            row["payload"]["rate_limits"] = evidence;
            let event = codex(&row, &mut state.clone()).unwrap();
            assert_eq!(event.plan_label, None);
            assert!(!serde_json::to_string(&event).unwrap().contains("private"));
        }
    }

    #[test]
    fn claude_requires_explicit_billing_metadata() {
        let mut row = json!({"type":"assistant", "provider":"Anthropic", "timestamp":1,
            "message":{"model":"claude", "usage":{"input_tokens":4,"service_tier":"standard"}}});
        assert_eq!(claude(&row).unwrap().plan_type, None);
        row["subscriptionType"] = json!("max");
        assert_eq!(claude(&row).unwrap().plan_label, Some("Claude Max"));
        row["rateLimitTier"] = json!("default_claude_max_20x");
        assert_eq!(claude(&row).unwrap().plan_label, Some("Claude Max 20x"));
        row["rateLimitTier"] = Value::Null;
        for (id, label) in [
            ("pro", "Claude Pro"),
            ("max_5x", "Claude Max 5x"),
            ("max20x", "Claude Max 20x"),
            ("ultra", "Claude Ultra"),
        ] {
            row["subscriptionType"] = json!(id);
            assert_eq!(claude(&row).unwrap().plan_label, Some(label));
        }
        row["provider"] = json!("custom");
        assert_eq!(claude(&row).unwrap().plan_label, None);
        assert_eq!(
            claude(&row).unwrap().plan_type,
            Some("subscription".to_owned())
        );
        row["subscriptionType"] = json!("unknown");
        row["isApiKey"] = json!(true);
        assert_eq!(claude(&row).unwrap().plan_type, Some("api".to_owned()));
        row["isSubscription"] = json!(true);
        assert_eq!(claude(&row).unwrap().plan_type, None);
        assert_eq!(claude(&row).unwrap().plan_label, None);
    }

    #[test]
    fn cumulative_codex_usage_resumes_without_replaying_snapshots() {
        let mut state = ParseState::default();
        let meta = r#"{"type":"session_meta","payload":{"id":"session-private"}}"#;
        let context =
            r#"{"type":"turn_context","payload":{"model":"model-a","cwd":"private-directory"}}"#;
        for line in [meta, context] {
            assert!(parse_checked(line, "codex", &mut state).unwrap().is_none());
        }
        let first = parse_checked(&codex_record(80, 30, 20), "codex", &mut state)
            .unwrap()
            .unwrap();
        assert_eq!(first.model, "model-a");
        assert_eq!(
            (first.input, first.cache_read, first.output),
            (Some(50), Some(30), Some(20))
        );
        let persisted = serde_json::to_string(&state).unwrap();
        assert!(!persisted.contains("private"));
        let mut resumed = serde_json::from_str(&persisted).unwrap();
        let next = codex_record(120, 40, 30);
        let second = parse_checked(&next, "codex", &mut resumed)
            .unwrap()
            .unwrap();
        assert_eq!(
            (second.input, second.cache_read, second.output),
            (Some(30), Some(10), Some(10))
        );
        assert_ne!(first.id, second.id);
        assert!(parse_checked(&next, "codex", &mut resumed)
            .unwrap()
            .is_none());
        assert_eq!(
            second.id,
            parse_checked(&next, "codex", &mut state)
                .unwrap()
                .unwrap()
                .id
        );
    }

    #[test]
    fn legacy_cursors_lack_provider_until_explicit_metadata() {
        let mut state: ParseState = serde_json::from_str(r#"{"sequence":0}"#).unwrap();
        assert!(state.provider.is_none());
        parse_checked(
            r#"{"type":"session_meta","payload":{"id":"test","model_provider":"test-provider"}}"#,
            "codex",
            &mut state,
        )
        .unwrap();
        let log = parse_checked(&codex_record(56, 3, 8), "codex", &mut state)
            .unwrap()
            .unwrap();
        assert_eq!(log.provider.as_deref(), Some("test-provider"));
    }

    #[test]
    fn codex_last_only_and_counter_reset_are_not_lost() {
        let mut state = ParseState::default();
        let row = r#"{"type":"event_msg","timestamp":1700000000000,"payload":{"type":"token_count","info":{"last_token_usage":{"output_tokens":3}}}}"#;
        let event = parse_checked(row, "codex", &mut state).unwrap().unwrap();
        assert_eq!((event.input, event.output), (None, Some(3)));
        assert_eq!(event.timestamp_secs, 1700000000);
        parse_checked(&codex_record(80, 5, 4), "codex", &mut state).unwrap();
        let event = parse_checked(&codex_record(8, 1, 2), "codex", &mut state)
            .unwrap()
            .unwrap();
        assert_eq!((event.input, event.output), (Some(7), Some(2)));
    }

    #[test]
    fn codex_mixed_snapshot_and_last_only_rows_do_not_double_count() {
        let mut state = ParseState::default();
        parse_checked(&codex_record(80, 30, 20), "codex", &mut state).unwrap();
        let row = r#"{"type":"event_msg","timestamp":1700000000000,"payload":{"type":"token_count","info":{"last_token_usage":{"input_tokens":10,"cached_input_tokens":2,"output_tokens":2,"total_tokens":12}}}}"#;
        let last = parse_checked(row, "codex", &mut state).unwrap().unwrap();
        assert_eq!(last.input, Some(8));
        let next = parse_checked(&codex_record(100, 35, 23), "codex", &mut state)
            .unwrap()
            .unwrap();
        assert_eq!(
            (next.input, next.cache_read, next.output),
            (Some(7), Some(3), Some(1))
        );
    }

    #[test]
    fn claude_ids_are_stable_and_content_is_not_retained() {
        let row = json!({
            "type":"assistant","requestId":"private-request","timestamp":"2025-01-01T00:00:00Z",
            "message":{"id":"private-message","model":"model-b","content":[{"text":"private-message"}],
            "usage":{"input_tokens":5,"output_tokens":7,"cache_creation_input_tokens":10,"cache_read_input_tokens":20}}
        });
        let read = |value: &Value| {
            parse_checked(&value.to_string(), "claude", &mut ParseState::default())
                .unwrap()
                .unwrap()
        };
        let first = read(&row);
        assert_eq!(first.id, read(&row).id);
        assert!(!first.id.is_empty());
        assert_eq!(
            (
                first.input,
                first.output,
                first.cache_write,
                first.cache_read
            ),
            (Some(5), Some(7), Some(10), Some(20))
        );
        assert!(!serde_json::to_string(&first).unwrap().contains("private"));
        let mut other = row.clone();
        other["requestId"] = json!("other");
        assert_ne!(first.id, read(&other).id);
    }

    #[test]
    fn malformed_rows_and_non_usage_rows_are_distinct() {
        let mut state = ParseState::default();
        assert!(parse_checked("{", "claude", &mut state).is_err());
        assert!(parse_checked(r#"{"type":"user"}"#, "claude", &mut state)
            .unwrap()
            .is_none());
        assert!(parse_checked(
            r#"{"type":"event_msg","payload":{"type":"token_count","info":null},"timestamp":4}"#,
            "codex",
            &mut state
        )
        .unwrap()
        .is_none());
    }

    #[test]
    fn utc_dates_handle_leap_years_and_offsets() {
        assert_eq!(timestamp(&json!("1970-01-01T08:00:00+08:00")), Some(0));
        assert_eq!(
            timestamp(&json!("2024-02-29T16:00:00.12-08:00")),
            Some(1709251200)
        );
        assert_eq!(timestamp(&json!("2023-02-29T10:00:00Z")), None);
        assert_eq!(timestamp(&json!("2023-00-30T10:00:00Z")), None);
    }
}
