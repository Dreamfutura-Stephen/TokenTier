//! LiteLLM virtual-key budgets. Team and per-model limits remain independent.
use super::{get, RelayQuota};
use crate::usage_parser::timestamp;
use reqwest::Client;
use serde_json::Value;

pub(super) async fn query(
    client: &Client,
    base: &str,
    key: &str,
) -> Result<RelayQuota, &'static str> {
    // With no query parameter LiteLLM looks up the calling virtual key itself.
    parse(&get(client, format!("{base}/key/info"), Some(key)).await?)
}

fn amount(value: &Value) -> Result<f64, &'static str> {
    value
        .as_f64()
        .filter(|n| *n >= 0.0)
        .ok_or("invalid_response")
}

fn parse(body: &Value) -> Result<RelayQuota, &'static str> {
    let info = &body["info"];
    if info["blocked"] == true
        || matches!(
            info["status"].as_str(),
            Some("revoked" | "expired" | "deleted")
        )
    {
        return Err("unauthorized");
    }
    // A missing field may be a filtered response. Only an explicit null means no key cap.
    let spent = amount(&info["spend"])?;
    let mut budget = match info.get("max_budget").ok_or("invalid_response")? {
        Value::Null => None,
        value => {
            let limit = amount(value)?;
            Some((limit - spent, limit))
        }
    };
    let expires = &info["expires"];
    let mut valid_until = if expires.is_null() {
        None
    } else {
        Some(timestamp(expires).ok_or("invalid_response")?)
    };
    if let Some(reset) = timestamp(&info["budget_reset_at"]).filter(|_| budget.is_some()) {
        valid_until = Some(valid_until.map_or(reset, |end| end.min(reset)));
    }
    // All concurrent caps apply. Show the tightest remaining budget, paired
    // with its own cap. Never add the same spend across different periods.
    if !info["budget_limits"].is_null() {
        let windows = info["budget_limits"].as_array().ok_or("invalid_response")?;
        for window in windows {
            let period = window["budget_duration"]
                .as_str()
                .filter(|s| !s.is_empty())
                .ok_or("invalid_response")?;
            let limit = amount(&window["max_budget"])?;
            let usage = &info["budget_limits_usage"][period];
            let used = amount(&usage["current_spend"])?;
            if budget.is_none_or(|(left, _)| limit - used < left) {
                budget = Some((limit - used, limit));
            }
            if let Some(reset) =
                timestamp(&window["reset_at"]).or_else(|| timestamp(&usage["reset_at"]))
            {
                valid_until = Some(valid_until.map_or(reset, |end| end.min(reset)));
            }
        }
    }
    let (left, cap) = budget.ok_or("no_budget")?;
    Ok(RelayQuota {
        platform: "litellm",
        scope: "key",
        unit: "USD",
        remaining: Some(left),
        limit: Some(cap),
        unlimited: false,
        account_remaining: None,
        account_used: None,
        used_credits: None,
        account_used_credits: None,
        expires_at: valid_until,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn uses_current_key_budget_and_forwards_no_secrets() {
        let body = json!({"key":"private", "info":{
            "max_budget":100, "spend":3.25, "total_spend":350,
            "budget_reset_at":"2030-01-01T00:00:00Z", "expires":"2031-01-01T00:00:00Z",
            "metadata":{"owner":"private"}
        }});
        let result = parse(&body).unwrap();
        assert_eq!(result.remaining, Some(96.75));
        assert_eq!(result.limit, Some(100.0));
        assert_eq!(result.expires_at, Some(1893456000));
        assert!(!serde_json::to_string(&result).unwrap().contains("private"));
    }

    #[test]
    fn uses_most_restrictive_concurrent_window() {
        let mut body = json!({"info":{
            "max_budget":null, "spend":101,
            "budget_limits":[{"budget_duration":"1d","max_budget":5},{"budget_duration":"7d","max_budget":20}],
            "budget_limits_usage":{"1d":{"current_spend":1.5},"7d":{"current_spend":19,"reset_at":"2030-01-01T00:00:00Z"}}
        }});
        let result = parse(&body).unwrap();
        assert_eq!(result.remaining, Some(1.));
        assert_eq!(result.limit, Some(20.));
        assert_eq!(result.expires_at, Some(1893456000));
        body["info"]["budget_limits_usage"]["7d"] = Value::Null;
        assert_eq!(parse(&body).unwrap_err(), "invalid_response");
    }

    #[test]
    fn distinguishes_unlimited_from_zero_and_unavailable() {
        let mut body = json!({"info":{"max_budget":null,"spend":0}});
        assert_eq!(parse(&body).unwrap_err(), "no_budget");
        body["info"]["max_budget"] = json!(0);
        assert_eq!(parse(&body).unwrap().remaining, Some(0.));
        body["info"]["blocked"] = json!(true);
        assert_eq!(parse(&body).unwrap_err(), "unauthorized");
        for info in [
            json!({"spend":0}),
            json!({"max_budget":1}),
            json!({"max_budget":-1,"spend":0}),
        ] {
            assert_eq!(
                parse(&json!({"info":info})).unwrap_err(),
                "invalid_response"
            );
        }
    }
}
