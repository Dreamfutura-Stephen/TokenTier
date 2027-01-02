//! Public announcements only. A feed item is never evidence that a particular
//! account's limits changed. No credentials, user settings or local data are sent.
mod social;
use crate::{local_usage::sources, usage_parser::timestamp};
use regex::Regex;
use serde::Serialize;
use std::{
    collections::BTreeMap,
    sync::LazyLock,
    time::{Duration, SystemTime, UNIX_EPOCH},
};

#[derive(Clone, Copy)]
struct Feed {
    provider: &'static str,
    url: &'static str,
    articles: &'static str,
}

const CODEX_RSS: &str = "https://learn.chatgpt.com/docs/changelog/rss.xml";
const CODEX_ANCHOR: &str = "https://learn.chatgpt.com/docs/changelog#";
const GOOGLE_BLOG: &str = "https://blog.google/";
const FEEDS: [Feed; 8] = [
    Feed {
        provider: "codex",
        url: "https://openai.com/news/rss.xml",
        articles: "https://openai.com/index/",
    },
    Feed {
        provider: "claude",
        url: "https://claude.com/changelog/rss.xml",
        articles: "https://claude.com/changelog/",
    },
    Feed {
        provider: "cursor",
        url: "https://cursor.com/changelog/rss.xml",
        articles: "https://cursor.com/changelog/",
    },
    Feed {
        provider: "copilot",
        url: "https://blog.github.com/changelog/feed/",
        articles: "https://blog.github.com/changelog/",
    },
    Feed {
        provider: "minimax",
        url: "https://code.minimax.io/docs/changelog.md",
        articles: "https://code.minimax.io/docs/changelog",
    },
    Feed {
        provider: "codex",
        url: CODEX_RSS,
        articles: "https://developers.openai.com/codex/changelog/#",
    },
    Feed {
        provider: "gemini",
        url: "https://blog.google/products-and-platforms/products/gemini/rss/",
        articles: GOOGLE_BLOG,
    },
    Feed {
        provider: "gemini",
        url: "https://antigravity.google/blog/rss.xml",
        articles: "https://antigravity.google/blog/",
    },
];

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
enum Kind {
    Reset,
    Credit,
    Voucher,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct Entry {
    provider: &'static str,
    published: u64,
    url: String,
    title: String,
    kind: Kind,
    #[serde(skip_serializing_if = "Option::is_none")]
    starts_at: Option<u64>,
}

#[derive(Debug, Default, Serialize)]
pub(crate) struct Report {
    ok: Vec<&'static str>,
    partial: Vec<&'static str>,
    entries: Vec<Entry>,
    #[serde(skip_serializing_if = "Option::is_none")]
    social: Option<social::Signals>,
}

#[tauri::command]
pub(crate) async fn fetch_reset_feeds(
    priority_only: Option<bool>,
    include_social: Option<bool>,
) -> Result<Report, String> {
    let mut changes = sources::subscribe();
    if !sources::quota_allowed() {
        return Err("permission_denied".into());
    }
    tokio::select! {
        biased;
        _ = changes.changed() => Err("permission_denied".into()),
        report = fetch_public(priority_only.unwrap_or(false), include_social.unwrap_or(false)) => {
            if !sources::quota_allowed() || changes.has_changed().unwrap_or(true) {
                return Err("permission_denied".into());
            }
            report
        }
    }
}

impl Report {
    fn finish(&mut self) {
        // Each successful feed contributed its provider once, even if empty.
        self.ok.sort_unstable();
        for provider in ["codex", "gemini"] {
            let successes = self.ok.iter().filter(|&&p| p == provider).count();
            if successes > 0
                && !self.partial.contains(&provider)
                && successes < FEEDS.iter().filter(|f| f.provider == provider).count()
            {
                self.partial.push(provider);
            }
        }
        self.ok.dedup();
        self.entries.sort_by_key(|e| std::cmp::Reverse(e.published));
    }
}

async fn fetch_public(priority_only: bool, include_social: bool) -> Result<Report, String> {
    let client = reqwest::Client::builder()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .user_agent(concat!(
            "TokenTier/",
            env!("CARGO_PKG_VERSION"),
            " quota announcements"
        ))
        .connect_timeout(Duration::from_secs(5))
        .timeout(Duration::from_secs(15))
        .build()
        .map_err(|_| "client".to_owned())?;
    let mut requests = tokio::task::JoinSet::new();
    for feed in FEEDS {
        if priority_only && !matches!(feed.provider, "codex" | "gemini") {
            continue;
        }
        let client = client.clone();
        requests.spawn(async move {
            let data = read(&client, feed).await?;
            let now = SystemTime::now().duration_since(UNIX_EPOCH).ok()?.as_secs();
            let pages = google_pages(&client, feed, &data, now).await;
            let partial = pages.values().any(Option::is_none);
            let entries =
                tokio::task::spawn_blocking(move || parse_with_pages(feed, &data, &pages))
                    .await
                    .ok()??;
            Some((feed.provider, entries, partial))
        });
    }
    // Keep the opt-in request in this future so revoking quota access cancels
    // all network work. Social outages never affect official provider status.
    let social = async {
        if include_social {
            Some(social::fetch(&client).await)
        } else {
            None
        }
    };
    let (mut result, signals) = tokio::join!(collect_public(requests), social);
    result.social = signals;
    Ok(result)
}

async fn collect_public(
    mut requests: tokio::task::JoinSet<Option<(&'static str, Vec<Entry>, bool)>>,
) -> Report {
    let mut result = Report::default();
    while let Some(response) = requests.join_next().await {
        // A failed or malformed source is absent from ok, never a successful empty feed.
        if let Ok(Some((provider, entries, partial))) = response {
            if partial && !result.partial.contains(&provider) {
                result.partial.push(provider);
            }
            result.ok.push(provider);
            result.entries.extend(entries);
        }
    }
    result.finish();
    result
}

// The two newest-first OpenAI feeds are large (Codex alone is over 4 MiB).
// Never process a truncated item, including a split UTF-8 character.
fn complete_prefix(data: &mut Vec<u8>) -> Option<()> {
    let end = b"</item>";
    let at = data.windows(end.len()).rposition(|s| s == end)?;
    data.truncate(at + end.len());
    data.extend_from_slice(b"</channel></rss>");
    Some(())
}

async fn read(client: &reqwest::Client, feed: Feed) -> Option<String> {
    let limit = if feed.url == CODEX_RSS {
        512 * 1024
    } else if feed.provider == "codex" {
        128 * 1024
    } else {
        2 * 1024 * 1024
    };
    read_url(client, feed.url, limit, feed.provider == "codex").await
}

async fn read_url(
    client: &reqwest::Client,
    url: &str,
    limit: usize,
    ranged: bool,
) -> Option<String> {
    let mut request = client.get(url);
    if ranged {
        request = request.header(reqwest::header::RANGE, format!("bytes=0-{}", limit - 1));
    }
    let mut response = request.send().await.ok()?;
    match response.status() {
        reqwest::StatusCode::OK => (),
        reqwest::StatusCode::PARTIAL_CONTENT
            if ranged
                && response
                    .headers()
                    .get(reqwest::header::CONTENT_RANGE)?
                    .to_str()
                    .ok()?
                    .starts_with("bytes 0-") => {}
        _ => return None,
    }
    let mut data = Vec::new();
    while let Some(chunk) = response.chunk().await.ok()? {
        // A server can ignore Range and return 200. Apply the same cap locally.
        let left = limit - data.len();
        if ranged && chunk.len() >= left {
            data.extend_from_slice(&chunk[..left]);
            complete_prefix(&mut data)?;
            break;
        }
        if chunk.len() > left {
            return None;
        }
        data.extend_from_slice(&chunk);
    }
    String::from_utf8(data).ok()
}

// Google feeds publish short abstracts. The AI Ultra credit promotion, for
// example, mentioned neither the grant nor the claim deadline in its abstract.
// Read only bounded, same-publication plan stories linked by the feed.
type Pages = BTreeMap<String, Option<String>>;

fn google_targets(feed: Feed, data: &str, now: u64) -> Vec<String> {
    static PLAN: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?i)\b(?:subscriptions?|plans?|quotas?|usage limits?|rate limits?|resets?|credits?|top[ -]?ups?|bonus|promotions?)\b").unwrap()
    });
    if feed.provider != "gemini" || !data.contains("<rss ") || !data.contains("</rss>") {
        return vec![];
    }
    let mut targets = Vec::new();
    for item in data.split("<item>").skip(1) {
        let Some((item, _)) = item.split_once("</item>") else {
            continue;
        };
        let Some(date) = field(item, "pubDate").and_then(pub_date) else {
            continue;
        };
        if date > now
            || now - date >= 90 * 86400
            || !["title", "description"]
                .iter()
                .any(|key| field(item, key).is_some_and(|value| PLAN.is_match(&plain(value))))
        {
            continue;
        }
        if let Some(url) = field(item, "link").and_then(|url| article(feed, url)) {
            if !targets.contains(&url) {
                targets.push(url);
            }
        }
        if targets.len() == 2 {
            break;
        }
    }
    targets
}

fn google_paragraphs(html: &str) -> Option<String> {
    static PARAGRAPH: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?is)<p(?:\s[^>]*)?>(.*?)</p>").unwrap());
    let main = html.split_once("<main")?.1.split_once("</main>")?.0;
    let content = main
        .split_once("<article")
        .and_then(|(_, part)| part.split_once("</article>"))
        .map_or(main, |(body, _)| body);
    let text = PARAGRAPH
        .captures_iter(content)
        .map(|p| plain(&p[1]))
        .collect::<Vec<_>>()
        .join(". ");
    (!text.trim().is_empty()).then_some(text)
}

async fn google_pages(client: &reqwest::Client, feed: Feed, data: &str, now: u64) -> Pages {
    let mut requests = tokio::task::JoinSet::new();
    let mut pages = Pages::new();
    for url in google_targets(feed, data, now) {
        pages.insert(url.clone(), None);
        let client = client.clone();
        requests.spawn(async move {
            let html = tokio::time::timeout(
                Duration::from_secs(6),
                read_url(&client, &url, 1024 * 1024, false),
            )
            .await
            .ok()
            .flatten();
            (url, html.as_deref().and_then(google_paragraphs))
        });
    }
    while let Some(result) = requests.join_next().await {
        if let Ok((url, text)) = result {
            pages.insert(url, text);
        }
    }
    pages
}

fn month_number(month: &str) -> Option<usize> {
    let names = [
        "January",
        "February",
        "March",
        "April",
        "May",
        "June",
        "July",
        "August",
        "September",
        "October",
        "November",
        "December",
    ];
    names
        .iter()
        .position(|m| m.eq_ignore_ascii_case(month) || m[..3].eq_ignore_ascii_case(month))
        .map(|n| n + 1)
}

// Only accept explicitly UTC RSS publication times.
fn pub_date(date: &str) -> Option<u64> {
    let mut fields = date
        .split_once(',')
        .map_or(date, |(_, tail)| tail)
        .split_whitespace();
    let day: u8 = fields.next()?.parse().ok()?;
    let month = month_number(fields.next()?)?;
    let (year, time) = (fields.next()?, fields.next()?);
    if !matches!(fields.next()?, "GMT" | "UTC" | "+0000") || fields.next().is_some() {
        return None;
    }
    timestamp(&format!("{year}-{month:02}-{day:02}T{time}Z").into())
}

fn field<'a>(item: &'a str, name: &str) -> Option<&'a str> {
    let value = item
        .split_once(&format!("<{name}>"))?
        .1
        .split_once(&format!("</{name}>"))?
        .0
        .trim();
    Some(
        value
            .strip_prefix("<![CDATA[")
            .and_then(|v| v.strip_suffix("]]>"))
            .unwrap_or(value),
    )
}

fn plain(text: &str) -> String {
    static TAGS: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"<[^>]+>").unwrap());
    let decoded = text.replace("&lt;", "<").replace("&gt;", ">");
    TAGS.replace_all(&decoded, " ")
        .replace("&amp;", "&")
        .replace("&#39;", "'")
        .replace("&#8217;", "'")
        .replace('’', "'")
        .replace("**", "")
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

// Only return links from the corresponding official publication. The Codex
// feed still uses its pre-migration URL, which redirects across origins.
fn article(feed: Feed, url: &str) -> Option<String> {
    let path = url.strip_prefix(feed.articles).or_else(|| {
        (feed.url == CODEX_RSS)
            .then(|| url.strip_prefix(CODEX_ANCHOR))
            .flatten()
    })?;
    if path.is_empty()
        || url.len() > 512
        || !path
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_/".contains(&b))
    {
        return None;
    }
    if feed.url == CODEX_RSS {
        return (!path.contains('/')).then(|| format!("{CODEX_ANCHOR}{path}"));
    }
    if feed.articles == GOOGLE_BLOG
        && !path.starts_with("innovation-and-ai/")
        && !path.starts_with("products-and-platforms/")
    {
        return None;
    }
    Some(url.to_owned())
}

fn related(feed: Feed, title: &str, sentence: &str) -> bool {
    static GOOGLE: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?i)\b(?:gemini|antigravity|google ai)\b").unwrap());
    static OTHER: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?i)\b(?:anthropic|claude|gpt|openai|codex|copilot|cursor|third.party|google cloud|firebase|youtube|google play)\b|第三方").unwrap()
    });
    match feed.provider {
        "gemini" => {
            !OTHER.is_match(title)
                && !OTHER.is_match(sentence)
                && (feed.articles != GOOGLE_BLOG
                    || GOOGLE.is_match(title)
                    || GOOGLE.is_match(sentence))
        }
        "codex" if feed.url == CODEX_RSS => {
            !title.to_ascii_lowercase().contains("chatgpt")
                || [title, sentence]
                    .iter()
                    .any(|s| s.to_ascii_lowercase().contains("codex"))
        }
        "codex" | "copilot" => [title, sentence]
            .iter()
            .any(|s| s.to_ascii_lowercase().contains(feed.provider)),
        _ => true,
    }
}

// A reset button, recurring refresh, purchase tutorial or a price change
// alone doesn't announce a grant. Keep credits and banked resets separate.
fn classify(text: &str) -> Option<Kind> {
    static VOUCHER: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(concat!(
            r"(?i)\b(?:get|gets|receive|received|granting|granted|grant|giving|give|including|offering|issue|send|distribute) (?:users |subscribers )?",
            r"(?:(?:a|one|1|an|complimentary|free|extra|bonus|one-time|weekly|banked) ){1,4}",
            r"(?:(?:rate[ -]|usage )?(?:quota|limit|usage) reset|reset (?:cards?|vouchers?|credits?|at launch|to use))\b",
            r"|\b(?:free|banked|bonus) resets? (?:for|granted|available|added)\b",
            r"|\b(?:get|receive|grant|give|issue|send|distribute) (?:a|one|1) (?:free |bonus |banked )+(?:codex )?reset\b",
            r"|\b(?:banked resets?|reset (?:cards?|vouchers?|credits?)) will be (?:granted|issued|added|distributed|sent)\b",
            r"|(?:赠送|发放|获赠|获得)(?:所有|全体|订阅|用户|会员|一张|一次|免费|额外|额度|限额|配额|套餐){1,8}重置(?:券|卡|机会)",
        )).unwrap()
    });
    static RESET: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(concat!(
            r"(?i)\b(?:quotas?|usage limits?|weekly limits?|rate limits?|plan limits?|credits?) ",
            r"(?:(?:have|has) (?:just )?been|were|was|will(?: be)?) reset\b",
            r"|\bwe(?:'ve| have|'re| are| will|'ll)? (?:just )?reset(?:ting)? ",
            r"(?:(?:all|your|everyone's|users'|codex|claude code|copilot|cursor|gemini|weekly|usage|rate|plan) ){1,5}(?:limits?|quotas?|credits?)\b",
            r"|(?:套餐|订阅|用户|每周|全部|所有|用量|使用)(?:的|可用|使用)?(?:额度|限额|配额)(?:已|将|现已|均已|已经|将会)(?:于.{1,48}?)?(?:统一|提前|全部|临时)?重置",
            r"|(?:已|将|现已)(?:统一|提前|全部|临时)?重置(?:所有|全体|订阅|用户|会员|的|套餐){1,6}(?:额度|限额|配额)",
        )).unwrap()
    });
    static CREDIT: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(concat!(
            r"(?i)\b(?:get|gets|grant(?:ing|ed)?|receiv(?:e|ing|ed)|give|giving|offer(?:ing)?|earn|claim|adding|added|awarding|top up)\b.{0,100}",
            r"\b(?:(?:bonus|free|extra|additional|complimentary|promotional) (?:[0-9,]+ )?(?:(?:ai|usage|codex|workspace) )?credits?",
            r"|[0-9,]+ (?:bonus |free |extra )?(?:ai|codex|usage) credits? (?:at no cost|for free|as a bonus))\b",
            r"|\b(?:grant(?:ed|ing)?|giving|awarding|adding) (?:all |eligible )?(?:(?:users|subscribers|members) )?(?:usd )?\$?[0-9,]+ (?:in )?(?:ai |usage |codex )?credits?\b",
            r"|\b(?:limited[ -]time|bonus|free|promotional) (?:ai |credit )?top[ -]?ups?\b",
            r"|\b(?:bonus|free|extra|complimentary) (?:ai |codex |usage )?credits? will be (?:granted|issued|added|distributed|sent)\b",
            r"|(?:加赠|赠送|发放|限时补充|免费领取|补发|获赠).{0,24}(?:额度|积分|点数|用量|配额)",
            r"|(?:充值|购买).{0,18}(?:加赠|额外赠送|返还|赠送).{0,12}(?:额度|积分|点数|配额|%)",
        )).unwrap()
    });
    if VOUCHER.is_match(text) {
        Some(Kind::Voucher)
    } else if RESET.is_match(text) {
        Some(Kind::Reset)
    } else if CREDIT.is_match(text) {
        Some(Kind::Credit)
    } else {
        None
    }
}

// Tie the date to the action. Only explicit issuance times can schedule a
// grant. Redemption deadlines and account-specific expiry are not triggers.
fn scheduled(text: &str, kind: Kind) -> Option<u64> {
    static RESET: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(concat!(
            r"(?i)\b(?:(?:usage limits?|plan limits?|weekly limits?|quotas?|rate limits?|credits?) will (?:be )?reset",
            r"|we(?: will|'ll) reset (?:all |your )?(?:codex |claude |copilot |cursor |gemini )?(?:(?:usage |weekly |rate |plan )?limits?|quotas?))",
            r"(?: on| at)?$"
        )).unwrap()
    });
    static GRANT: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(concat!(
            r"(?i)\b(?:(?:will|'ll) (?:receive|get|give|grant|issue|distribute|send|add) (?:[^,]|,[0-9]{3}){0,80}",
            r"(?:credits?|resets?|reset vouchers?|reset cards?)",
            r"|(?:credits?|resets?|reset vouchers?|reset cards?) will be (?:granted|issued|added|distributed|sent))",
            r"(?: on| at| starting| starting on)?$"
        )).unwrap()
    });
    static DEADLINE: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?i)\b(?:redeem|claim|expire|expires|deadline|until|before|by)\b|截止|到期|过期|领取|兑换").unwrap()
    });
    static CLOCK: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(concat!(
            r"(?i)(?P<beijing>北京时间)?\s*",
            r"(?:(?P<year>[0-9]{4})[-年](?P<month>[0-9]{1,2})[-月](?P<day>[0-9]{1,2})",
            r"|(?P<name>[a-z]{3,9}) (?P<dom>[0-9]{1,2}),? (?P<yyyy>[0-9]{4}))",
            r"(?:T| at |,? |日 *)(?P<hour>[0-9]{1,2})(?::(?P<minutes>[0-9]{2})(?P<sec>:[0-9]{2})?)?",
            r" *(?P<ampm>AM|PM)? *(?P<zone>Z|UTC|GMT|PST|PDT|北京时间|[+-][0-9]{2}:[0-9]{2})?"
        )).unwrap()
    });
    let m = CLOCK.captures_iter(text).find(|m| {
        let clock = m.get(0).unwrap();
        let before = text[..clock.start()].trim_end();
        let after = text[clock.end()..].trim_start();
        if DEADLINE.is_match(before) {
            return false;
        }
        if before.ends_with("将于") {
            let actions: &[&str] = match kind {
                Kind::Reset => &["重置", "统一重置", "提前重置", "临时重置"],
                Kind::Credit | Kind::Voucher => {
                    &["发放", "统一发放", "赠送", "加赠", "补发", "到账"]
                }
            };
            return actions.iter().any(|action| after.starts_with(*action));
        }
        if !after.is_empty() && !after.starts_with([',', '，']) {
            return false;
        }
        // "On <timestamp>, we will ..." and "... on <timestamp>" require
        // the same explicit action. A leading claim deadline never qualifies.
        let action = if matches!(
            before.to_ascii_lowercase().as_str(),
            "on" | "at" | "starting" | "starting on"
        ) {
            let clause = after.trim_start_matches([',', '，']).trim_start();
            if DEADLINE.is_match(clause) || classify(clause) != Some(kind) {
                return false;
            }
            clause
        } else {
            before
        };
        match kind {
            Kind::Reset => RESET.is_match(action),
            Kind::Credit | Kind::Voucher => GRANT.is_match(action),
        }
    })?;
    let part = |key: &str| m.name(key).map(|v| v.as_str());
    let number = |key: &str| part(key)?.parse::<u8>().ok();
    let (year, month, day) = match part("name") {
        Some(name) => (part("yyyy")?, month_number(name)?, number("dom")?),
        None => (part("year")?, number("month")? as usize, number("day")?),
    };
    let mut hour = number("hour")?;
    if let Some(period) = part("ampm") {
        if !(1..=12).contains(&hour) {
            return None;
        }
        hour = hour % 12
            + if period.eq_ignore_ascii_case("pm") {
                12
            } else {
                0
            };
    } else if part("minutes").is_none() {
        return None;
    }
    let zone = match (
        part("beijing"),
        part("zone").map(str::to_ascii_uppercase).as_deref(),
    ) {
        (Some(_), None) | (None, Some("北京时间")) => "+08:00".to_owned(),
        (None, Some("Z" | "UTC" | "GMT")) => "Z".to_owned(),
        (None, Some("PST")) => "-08:00".to_owned(),
        (None, Some("PDT")) => "-07:00".to_owned(),
        (None, Some(offset)) => offset.to_owned(),
        _ => return None,
    };
    let min = part("minutes").unwrap_or("00");
    let sec = part("sec").unwrap_or(":00");
    timestamp(&format!("{year}-{month:02}-{day:02}T{hour:02}:{min}{sec}{zone}").into())
}

#[cfg(test)]
fn parse(feed: Feed, data: &str) -> Option<Vec<Entry>> {
    parse_with_pages(feed, data, &Pages::new())
}

fn parse_with_pages(feed: Feed, data: &str, pages: &Pages) -> Option<Vec<Entry>> {
    static WITHDRAWN: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?i)\b(?:cancel(?:l?ed|lation)|withdrawn|retracted|postponed|no longer|called off)\b|取消|撤回|撤销|延期|推迟").unwrap()
    });
    static EXCLUDE: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(concat!(
            r"(?i)\b(?:api|context|headers?|retry|http|countdown|password|billing cycle|every|each (?:day|week|month)|daily|monthly|regularly|recurring|automatically renew|how to|tutorial|example|not|never|won't|don't)\b",
            r"|(?:上下文|密码|每月|每周[一二三四五六日天]|每天|定期|按月|按周|倒计时|重试|不会|不再|并未|如何|教程|示例)",
        )).unwrap()
    });
    static TUTORIAL: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(
            r"(?i)\b(?:apis?|how to|tutorial|walkthrough|troubleshooting|faq)\b|如何|教程|常见问题",
        )
        .unwrap()
    });
    static SIGNAL: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"(?i)reset|credit|top[ -]?up|重置|赠|发放|补充|领取|补发|充值|购买").unwrap()
    });
    let mut entries = Vec::new();
    let mut valid = false;
    let mut consider = |published: u64, url: &str, title: &str, body: &str| {
        valid = true;
        if !SIGNAL.is_match(title) && !SIGNAL.is_match(body) {
            return;
        }
        let title = plain(title);
        let body = plain(body);
        if TUTORIAL.is_match(&title) || WITHDRAWN.is_match(&title) || WITHDRAWN.is_match(&body) {
            return;
        }
        let mut event = None;
        for sentence in [title.as_str(), body.as_str()]
            .into_iter()
            .flat_map(|value| value.split(['.', '!', '。', '！', '?', '？']))
            .map(str::trim)
        {
            if EXCLUDE.is_match(sentence) || !related(feed, &title, sentence) {
                continue;
            }
            let Some(kind) = classify(sentence) else {
                continue;
            };
            let starts_at = scheduled(sentence, kind).filter(|date| *date > published);
            if starts_at.is_some() {
                event = Some((kind, starts_at));
                break;
            }
            event.get_or_insert((kind, None));
        }
        let Some((kind, starts_at)) = event else {
            return;
        };
        entries.push(Entry {
            provider: feed.provider,
            published,
            url: url.into(),
            title: title.chars().take(180).collect(),
            kind,
            starts_at,
        });
    };

    if feed.provider == "minimax" {
        let mut date = None;
        for line in data.lines() {
            let line = line.trim_start_matches(['>', ' ']);
            if let Some(heading) = line.strip_prefix("## ") {
                // MiniMax provides a publication *day* only. UTC midnight is
                // its calendar key, never used to schedule a reset.
                date = heading
                    .rsplit_once(' ')
                    .and_then(|(_, day)| timestamp(&format!("{day}T00:00:00Z").into()));
            } else if let (Some(day), Some(bullet)) = (
                date,
                line.strip_prefix("* ").or_else(|| line.strip_prefix("- ")),
            ) {
                consider(day, feed.articles, bullet, "");
            }
        }
    } else {
        if !data.contains("<rss ") || !data.contains("</channel>") || !data.contains("</rss>") {
            return None;
        }
        for chunk in data.split("<item>").skip(1) {
            let item = chunk.split_once("</item>")?.0;
            let (Some(title), Some(url), Some(date)) = (
                field(item, "title"),
                field(item, "link"),
                field(item, "pubDate").and_then(pub_date),
            ) else {
                continue;
            };
            let Some(url) = article(feed, url) else {
                continue;
            };
            if title.is_empty() {
                continue;
            }
            let body = field(item, "content:encoded")
                .or_else(|| field(item, "description"))
                .unwrap_or("");
            if let Some(Some(text)) = pages.get(&url) {
                consider(date, &url, title, &format!("{body}. {text}"));
            } else {
                consider(date, &url, title, body);
            }
        }
    }
    entries.sort_by_key(|e| std::cmp::Reverse(e.published));
    entries.dedup_by(|a, b| a.published == b.published && a.url == b.url && a.title == b.title);
    entries.truncate(16);
    valid.then_some(entries)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rss(feed: Feed, title: &str, body: &str) -> String {
        format!(
            r#"<rss version="2.0"><channel><item>
          <title><![CDATA[{title}]]></title>
          <link>{}announcement/</link>
          <pubDate>Sat, 26 Dec 2026 20:43:11 +0000</pubDate>
          <description><![CDATA[<p>{body}</p>]]></description>
        </item></channel></rss>"#,
            feed.articles
        )
    }

    #[test]
    fn minimax_release_day_is_not_a_reset_time() {
        let md = r#"> ## v3.0.74 — 2026-09-28
> ### Limited-time offers
> * **Token Plan quota reset:** Token Plan quotas have been reset for all users following the launch of M3.1-Flash-Preview.
> * **Usage resets:** Subscribers can view available reset cards and the past 30 days of grant and usage history.
> * Fixed a 5-hour quota window reset countdown.
> ## Missing publication date
> * All quotas have been reset for all users."#;
        let entries = parse(FEEDS[4], md).unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(
            Some(entries[0].published),
            timestamp(&"2026-09-28T00:00:00Z".into())
        );
        assert_eq!(entries[0].starts_at, None);
        assert_eq!(entries[0].kind, Kind::Reset);
    }

    #[test]
    fn scheduled_requires_an_explicit_reset_timestamp() {
        let feed = FEEDS[0];
        let get = |body| parse(feed, &rss(feed, "Codex &amp; plans", body)).unwrap();
        let entries = get("Codex usage limits will be reset on 2027-01-01 at 00:30 UTC.");
        assert_eq!(entries[0].title, "Codex & plans");
        assert_eq!(
            Some(entries[0].published),
            pub_date("Sat, 26 Dec 2026 20:43:11 GMT")
        );
        assert_eq!(
            entries[0].starts_at,
            timestamp(&"2027-01-01T00:30:00Z".into())
        );
        assert_eq!(
            get("套餐额度将于 2027-01-01 08:30+08:00 统一重置。")[0].starts_at,
            entries[0].starts_at
        );
        assert_eq!(
            get("We'll reset all Codex rate limits on January 1, 2027 at 00:30 UTC.")[0].starts_at,
            entries[0].starts_at
        );
        for body in [
            "Quotas will be reset on 2027-01-01 at 08:30.",
            "Quotas will be reset at 2027-02-29T00:00:00Z.",
            "All users get one limit reset to use by 2027-01-01T00:30:00Z.",
            "为订阅用户赠送一张额度重置券。",
        ] {
            let entries = get(body);
            assert_eq!(entries.len(), 1, "{body}");
            assert!(serde_json::to_value(&entries[0])
                .unwrap()
                .get("startsAt")
                .is_none());
        }
    }

    #[test]
    fn distinguishes_unreadable_from_no_matching_news() {
        for feed in &FEEDS[..4] {
            let data = rss(
                *feed,
                "Feature update",
                "All quotas have been reset for all users.",
            );
            assert!(parse(*feed, &data.replace("+0000", "PST")).is_none());
            assert!(parse(
                *feed,
                &data.replace(feed.articles, "https://untrusted.example/")
            )
            .is_none());
            assert!(parse(*feed, "<html>Access denied</html>").is_none());
            if matches!(feed.provider, "codex" | "copilot") {
                assert!(parse(*feed, &data).unwrap().is_empty());
            }
            for body in [
                "API rate limits will be reset on 2027-01-01 at 00:30 UTC.",
                "Reset context after a retry. Your 5-hour quota resets each session.",
                "All users get a discount on model costs.",
                "Reset cancelled. Quotas will be reset at 2027-01-01T00:00:00Z.",
                "Your plan quotas will be reset every Monday.",
                "额度重置已延期。套餐额度将于 2027-01-01 08:30+08:00 统一重置。",
                "Users do not get one free limit reset.",
                "额度每周一重置。修复重置倒计时。",
            ] {
                assert!(
                    parse(*feed, &rss(*feed, feed.provider, body))
                        .unwrap()
                        .is_empty(),
                    "{body}"
                );
            }
        }
    }

    #[test]
    fn explicit_timezones_and_ambiguous_notices() {
        let utc = timestamp(&"2027-01-01T00:30:00Z".into());
        for body in [
            "We'll reset all Codex rate limits on December 31, 2026 at 4:30 PM PST.",
            "Gemini quotas will reset on December 31, 2026 at 5:30pm PDT.",
            "套餐额度将于北京时间2027年1月1日 08:30 统一重置。",
            "Usage limits will be reset at 2027-01-01T00:30:00Z.",
            "Usage limits will reset on Jan 1, 2027 at 12:30 AM GMT.",
        ] {
            let entries = parse(FEEDS[0], &rss(FEEDS[0], "Codex update", body)).unwrap();
            assert_eq!(entries[0].starts_at, utc, "{body}");
        }
        for body in [
            "Quotas will reset on January 1, 2027 at 8pm PT.",
            "Quotas will reset on January 1, 2027 at 13:30 PM PST.",
            "Quotas will reset soon. Redeem by 2027-01-01T00:30:00Z.",
            "Quotas will reset on 2027-01-01 at 08:30.",
        ] {
            let entries = parse(FEEDS[0], &rss(FEEDS[0], "Codex update", body)).unwrap();
            assert_eq!(entries[0].starts_at, None, "{body}");
        }
    }

    #[test]
    fn codex_rss_uses_complete_items_and_banked_grants() {
        let mut data = br#"<rss version="2.0"><channel><item>
            <title>Usage resets and Browser Developer mode</title>
            <link>https://developers.openai.com/codex/changelog/#codex-2026-06-11-app</link>
            <pubDate>Thu, 11 Jun 2026 00:00:00 GMT</pubDate>
            <content:encoded>&lt;li&gt;Added rate-limit reset banking for Plus and Pro users, including one free
            reset at launch.&lt;/li&gt;</content:encoded></item><item><title>"#.to_vec();
        data.push(0xe2);
        complete_prefix(&mut data).unwrap();
        let entries = parse(FEEDS[5], std::str::from_utf8(&data).unwrap()).unwrap();
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].kind, Kind::Voucher);
        assert_eq!(
            entries[0].url,
            format!("{CODEX_ANCHOR}codex-2026-06-11-app")
        );
        assert!(entries[0].starts_at.is_none());
        assert!(complete_prefix(&mut b"<rss><item>".to_vec()).is_none());
        assert!(article(
            FEEDS[5],
            "https://developers.openai.com/codex/changelog/#../evil"
        )
        .is_none());
    }

    #[test]
    fn credits_are_not_resets_and_require_an_offer_from_the_right_product() {
        let feed = FEEDS[7];
        for body in [
            "We’re offering Google AI Ultra subscribers USD $100 in bonus AI credits for Antigravity.",
            "用户充值后可额外获赠 100 积分。",
            "Users get 500 extra AI credits before 2027-01-01T00:30:00Z.",
        ] {
            let entries = parse(feed, &rss(feed, "Changes to Antigravity plans", body)).unwrap();
            assert_eq!(entries[0].kind, Kind::Credit);
            assert!(entries[0].starts_at.is_none());
        }
        assert!(parse(
            feed,
            &rss(feed, "How to top up Antigravity", "Get free AI credits.")
        )
        .unwrap()
        .is_empty());
        assert_eq!(
            parse(
                FEEDS[0],
                &rss(
                    FEEDS[0],
                    "Codex news",
                    "We are granting all subscribers $25 in credits."
                )
            )
            .unwrap()[0]
                .kind,
            Kind::Credit
        );
        let google = FEEDS[6];
        let google_news = |body| {
            let xml = rss(google, "Google updates", body).replace(
                "blog.google/announcement",
                "blog.google/innovation-and-ai/products/announcement",
            );
            parse(google, &xml).unwrap()
        };
        assert_eq!(
            google_news("Gemini users get 500 bonus AI credits.")[0].kind,
            Kind::Credit
        );
        for body in [
            "YouTube users get free credits.",
            "Gemini and Claude API users get free credits.",
            "Third-party Claude quotas have been reset for all users on Antigravity.",
            "Gemini users can top up credits. Learn how to get free AI credits.",
            "Gemini credits are available at 30% off on January 1, 2027 at 12:30 AM GMT.",
            "Gemini users get 1000 monthly AI credits.",
        ] {
            assert!(google_news(body).is_empty(), "{body}");
        }
    }

    #[test]
    fn schedules_only_explicit_grants_and_never_claim_deadlines() {
        let get = |body| parse(FEEDS[0], &rss(FEEDS[0], "Codex news", body)).unwrap();
        let utc = timestamp(&"2027-01-01T00:30:00Z".into());
        for (body, kind) in [
            (
                "Subscribers will receive 500 bonus AI credits on January 1, 2027 at 12:30 AM UTC.",
                Kind::Credit,
            ),
            (
                "Bonus credits will be added at 2027-01-01T00:30:00Z.",
                Kind::Credit,
            ),
            (
                "We will issue one banked reset on December 31, 2026 at 4:30 PM PST.",
                Kind::Voucher,
            ),
            (
                "Reset vouchers will be issued at 2027-01-01T00:30:00Z.",
                Kind::Voucher,
            ),
            (
                "将于北京时间2027年1月1日 08:30 发放一张重置券。",
                Kind::Voucher,
            ),
            ("将于北京时间2027年1月1日 08:30 发放100积分。", Kind::Credit),
        ] {
            let entries = get(body);
            assert_eq!(entries.len(), 1, "{body}");
            assert_eq!(entries[0].kind, kind, "{body}");
            assert_eq!(entries[0].starts_at, utc, "{body}");
        }
        for body in [
            "Subscribers will receive 500 extra credits by 2027-01-01T00:30:00Z.",
            "Reset vouchers will be granted before 2027-01-01T00:30:00Z.",
            "Users get one free reset to use by 2027-01-01T00:30:00Z.",
            "Users get extra credits. Claim on 2027-01-01T00:30:00Z.",
            "赠送一张重置券，将于北京时间2027年1月1日 08:30 到期。",
        ] {
            assert_eq!(get(body)[0].starts_at, None, "{body}");
        }
    }

    #[test]
    fn time_before_action_and_thousands_separators() {
        for (feed, body, kind) in [
            (FEEDS[0], "On January 1, 2027 at 12:30 AM UTC, we will reset all Codex rate limits.", Kind::Reset),
            (FEEDS[7], "Starting January 1, 2027 at 12:30 AM UTC, Gemini users will receive 1,000 bonus AI credits.", Kind::Credit),
            (FEEDS[0], "Reset credits will be issued on January 1, 2027 at 12:30 AM UTC.", Kind::Voucher),
        ] {
            let entries = parse(feed, &rss(feed, feed.provider, body)).unwrap();
            assert_eq!(entries[0].kind, kind);
            assert_eq!(entries[0].starts_at, timestamp(&"2027-01-01T00:30:00Z".into()), "{body}");
        }
        let deadline = "By January 1, 2027 at 12:30 AM UTC, reset credits will be issued.";
        assert_eq!(scheduled(deadline, Kind::Voucher), None);
        assert_eq!(
            scheduled(
                "On January 1, 2027 at 12:30 AM UTC, claim 1,000 bonus AI credits.",
                Kind::Credit
            ),
            None
        );
    }

    #[test]
    fn google_plan_articles_are_bounded_and_only_main_paragraphs_can_add_events() {
        let feed = FEEDS[7];
        let now = timestamp(&"2026-12-27T00:00:00Z".into()).unwrap();
        let data = rss(
            feed,
            "Changes to Antigravity plans",
            "New subscription options.",
        );
        let url = "https://antigravity.google/blog/announcement/";
        assert_eq!(google_targets(feed, &data, now), [url]);
        assert!(google_targets(feed, &data, now + 90 * 86400).is_empty());
        assert!(google_targets(
            feed,
            &data.replace(url, "https://antigravity.google.evil/blog/post/"),
            now
        )
        .is_empty());
        assert!(google_targets(feed, &rss(feed, "Product release", "New models."), now).is_empty());
        assert!(parse(feed, &data).unwrap().is_empty());
        let page = "<p>Quotas will be reset on 2027-01-01 at 00:30 UTC.</p><main><article><p>We’re offering Ultra subscribers bonus AI credits.</p><p>Claim by 2027-01-01 at 00:30 UTC.</p></article></main>";
        let pages = Pages::from([(url.into(), google_paragraphs(page))]);
        let items = parse_with_pages(feed, &data, &pages).unwrap();
        assert_eq!(items.len(), 1);
        assert_eq!(items[0].kind, Kind::Credit);
        assert_eq!(items[0].starts_at, None);
        assert!(parse_with_pages(
            feed,
            &data,
            &Pages::from([(url.into(), Some("Offer withdrawn.".into()))])
        )
        .unwrap()
        .is_empty());
    }

    #[tokio::test]
    #[ignore = "manual check of a historical public Google announcement"]
    async fn public_feeds_live_google_offer() {
        let feed = FEEDS[7];
        let client = reqwest::Client::builder()
            .https_only(true)
            .redirect(reqwest::redirect::Policy::none())
            .timeout(Duration::from_secs(15))
            .build()
            .unwrap();
        let data = read(&client, feed).await.unwrap();
        let as_of = timestamp(&"2026-05-20T00:00:00Z".into()).unwrap();
        let pages = google_pages(&client, feed, &data, as_of).await;
        let items = parse_with_pages(feed, &data, &pages).unwrap();
        let offer = items
            .iter()
            .find(|item| item.url.ends_with("/changes-to-antigravity-plans/"))
            .unwrap();
        assert_eq!(offer.kind, Kind::Credit);
        assert_eq!(offer.starts_at, None);
    }

    #[test]
    fn partial_is_distinct_from_empty_and_failed() {
        let mut report = Report {
            ok: vec!["codex", "gemini", "codex"],
            ..Report::default()
        };
        report.finish();
        assert_eq!(report.ok, ["codex", "gemini"]);
        assert_eq!(report.partial, ["gemini"]);
    }

    #[tokio::test]
    #[ignore = "manual check of public HTTPS feeds only"]
    async fn public_feeds_live() {
        for priority in [false, true] {
            let report = fetch_public(priority, false).await.unwrap();
            assert!(report.social.is_none());
            println!("{report:?}");
            assert!(report.partial.is_empty());
            if priority {
                assert_eq!(report.ok, ["codex", "gemini"]);
            } else {
                assert_eq!(
                    report.ok,
                    ["claude", "codex", "copilot", "cursor", "gemini", "minimax"]
                );
            }
        }
    }
}
