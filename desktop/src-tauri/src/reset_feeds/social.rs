//! Only the project feed can supply staff signals. Never take a free-form
//! link, title or scheduled time from the relay, even on a successful request.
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

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Signal {
    provider: String,
    author: String,
    id: String,
    published: u64,
}

impl Signal {
    fn valid(&self, checked: u64) -> bool {
        matches!(
            (self.provider.as_str(), self.author.as_str()),
            ("codex", "thsottiaux") | ("gemini", "_mohansolo" | "_anshulr")
        ) && (1..=20).contains(&self.id.len())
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
    entries: Vec<Signal>,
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
        report.entries.retain(|item| item.valid(report.checked));
        if count != report.entries.len() {
            report.status = Status::Partial;
        }
    }
    Some(report)
}

pub(super) async fn fetch(client: &reqwest::Client) -> Signals {
    let data = read_url(client, FEED, 32 * 1024, false).await;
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
        let mut report = json!({"checked":NOW,"status":"ok","entries":[]});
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
        let item = |provider, author, id, published| json!({ "provider":provider,"author":author,"id":id,"published":published });
        let mut report = json!({"checked":NOW,"status":"ok","entries":[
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
}
