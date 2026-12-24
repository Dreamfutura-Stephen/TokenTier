//! Hosted gateways have fixed origins. A custom URL must never be silently
//! substituted with a cloud service when sending a user's credential.
use super::{get, RelayQuota};
use crate::usage_parser::timestamp;
use reqwest::Client;
use serde_json::Value;

pub(super) fn platform(base: &str) -> Option<&'static str> {
    match base {
        "https://openrouter.ai" | "https://openrouter.ai/api" => Some("openrouter"),
        "https://ai-gateway.vercel.sh" => Some("vercel"),
        _ => None,
    }
}

pub(super) async fn query(
    client: &Client,
    base: &str,
    key: &str,
) -> Result<RelayQuota, &'static str> {
    match platform(base) {
        Some("openrouter") => {
            openrouter(&get(client, "https://openrouter.ai/api/v1/key".into(), Some(key)).await?)
        }
        Some("vercel") => vercel(&get(client, format!("{base}/v1/credits"), Some(key)).await?),
        _ => Err("invalid_address"),
    }
}

fn openrouter(body: &Value) -> Result<RelayQuota, &'static str> {
    let data = &body["data"];
    // Usage is lifetime spend. It must not be subtracted from a recurring cap.
    let (limit, remaining) = match (data.get("limit"), data.get("limit_remaining")) {
        (Some(Value::Null), Some(Value::Null)) if data["usage"].is_number() => (None, None),
        (Some(cap), Some(left)) => {
            let cap = cap
                .as_f64()
                .filter(|v| *v >= 0.)
                .ok_or("invalid_response")?;
            let left = left
                .as_f64()
                .filter(|v| *v >= 0. && *v <= cap)
                .ok_or("invalid_response")?;
            (Some(cap), Some(left))
        }
        _ => return Err("invalid_response"),
    };
    let mut expires_at = if data["expires_at"].is_null() {
        None
    } else {
        Some(timestamp(&data["expires_at"]).ok_or("invalid_response")?)
    };
    let budget = &data["effective_budget"];
    if budget["scope"] == "key_limit" {
        if let Some(reset) = timestamp(&budget["resets_at"]) {
            expires_at = Some(expires_at.map_or(reset, |end| end.min(reset)));
        }
    }
    Ok(RelayQuota {
        platform: "openrouter",
        scope: "key",
        unit: "USD",
        remaining,
        limit,
        unlimited: limit.is_none(),
        account_remaining: None,
        account_used: None,
        used_credits: None,
        account_used_credits: None,
        expires_at,
    })
}

fn vercel(body: &Value) -> Result<RelayQuota, &'static str> {
    // Team credit balance excludes Token Pass. Lifetime usage is not a cap.
    let amount = &body["balance"];
    let balance = amount
        .as_f64()
        .or_else(|| amount.as_str()?.parse().ok())
        .filter(|v| v.is_finite())
        .ok_or("invalid_response")?;
    Ok(RelayQuota {
        platform: "vercel",
        scope: "team",
        unit: "USD",
        remaining: Some(balance),
        limit: None,
        unlimited: false,
        account_remaining: None,
        account_used: None,
        used_credits: None,
        account_used_credits: None,
        expires_at: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn openrouter_respects_current_window_and_discards_private_data() {
        let response = json!({"data":{"label":"sensitive","limit":10,"limit_remaining":2.75,"usage":520,
            "effective_budget":{"scope":"key_limit","resets_at":"2030-01-01T00:00:00Z"}}});
        let q = openrouter(&response).unwrap();
        assert_eq!(q.remaining, Some(2.75));
        assert_eq!(q.expires_at, Some(1893456000));
        assert!(!json!(q).to_string().contains("sensitive"));
        assert!(
            openrouter(&json!({"data":{"limit":null,"limit_remaining":null,"usage":0}}))
                .unwrap()
                .unlimited
        );
        assert!(openrouter(&json!({"data":{"limit":5,"usage":1}})).is_err());
        assert!(openrouter(&json!({"data":{"limit":1,"limit_remaining":2}})).is_err());
    }

    #[test]
    fn vercel_does_not_double_count_token_pass_or_infer_a_limit() {
        let q =
            vercel(&json!({"balance":"0.00","token_pass":{"remaining":"3"},"total_used":"77.8"}))
                .unwrap();
        assert_eq!((q.remaining, q.limit, q.scope), (Some(0.), None, "team"));
        for value in [json!(null), json!("NaN"), json!("Infinity"), json!(false)] {
            assert!(vercel(&json!({"balance":value})).is_err());
        }
    }
}
