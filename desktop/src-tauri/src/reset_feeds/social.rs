//! Only the project feed can supply staff signals. Never take a free-form
//! link, title or reminder deadline from the relay, even on a successful request.
use super::read_url;
use serde::{Deserialize, Serialize};
use std::time::{SystemTime, UNIX_EPOCH};

const FEED: &str =
    "https://raw.githubusercontent.com/Dreamfutura-Stephen/TokenTier/reset-signals/signals.json";

#[derive(Debug, Default, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Status {
    Ok,
    Partial,
    Unconfigured,
    Limited,
    #[default]
    Unavailable,
}

#[derive(Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Stage {
    Hint,
    Preview,
    Reported,
}

#[derive(Debug, Deserialize, Serialize, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Kind {
    Reset,
    Voucher,
    Both,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Signal {
    provider: String,
    author: String,
    id: String,
    published: u64,
    stage: Stage,
    kind: Kind,
    #[serde(skip_serializing_if = "Option::is_none")]
    source: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    starts_at: Option<u64>,
}

const CODEX: &str = "https://tokenusage.dev/resets";
const GEMINI: &str = "https://tokenusage.dev/antigravity-reset";
const SCHEDULE: &str = "https://codexreset.ai/";

#[derive(Debug, Deserialize, Serialize, Default)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Sources {
    codex: Status,
    gemini: Status,
    codex_reset: Status,
    #[serde(skip_serializing_if = "Option::is_none")]
    x: Option<Status>,
}

impl Signal {
    fn valid(&self, checked: u64, sources: &Sources) -> bool {
        // Unresolved /i/status links are display-only and never authorize a push.
        let provider = self.provider.as_str();
        let status = match (provider, self.source.as_deref()) {
            ("codex", Some(CODEX)) => &sources.codex,
            ("gemini", Some(GEMINI)) => &sources.gemini,
            ("codex", Some(SCHEDULE)) => &sources.codex_reset,
            ("codex" | "gemini", None) if !self.author.is_empty() => {
                let Some(status) = &sources.x else {
                    return false;
                };
                status
            }
            _ => return false,
        };
        let known = matches!(
            (provider, self.author.as_str()),
            ("codex", "thsottiaux") | ("gemini", "_mohansolo" | "_anshulr")
        );
        let valid_time = self.starts_at.is_none_or(|at| {
            self.source.as_deref() == Some(SCHEDULE)
                && self.stage == Stage::Preview
                && at > checked
                && at <= self.published.saturating_add(90 * 86_400)
        });
        matches!(status, Status::Ok | Status::Partial)
            && (known || (self.stage == Stage::Hint && self.author.is_empty()))
            && (provider == "codex" || self.kind == Kind::Reset)
            && valid_time
            && (1..=20).contains(&self.id.len())
            && !self.id.starts_with('0')
            && self.id.bytes().all(|c| c.is_ascii_digit())
            && self.published <= checked
            && checked - self.published < 86_400
    }
}

#[derive(Debug, Default, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Signals {
    checked: u64,
    status: Status,
    sources: Sources,
    entries: Vec<Signal>,
    // Relay metadata is never a source of UI labels, links or actions.
    #[serde(rename = "sinceId", skip_serializing, default)]
    _cursor: Option<String>,
    #[serde(rename = "credit", skip_serializing, default)]
    _credit: Option<String>,
}

fn parse(body: &str, now: u64) -> Option<Signals> {
    let mut report: Signals = serde_json::from_str(body).ok()?;
    // Allow for runner delays, CDN caching and minor clock skew. An old
    // snapshot must never look like a successful check with zero results.
    if report.checked > now + 300
        || now.saturating_sub(report.checked) > 3 * 3600
        || report.entries.len() > 100
    {
        return None;
    }
    if !matches!(report.status, Status::Ok | Status::Partial) {
        report.entries.clear();
    } else {
        let count = report.entries.len();
        report
            .entries
            .retain(|item| item.valid(report.checked, &report.sources));
        if count != report.entries.len() {
            report.status = Status::Partial;
        }
    }
    Some(report)
}

pub(super) async fn fetch(client: &reqwest::Client) -> Signals {
    let data = read_url(client, FEED, 48 * 1024, false).await;
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();
    data.and_then(|body| parse(&body, now)).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const NOW: u64 = 1800000000;

    #[test]
    fn rejects_stale_or_untrusted_snapshots() {
        let mut report = json!({"checked":NOW,"status":"ok","sources":{"codex":"ok","gemini":"ok","codexReset":"ok","x":"ok"},"entries":[]});
        assert_eq!(parse(&report.to_string(), NOW).unwrap().status, Status::Ok);
        assert!(parse(&report.to_string(), NOW + 10801).is_none());
        assert!(parse(&report.to_string(), NOW - 301).is_none());
        report["status"] = json!("official");
        assert!(parse(&report.to_string(), NOW).is_none());
        report["status"] = json!("ok");
        report["url"] = json!("https://example.com");
        assert!(parse(&report.to_string(), NOW).is_none());
    }

    #[test]
    fn keeps_only_recent_provider_bound_post_ids() {
        let item = |provider, author, id, published| json!({ "provider":provider,"author":author,"id":id,"published":published,"kind":"reset","stage":"preview" });
        let mut report = json!({"checked":NOW,"status":"ok","sources":{"codex":"ok","gemini":"ok","codexReset":"ok","x":"ok"},"entries":[
            item("codex","thsottiaux","123",NOW),
            item("gemini","_mohansolo","456",NOW-1),
            item("gemini","_anshulr","789",NOW-2),
            item("gemini","thsottiaux","1",NOW),
            item("codex","thsottiaux","1?x=2",NOW),
            item("codex","thsottiaux","3",NOW-86400),
            item("codex","thsottiaux","4",NOW+1)
        ]});
        let parsed = parse(&report.to_string(), NOW).unwrap();
        assert_eq!(parsed.status, Status::Partial);
        assert_eq!(parsed.entries.len(), 3);
        for status in ["unconfigured", "unavailable", "limited"] {
            report["status"] = json!(status);
            assert!(parse(&report.to_string(), NOW).unwrap().entries.is_empty());
        }
    }

    #[test]
    fn accepts_only_provider_bound_attribution_and_non_actionable_unverified_links() {
        let mut report = json!({"checked":NOW, "status":"partial", "sinceId":"987", "credit":"Data: tokenusage.dev",
        "sources":{"codex":"ok","gemini":"partial","codexReset":"ok","x":"limited"},
        "entries":[
            {"provider":"codex","id":"1","author":"thsottiaux","published":NOW,"kind":"reset","stage":"preview","source":SCHEDULE,"startsAt":NOW+600},
            {"provider":"gemini","id":"2","author":"","published":NOW,"kind":"reset","stage":"hint","source":GEMINI},
            {"provider":"codex","id":"3","author":"thsottiaux","published":NOW,"kind":"voucher","stage":"reported","source":CODEX}
        ]});
        let parsed = parse(&report.to_string(), NOW).unwrap();
        assert_eq!(parsed.entries.len(), 3);
        let outgoing = serde_json::to_value(parsed).unwrap();
        assert!(outgoing.get("sinceId").is_none());
        assert_eq!(outgoing["entries"], report["entries"]);
        for (field, value) in [
            ("source", json!(GEMINI)),
            ("source", json!("https://tokenusage.dev.evil/resets")),
            ("source", json!(CODEX)),
            ("author", json!("")),
            ("startsAt", json!(NOW)),
            ("startsAt", json!(NOW + 91 * 86400)),
            ("stage", json!("hint")),
        ] {
            let mut bad = report.clone();
            bad["entries"][0][field] = value;
            assert_eq!(parse(&bad.to_string(), NOW).unwrap().entries.len(), 2);
        }
        report["entries"][1]["stage"] = json!("preview");
        report["sources"]["codex"] = json!("unavailable");
        assert_eq!(parse(&report.to_string(), NOW).unwrap().entries.len(), 1);
    }
}
