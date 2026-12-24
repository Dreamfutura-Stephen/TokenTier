//! Sub2API /v1/usage (backend/internal/handler/gateway_handler.go).
//! Read the server's balance only. Usage and model statistics may overlap local logs.
use super::{get, RelayQuota};
use crate::usage_parser::timestamp;
use reqwest::Client;
use serde_json::Value;

pub(super) fn matches_settings(body: &Value) -> bool {
    let data = &body["data"];
    body["code"] == 0
        && data["hide_ccs_import_button"].is_boolean()
        && data["purchase_subscription_enabled"].is_boolean()
        && data["api_base_url"].is_string()
}

pub(super) async fn query(
    client: &Client,
    base: &str,
    key: &str,
) -> Result<RelayQuota, &'static str> {
    parse(&get(client, format!("{base}/v1/usage"), Some(key)).await?)
}

fn parse(body: &Value) -> Result<RelayQuota, &'static str> {
    if body["isValid"] == false || body["status"] == "expired" {
        return Err("unauthorized");
    }
    if body["isValid"] != true {
        return Err("invalid_response");
    }
    let subscription = &body["subscription"];
    let (scope, remaining, limit, expires) = match body["mode"].as_str() {
        Some("quota_limited") => {
            let quota = &body["quota"];
            // Some keys only expose spend caps per window. These are not a balance.
            if quota.is_null() && body["rate_limits"].is_array() {
                return Err("no_budget");
            }
            if quota["unit"] != "USD" {
                return Err("invalid_response");
            }
            let limit = quota["limit"]
                .as_f64()
                .filter(|v| *v > 0.)
                .ok_or("invalid_response")?;
            let left = quota["remaining"]
                .as_f64()
                .filter(|v| *v <= limit)
                .ok_or("invalid_response")?;
            ("key", Some(left), Some(limit), &body["expires_at"])
        }
        Some("unrestricted") if body["unit"] == "USD" && subscription.is_object() => {
            // The server returns the tightest of the daily/weekly/monthly budgets.
            // Its -1 sentinel applies only to subscriptions with no limits.
            let left = body["remaining"].as_f64().ok_or("invalid_response")?;
            let no_limits = ["daily_limit_usd", "weekly_limit_usd", "monthly_limit_usd"]
                .iter()
                .all(|field| {
                    subscription
                        .get(*field)
                        .is_some_and(|v| v.is_null() || v.as_f64() == Some(0.))
                });
            if left < 0. && !(left == -1. && no_limits) {
                return Err("invalid_response");
            }
            (
                "subscription",
                (left >= 0.).then_some(left),
                None,
                &subscription["expires_at"],
            )
        }
        Some("unrestricted") if body["unit"] == "USD" => {
            let balance = body["balance"].as_f64().ok_or("invalid_response")?;
            ("account", Some(balance), None, &body["expires_at"])
        }
        _ => return Err("invalid_response"),
    };
    let expires_at = if expires.is_null() {
        None
    } else {
        Some(
            timestamp(expires)
                .filter(|v| (1..=253_402_300_799).contains(v))
                .ok_or("invalid_response")?,
        )
    };
    Ok(RelayQuota {
        platform: "sub2api",
        scope,
        unit: "USD",
        remaining,
        limit,
        unlimited: remaining.is_none(),
        account_remaining: None,
        account_used: None,
        used_credits: None,
        account_used_credits: None,
        expires_at,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn requires_specific_public_settings_even_for_custom_branding() {
        let mut response = json!({"code":0, "data":{"site_name":"Example", "api_base_url":"",
            "hide_ccs_import_button":true,"purchase_subscription_enabled":false}});
        assert!(matches_settings(&response));
        response["data"]["hide_ccs_import_button"] = Value::Null;
        assert!(!matches_settings(&response));
    }

    #[test]
    fn key_quota_is_distinct_from_rate_caps_and_usage_statistics() {
        let mut body = json!({"mode":"quota_limited","isValid":true,"status":"quota_exhausted",
            "quota":{"unit":"USD","limit":12,"remaining":0},"expires_at":"2026-01-01T08:00:00+08:00",
            "rate_limits":[{"window":"5h","remaining":3}],"model_stats":[{"cost":20}]});
        let result = parse(&body).unwrap();
        assert_eq!(result.limit, Some(12.));
        assert_eq!(result.remaining, Some(0.));
        assert_eq!(result.expires_at, Some(1767225600));
        assert!(!result.unlimited);
        body["quota"] = Value::Null;
        assert_eq!(parse(&body).unwrap_err(), "no_budget");
    }

    #[test]
    fn negative_wallet_is_not_unlimited_or_added_to_subscription_quota() {
        let mut body = json!({"mode":"unrestricted","isValid":true,"unit":"USD","balance":-1});
        let wallet = parse(&body).unwrap();
        assert_eq!(wallet.remaining, Some(-1.));
        assert!(!wallet.unlimited);
        body["subscription"] =
            json!({"daily_limit_usd":4,"weekly_limit_usd":null,"monthly_limit_usd":null});
        body["remaining"] = json!(1.25);
        assert_eq!(parse(&body).unwrap().remaining, Some(1.25));
        body["remaining"] = json!(-1);
        assert_eq!(parse(&body).unwrap_err(), "invalid_response");
        body["subscription"]["daily_limit_usd"] = Value::Null;
        assert!(parse(&body).unwrap().unlimited);
    }

    #[test]
    fn incomplete_and_denied_responses_are_not_quota() {
        let mut body = json!({"mode":"unrestricted","unit":"USD","isValid":true,"planName":"Pro"});
        assert_eq!(parse(&body).unwrap_err(), "invalid_response");
        body["balance"] = json!(50);
        body["isValid"] = json!(false);
        assert_eq!(parse(&body).unwrap_err(), "unauthorized");
    }
}
