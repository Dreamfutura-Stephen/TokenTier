//! Preserve reported channel limits and query official API balances on demand.
use crate::{AppState, Channel};
use serde::{Deserialize, Serialize};
use serde_json::Number;
use std::time::Duration;

#[derive(Clone, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Quota {
    #[serde(skip_serializing_if = "Option::is_none")]
    quota_unit: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    quota_used: Option<Number>,
    #[serde(skip_serializing_if = "Option::is_none")]
    quota_limit: Option<Number>,
    #[serde(skip_serializing_if = "Option::is_none")]
    balance: Option<Number>,
    #[serde(skip_serializing_if = "Option::is_none")]
    used_percent: Option<Number>,
    #[serde(skip_serializing_if = "Option::is_none")]
    balance_limit: Option<Number>,
    #[serde(skip_serializing_if = "Option::is_none")]
    expires_at: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    countdown: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) plan_label: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    currency: Option<String>,
}

#[derive(Clone, Serialize)]
pub struct IslandBalance {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) checked: Option<u64>,
    pub(super) name: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) remaining: Option<f64>,
    #[serde(rename = "usedCredits", skip_serializing_if = "Option::is_none")]
    pub(super) used_credits: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) limit: Option<f64>,
    pub(super) unit: String,
}

// Mirrors channelQuota in ui/src/lib/quota.ts. Never treat a configured limit
// as a remaining amount, and never start a paid API request in the background.
pub fn island_balance(ch: &Channel, now: u64) -> Option<IslandBalance> {
    if ch.status != "ACTIVE"
        || ch.vendor_type == "Local"
        || ch.plan_type.as_deref() == Some("local")
    {
        return None;
    }
    let quota = &ch.quota;
    if let Some(expiry) = quota.expires_at.as_deref().filter(|s| !s.is_empty()) {
        let iso = if expiry.len() == 10 {
            format!("{expiry}T00:00:00Z")
        } else {
            expiry.to_owned()
        };
        if crate::usage_parser::timestamp(&serde_json::Value::String(iso))? <= now {
            return None;
        }
    }
    let kind = match quota.quota_unit.as_deref() {
        Some(unit) => unit,
        None if quota.balance.is_some() => "balance",
        None if quota.used_percent.is_some() => "percent",
        _ => return None,
    };
    let limit = match kind {
        "percent" => Some(100.0),
        "balance" => quota
            .balance_limit
            .as_ref()
            .or(quota.quota_limit.as_ref())
            .and_then(Number::as_f64),
        "tokens" | "credits" | "requests" => quota.quota_limit.as_ref().and_then(Number::as_f64),
        _ => return None,
    }
    .filter(|limit| *limit > 0.0);
    let mut used_credits = None;
    let remaining = match (&quota.balance, kind) {
        (Some(value), "balance") => value.as_f64(),
        _ => {
            let used = if kind == "percent" {
                quota.used_percent.as_ref().or(quota.quota_used.as_ref())
            } else {
                quota.quota_used.as_ref()
            }?
            .as_f64()?;
            if used < 0.0 {
                return None;
            }
            if kind == "credits" {
                // Overage is lost if usage is inferred from a clamped balance.
                used_credits = Some(used);
            }
            limit.map(|n| (n - used).max(0.0))
        }
    };
    if remaining.is_none() && used_credits.is_none() {
        return None;
    }
    let unit = match kind {
        "percent" => "%",
        "balance" => quota
            .currency
            .as_deref()
            .filter(|s| s.len() == 3 && s.bytes().all(|c| c.is_ascii_alphabetic()))
            .unwrap_or("balance"),
        _ => kind,
    };
    Some(IslandBalance {
        checked: None,
        name: ch.name.clone(),
        remaining,
        used_credits,
        limit,
        unit: unit.to_owned(),
    })
}

fn api_key<'a>(channels: &'a [Channel], id: usize, platform: &str) -> Option<&'a str> {
    let mut matched = channels.iter().filter(|ch| ch.id == id);
    let ch = matched.next()?;
    if matched.next().is_some() || ch.status != "ACTIVE" || ch.plan_type.as_deref() != Some("api") {
        return None;
    }
    // The model or display name alone cannot distinguish a third-party proxy.
    let base = ch.base_url.trim();
    let base = base.strip_suffix('/').unwrap_or(base);
    let key = ch.api_key.trim();
    let owner = match base {
        "https://api.deepseek.com"
        | "https://api.deepseek.com/v1"
        | "https://api.deepseek.com/beta"
        | "https://api.deepseek.com/anthropic" => "deepseek",
        "https://api.moonshot.cn"
        | "https://api.moonshot.cn/v1"
        | "https://api.moonshot.cn/anthropic" => "moonshot",
        "https://api.moonshot.ai"
        | "https://api.moonshot.ai/v1"
        | "https://api.moonshot.ai/anthropic" => "moonshot-intl",
        _ => return None,
    };
    if owner != platform || key.is_empty() || !key.bytes().all(|c| c.is_ascii_graphic()) {
        return None;
    }
    Some(key)
}

#[derive(Deserialize)]
struct BalanceResponse {
    balance_infos: Vec<Balance>,
}

#[derive(Deserialize, Serialize)]
pub struct Balance {
    currency: String,
    #[serde(rename(deserialize = "total_balance"))]
    total: String,
    #[serde(rename(deserialize = "granted_balance"))]
    granted: String,
    #[serde(rename(serialize = "topUp", deserialize = "topped_up_balance"))]
    top_up: String,
}

impl BalanceResponse {
    fn validated(self) -> Option<Vec<Balance>> {
        let balances = self.balance_infos;
        let mut currencies = std::collections::HashSet::new();
        for row in &balances {
            if !matches!(row.currency.as_str(), "CNY" | "USD")
                || !currencies.insert(&row.currency)
                || [&row.total, &row.granted, &row.top_up]
                    .iter()
                    .any(|s| s.len() > 48 || !s.parse::<f64>().is_ok_and(f64::is_finite))
            {
                return None;
            }
        }
        (!balances.is_empty()).then_some(balances)
    }
}

#[tauri::command]
pub async fn get_deepseek_balance(
    channel_id: usize,
    state: tauri::State<'_, AppState>,
) -> Result<Vec<Balance>, &'static str> {
    let mut changes = crate::local_usage::sources::subscribe();
    if !crate::local_usage::sources::quota_allowed() {
        return Err("permission_denied");
    }
    let key = {
        let channels = state.channels.lock().map_err(|_| "unavailable")?;
        api_key(&channels, channel_id, "deepseek")
            .ok_or("unavailable")?
            .to_owned()
    };
    tokio::select! {
        biased;
        _ = changes.changed() => Err("permission_denied"),
        result = query_balance(key) => {
            if crate::local_usage::sources::quota_allowed() { result } else { Err("permission_denied") }
        }
    }
}

const DEEPSEEK: &str = "https://api.deepseek.com/user/balance";

#[derive(Serialize)]
pub struct OfficialBalance {
    currency: String,
    total: String,
}

#[tauri::command]
pub async fn query_official_balance(
    platform: String,
    key: Option<String>,
    channel_id: Option<usize>,
    state: tauri::State<'_, AppState>,
) -> Result<Vec<OfficialBalance>, &'static str> {
    use crate::local_usage::sources;
    let mut changes = sources::subscribe();
    if !sources::quota_allowed() {
        return Err("permission_denied");
    }
    let key = match (key, channel_id) {
        (Some(key), None) => key,
        (None, Some(id)) => {
            let channels = state.channels.lock().map_err(|_| "unavailable")?;
            api_key(&channels, id, &platform)
                .ok_or("missing_key")?
                .to_owned()
        }
        _ => return Err("unauthorized"),
    };
    if key.is_empty() || key.len() > 4096 || !key.bytes().all(|c| c.is_ascii_graphic()) {
        return Err("unauthorized");
    }
    tokio::select! {
        biased;
        _ = changes.changed() => Err("permission_denied"),
        result = official(&platform, key) => {
            if sources::quota_allowed() && !changes.has_changed().unwrap_or(true) {
                result
            } else {
                Err("permission_denied")
            }
        }
    }
}

async fn official(platform: &str, key: String) -> Result<Vec<OfficialBalance>, &'static str> {
    // API credentials are bound to exactly one origin. Never probe alternative regions.
    let (url, currency) = match platform {
        "deepseek" => {
            return Ok(query_balance(key)
                .await?
                .into_iter()
                .map(|row| OfficialBalance {
                    currency: row.currency,
                    total: row.total,
                })
                .collect())
        }
        "moonshot" => ("https://api.moonshot.cn/v1/users/me/balance", "CNY"),
        "moonshot-intl" => ("https://api.moonshot.ai/v1/users/me/balance", "USD"),
        _ => return Err("unsupported"),
    };
    let data = fetch(url, key)
        .await?
        .json::<serde_json::Value>()
        .await
        .map_err(|_| "invalid_response")?;
    Ok(vec![
        moonshot_balance(&data, currency).ok_or("invalid_response")?
    ])
}

fn moonshot_balance(body: &serde_json::Value, currency: &str) -> Option<OfficialBalance> {
    if body["status"] != true {
        return None;
    }
    // The reported available balance already includes vouchers and adjusts for cash debt.
    let total = body["data"]["available_balance"].as_number()?;
    total.as_f64().filter(|n| n.is_finite())?;
    Some(OfficialBalance {
        currency: currency.to_owned(),
        total: total.to_string(),
    })
}

async fn query_balance(key: String) -> Result<Vec<Balance>, &'static str> {
    fetch(DEEPSEEK, key)
        .await?
        .json::<BalanceResponse>()
        .await
        .ok()
        .and_then(BalanceResponse::validated)
        .ok_or("invalid_response")
}

async fn fetch(url: &'static str, key: String) -> Result<reqwest::Response, &'static str> {
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(10))
        .build()
        .map_err(|_| "unavailable")?;
    let response = client
        .get(url)
        .bearer_auth(key)
        .send()
        .await
        .map_err(|_| "unavailable")?;
    match response.status().as_u16() {
        200 => Ok(response),
        401 | 403 => Err("unauthorized"),
        _ => Err("unavailable"),
    }
}

#[cfg(test)]
mod tests {
    use super::{api_key, BalanceResponse};
    use crate::{default_config, Channel, ConfigData};
    use serde_json::json;

    #[test]
    fn moonshot_uses_available_balance_only_on_success() {
        let mut body = json!({"status": true, "data": {"available_balance": 49.58894, "cash_balance": 3.00001}});
        assert_eq!(
            json!(super::moonshot_balance(&body, "CNY")),
            json!({"currency":"CNY","total":"49.58894"})
        );
        body["data"]["available_balance"] = json!(0);
        assert_eq!(
            json!(super::moonshot_balance(&body, "USD")),
            json!({"currency":"USD","total":"0"})
        );
        body["status"] = json!(false);
        assert!(super::moonshot_balance(&body, "CNY").is_none());
        for value in [json!(null), json!("NaN"), json!(false)] {
            assert!(super::moonshot_balance(
                &json!({"status": true, "data":{"available_balance":value}}),
                "USD"
            )
            .is_none());
        }
    }

    #[tokio::test]
    async fn official_query_rejects_unknown_destinations() {
        for provider in ["siliconflow", "https://api.moonshot.cn", "deepseek/other"] {
            assert!(matches!(
                super::official(provider, "test".into()).await,
                Err("unsupported")
            ));
        }
    }

    #[test]
    fn island_balances_only_expose_reported_active_quota() {
        let mut ch = default_config().channels.remove(0);
        ch.name = "Demo".into();
        ch.api_key = "private-key".into();
        ch.base_url = "https://hidden.invalid".into();
        let now = 1_790_000_000;
        assert!(super::island_balance(&ch, now).is_none());
        ch.quota = serde_json::from_value(json!({"balance": 0, "currency": "CNY"})).unwrap();
        assert_eq!(
            json!(super::island_balance(&ch, now)),
            json!({"name": "Demo", "unit": "CNY", "remaining": 0.0})
        );
        ch.quota = serde_json::from_value(json!({"usedPercent": 88})).unwrap();
        assert_eq!(
            json!(super::island_balance(&ch, now)),
            json!({"name": "Demo", "unit": "%", "remaining": 12.0, "limit": 100.0})
        );
        ch.quota = serde_json::from_value(json!({
            "quotaUnit": "tokens", "quotaUsed": 125, "quotaLimit": 100
        }))
        .unwrap();
        assert_eq!(
            super::island_balance(&ch, now).unwrap().remaining,
            Some(0.0)
        );
        assert!(json!(super::island_balance(&ch, now))
            .get("usedCredits")
            .is_none());
        ch.quota = serde_json::from_value(json!({
            "quotaUnit": "credits", "quotaUsed": 125, "quotaLimit": 100
        }))
        .unwrap();
        assert_eq!(
            json!(super::island_balance(&ch, now)),
            json!({"name":"Demo","unit":"credits","remaining":0.0,"limit":100.0,"usedCredits":125.0})
        );
        ch.quota = serde_json::from_value(json!({"quotaUnit":"credits","quotaUsed":125})).unwrap();
        assert_eq!(
            json!(super::island_balance(&ch, now)),
            json!({"name":"Demo","unit":"credits","usedCredits":125.0})
        );
        ch.status = "INACTIVE".into();
        assert!(super::island_balance(&ch, now).is_none());
    }

    #[test]
    fn island_omits_unknown_or_expired_allowances() {
        let mut ch = default_config().channels.remove(0);
        for fields in [
            json!({"quotaUnit":"requests", "quotaLimit":10}),
            json!({"quotaUnit":"credits", "quotaUsed":-1, "quotaLimit":10}),
            json!({"balance":17, "expiresAt":"2025-10-03"}),
            json!({"balance":17, "expiresAt":"2025-10-03T01:20:00+08:00"}),
        ] {
            ch.quota = serde_json::from_value(fields).unwrap();
            assert!(super::island_balance(&ch, 1_790_000_000).is_none());
        }
    }

    #[test]
    fn preserves_optional_channel_quota_without_fabricating_balances() {
        let mut config = serde_json::to_value(default_config()).unwrap();
        let channel = config["channels"][0].as_object_mut().unwrap();
        let quota = json!({
            "quotaUnit": "balance", "quotaUsed": 12.5, "quotaLimit": 100,
            "balance": 0, "usedPercent": 100, "balanceLimit": 12.5,
            "expiresAt": "2027-01-01", "countdown": "10d", "planLabel": "Basic", "currency": "CNY"
        });
        for (key, value) in quota.as_object().unwrap() {
            assert!(!channel.contains_key(key));
            channel.insert(key.clone(), value.clone());
        }
        let restored: ConfigData = serde_json::from_value(config.clone()).unwrap();
        assert_eq!(serde_json::to_value(restored).unwrap(), config);
    }

    #[test]
    fn accepts_channels_created_without_the_legacy_seeding_field() {
        let row = json!({"id": 2, "name": "DeepSeek", "vendorType": "OpenAI", "models": [],
            "status": "ACTIVE", "weight": 10, "baseUrl": "https://api.deepseek.com/v1"});
        let channel: Channel = serde_json::from_value(row).unwrap();
        assert!(!channel.is_seeding);
    }

    #[test]
    fn stored_keys_are_bound_to_the_official_provider_and_region() {
        let mut channels = default_config().channels;
        channels[0].plan_type = Some("api".into());
        channels[0].api_key = "sample".into();
        for (host, platform) in [
            ("api.moonshot.cn", "moonshot"),
            ("api.moonshot.ai", "moonshot-intl"),
            ("api.deepseek.com", "deepseek"),
        ] {
            for suffix in ["", "/", "/v1", "/v1/", "/anthropic"] {
                channels[0].base_url = format!("https://{host}{suffix}");
                for requested in ["moonshot", "moonshot-intl", "deepseek", "other"] {
                    assert_eq!(
                        api_key(&channels, 1, requested),
                        (requested == platform).then_some("sample")
                    );
                }
            }
            for suffix in [".example", "@other.test", "/v1?name=proxy", "/proxy"] {
                channels[0].base_url = format!("https://{host}{suffix}");
                assert!(api_key(&channels, 1, platform).is_none());
            }
        }
    }

    #[test]
    fn balance_lookup_requires_one_explicit_official_api_channel() {
        let mut channels = default_config().channels;
        channels[0].plan_type = Some("api".into());
        channels[0].api_key = "sample".into();
        for suffix in ["", "/", "/v1", "/v1/", "/beta/", "/anthropic"] {
            channels[0].base_url = format!("https://api.deepseek.com{suffix}");
            assert_eq!(api_key(&channels, 1, "deepseek"), Some("sample"));
        }
        for address in [
            "https://api.deepseek.com.example/v1",
            "http://api.deepseek.com",
            "https://api.deepseek.com@other.example",
            "https://api.deepseek.com:443/v1",
            "https://api.deepseek.com/v1?key=abc",
            "https://example.test/v1",
        ] {
            channels[0].base_url = address.into();
            assert!(api_key(&channels, 1, "deepseek").is_none());
        }
        channels[0].base_url = "https://api.deepseek.com".into();
        assert!(api_key(&channels, 2, "deepseek").is_none());
        channels.push(channels[0].clone());
        assert!(api_key(&channels, 1, "deepseek").is_none());
        channels.pop();
        channels[0].status = "INACTIVE".into();
        assert!(api_key(&channels, 1, "deepseek").is_none());
        channels[0].status = "ACTIVE".into();
        channels[0].plan_type = Some("codingplan".into());
        assert!(api_key(&channels, 1, "deepseek").is_none());
        channels[0].plan_type = Some("api".into());
        channels[0].api_key = " ".into();
        assert!(api_key(&channels, 1, "deepseek").is_none());
    }

    #[test]
    fn balance_results_keep_decimal_precision_and_only_known_fields() {
        let mut row = json!({"currency": "USD", "total_balance": "0.000012",
            "granted_balance": "0", "topped_up_balance": "0.000012", "extra": "private"});
        let parse = |entry| {
            serde_json::from_value::<BalanceResponse>(json!({
                "is_available": false, "balance_infos": [entry]
            }))
            .unwrap()
            .validated()
        };
        assert_eq!(
            serde_json::to_value(parse(row.clone()).unwrap()).unwrap(),
            json!([{"currency": "USD", "total": "0.000012", "granted": "0", "topUp": "0.000012"}])
        );
        row["currency"] = json!("unknown");
        assert!(parse(row.clone()).is_none());
        row["currency"] = json!("CNY");
        row["total_balance"] = json!("not a balance");
        assert!(parse(row).is_none());
    }
}
