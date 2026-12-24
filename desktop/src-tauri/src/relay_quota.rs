//! Read-only relay balances. A balance is a snapshot, never a billable call:
//! Magpie and CC Switch remain the only importers of relay request logs.
mod hosted;
mod litellm;
mod sub2api;

use crate::local_usage::sources;
use reqwest::{Client, Url};
use serde::Serialize;
use serde_json::Value;
use std::time::Duration;

const DENIED: &str = "relay_permission_denied";

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RelayQuota {
    platform: &'static str,
    scope: &'static str,
    unit: &'static str,
    remaining: Option<f64>,
    limit: Option<f64>,
    unlimited: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    account_remaining: Option<f64>,
    // Same display unit as account_remaining. Never mix this with raw credits.
    #[serde(skip_serializing_if = "Option::is_none")]
    account_used: Option<f64>,
    // Raw site units, independent of the currency used to display balances.
    #[serde(skip_serializing_if = "Option::is_none")]
    used_credits: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    account_used_credits: Option<u64>,
    expires_at: Option<u64>,
}

#[tauri::command]
pub async fn query_relay_quota(
    address: String,
    key: String,
    platform: String,
) -> Result<RelayQuota, &'static str> {
    let mut changes = sources::subscribe();
    tokio::select! {
        biased;
        _ = changes.changed() => Err(DENIED),
        result = query(address.trim(), key.trim(), &platform, sources::relay_allowed) => {
            let result = result?;
            if sources::relay_allowed(result.platform) && !changes.has_changed().unwrap_or(true) {
                Ok(result)
            } else {
                Err(DENIED)
            }
        }
    }
}

fn root(address: &str) -> Result<String, &'static str> {
    let url = Url::parse(address).map_err(|_| "invalid_address")?;
    let local = matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"));
    if !(url.scheme() == "https" || (local && url.scheme() == "http"))
        || address.len() > 2048
        || address.contains('\\')
        || address.chars().any(|c| c.is_control() || c.is_whitespace())
        || !address.split_once("://").is_some_and(|(_, rest)| {
            !rest.starts_with('/') && !rest.split('/').next().unwrap_or("").contains('@')
        })
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err("invalid_address");
    }
    let path = url.path().trim_end_matches('/');
    let prefix = path
        .strip_suffix("/v1")
        .unwrap_or(path)
        .trim_end_matches('/');
    Ok(format!("{}{prefix}", url.origin().ascii_serialization()))
}

// Never follow a server-supplied address, forward a response body, or surface
// an HTTP error carrying the caller's address/credentials in the UI.
async fn get(client: &Client, url: String, key: Option<&str>) -> Result<Value, &'static str> {
    let mut request = client.get(url);
    if let Some(key) = key {
        request = request.bearer_auth(key);
    }
    let mut res = request.send().await.map_err(|_| "unavailable")?;
    match res.status().as_u16() {
        200 => {}
        401 | 403 => return Err("unauthorized"),
        404 | 405 => return Err("unsupported"),
        _ => return Err("unavailable"),
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = res.chunk().await.map_err(|_| "unavailable")? {
        if bytes.len() + chunk.len() > 512 * 1024 {
            return Err("invalid_response");
        }
        bytes.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&bytes).map_err(|_| "invalid_response")
}

fn detect(status: &Value) -> Result<&'static str, &'static str> {
    // Done Hub and One Hub share the legacy billing API, including sites
    // that have changed the default product name.
    let name = status["system_name"]
        .as_str()
        .unwrap_or_default()
        .to_ascii_lowercase();
    let hub = status["PaymentUSDRate"].is_number()
        && status["UptimeEnabled"].is_boolean()
        && status["display_in_currency"].is_boolean()
        && status["quota_per_unit"].is_number();
    if matches!(name.as_str(), "done hub" | "donehub" | "done-hub")
        || (hub
            && status["GeminiAPIEnabled"].is_boolean()
            && status["ClaudeAPIEnabled"].is_boolean())
    {
        return Ok("done-hub");
    }
    if hub || matches!(name.as_str(), "one hub" | "onehub" | "one-hub") {
        return Ok("one-hub");
    }
    if status["quota_display_type"].is_string()
        || status["linuxdo_oauth"].is_boolean()
        || status["usd_exchange_rate"].is_number()
        || matches!(status["system_name"].as_str(), Some("New API" | "NewAPI"))
    {
        Ok("new-api")
    } else if (status["quota_per_unit"].is_number() && status["display_in_currency"].is_boolean())
        || matches!(status["system_name"].as_str(), Some("One API" | "OneAPI"))
    {
        Ok("one-api")
    } else {
        Err("unsupported")
    }
}

async fn query(
    address: &str,
    key: &str,
    platform: &str,
    allowed: impl Fn(&str) -> bool,
) -> Result<RelayQuota, &'static str> {
    let base = root(address)?;
    let require = |id: &str| allowed(id).then_some(()).ok_or(DENIED);
    let official = hosted::platform(&base);
    // An auto probe must have at least one applicable grant, even for a
    // public status endpoint. Hosted services are known from the URL alone.
    require(official.unwrap_or(platform))?;
    if key.is_empty() || key.len() > 4096 || !key.bytes().all(|c| c.is_ascii_graphic()) {
        return Err("unauthorized");
    }
    let mut builder = Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(8));
    if base.starts_with("http://") {
        builder = builder.no_proxy(); // Loopback requests never leave the machine.
    }
    let client = builder.build().map_err(|_| "unavailable")?;
    if let Some(official) = official {
        if platform != "auto" && platform != official {
            return Err("invalid_address");
        }
        return hosted::query(&client, &base, key).await;
    }
    let selected = match platform {
        "openrouter" | "vercel" => return Err("invalid_address"),
        "sub2api" => return sub2api::query(&client, &base, key).await,
        "litellm" => return litellm::query(&client, &base, key).await,
        "auto" => None,
        "one-api" => Some("one-api"),
        "one-hub" => Some("one-hub"),
        "done-hub" => Some("done-hub"),
        "new-api" => Some("new-api"),
        _ => return Err("unsupported"),
    };
    // Identification requests never carry a key. Only the selected protocol
    // may receive it, even when authorization or parsing fails.
    let status = match get(&client, format!("{base}/api/status"), None).await {
        Ok(mut body) if body["success"] == true => body["data"].take(),
        Err("unavailable") => return Err("unavailable"),
        _ => Value::Null,
    };
    let platform = match selected {
        Some(id) => id,
        None if status.is_null() => {
            let settings = get(&client, format!("{base}/api/v1/settings/public"), None).await;
            if settings.as_ref().is_ok_and(sub2api::matches_settings) {
                require("sub2api")?;
                return sub2api::query(&client, &base, key).await;
            }
            if get(&client, format!("{base}/"), None)
                .await
                .is_ok_and(|body| body == "LiteLLM: RUNNING")
            {
                require("litellm")?;
                return litellm::query(&client, &base, key).await;
            }
            return Err("unsupported");
        }
        None => detect(&status)?,
    };
    // Re-read the permission after asynchronous identification and before
    // each credential-bearing request, including the second billing GET.
    require(platform)?;
    if platform == "new-api" {
        let usage = get(&client, format!("{base}/api/usage/token/"), Some(key)).await?;
        return new_api(&status, &usage);
    }
    let billing = format!("{base}/v1/dashboard/billing");
    let sub = get(&client, format!("{billing}/subscription"), Some(key)).await?;
    if sub["object"] != "billing_subscription" {
        return Err("invalid_response");
    }
    require(platform)?;
    let usage = get(&client, format!("{billing}/usage"), Some(key)).await?;
    one_api(platform, &status, &sub, &usage)
}

fn expiry(value: &Value) -> Result<Option<u64>, &'static str> {
    match value.as_i64() {
        Some(0 | -1) => Ok(None),
        Some(seconds @ 1..=253_402_300_799) => Ok(Some(seconds as u64)),
        None if value.is_null() => Ok(None),
        _ => Err("invalid_response"),
    }
}

// Integers must survive the JSON round trip through the WebView.
pub(super) const MAX_CREDITS: u64 = (1 << 53) - 1;

fn raw_credits(value: &Value) -> Option<u64> {
    value.as_u64().filter(|n| *n <= MAX_CREDITS)
}

fn new_api(status: &Value, body: &Value) -> Result<RelayQuota, &'static str> {
    let data = &body["data"];
    if body["success"] == false || body["code"] == false {
        return Err("unauthorized");
    }
    if !(body["code"] == true || body["success"] == true) || data["object"] != "token_usage" {
        return Err("invalid_response");
    }
    // /api/usage/token/ reports raw credits. Keep unrecognized site currencies
    // in credits; never guess an exchange rate or combine user and token quotas.
    let per_unit = status["quota_per_unit"].as_f64().filter(|n| *n > 0.);
    let rate = status["usd_exchange_rate"].as_f64().filter(|n| *n > 0.);
    let (unit, divisor, factor) = match (status["quota_display_type"].as_str(), per_unit, rate) {
        (Some("USD"), Some(n), _) => ("USD", n, 1.),
        (Some("CNY"), Some(n), Some(rate)) => ("CNY", n, rate),
        (None, Some(n), _) if status["display_in_currency"] == true => ("USD", n, 1.),
        _ => ("credits", 1., 1.),
    };
    let unlimited = data["unlimited_quota"]
        .as_bool()
        .ok_or("invalid_response")?;
    let amount = |field: &str| {
        data[field]
            .as_f64()
            .map(|v| v / divisor * factor)
            .filter(|v| v.is_finite())
            .ok_or("invalid_response")
    };
    let (remaining, limit) = if unlimited {
        (None, None)
    } else {
        let limit = amount("total_granted")?;
        if limit < 0. {
            return Err("invalid_response");
        }
        (Some(amount("total_available")?), Some(limit))
    };
    // controller/token.go: total_granted = RemainQuota + UsedQuota.
    // An unlimited key's balance is not a cap. Never infer usage from it.
    let used_credits = if !unlimited && data["total_used"].is_null() {
        raw_credits(&data["total_granted"])
            .zip(raw_credits(&data["total_available"]))
            .and_then(|(cap, left)| cap.checked_sub(left))
    } else {
        raw_credits(&data["total_used"])
    };
    Ok(RelayQuota {
        platform: "new-api",
        used_credits,
        account_used_credits: raw_credits(&data["user_quota"]["total_used"]),
        scope: "key",
        unit,
        remaining,
        limit,
        unlimited,
        account_remaining: data["user_quota"]["total_available"]
            .as_f64()
            .map(|v| v / divisor * factor)
            .filter(|v| v.is_finite()),
        account_used: data["user_quota"]["total_used"]
            .as_f64()
            .map(|v| v / divisor * factor)
            .filter(|v| v.is_finite() && *v >= 0.),
        expires_at: expiry(&data["expires_at"])?,
    })
}

fn one_api(
    platform: &'static str,
    status: &Value,
    sub: &Value,
    usage: &Value,
) -> Result<RelayQuota, &'static str> {
    if usage["object"] != "list" {
        return Err("invalid_response");
    }
    // One API's OpenAI-compatible endpoint returns usage in hundredths,
    // including when the instance displays raw quota instead of USD.
    let limit = sub["hard_limit_usd"]
        .as_f64()
        .filter(|v| *v >= 0.)
        .ok_or("invalid_response")?;
    let used = usage["total_usage"]
        .as_f64()
        .filter(|v| *v >= 0.)
        .ok_or("invalid_response")?
        / 100.;
    // All three upstream billing controllers divide integer quota by
    // quota_per_unit in currency mode, then multiply by 100 in either mode.
    // Never assume a site rate or round a fractional charge into whole points.
    let used_credits = match status["display_in_currency"].as_bool() {
        Some(false) => Some(used),
        Some(true) => status["quota_per_unit"]
            .as_f64()
            .filter(|n| *n > 0.)
            .map(|n| used * n),
        None => None,
    }
    .filter(|n| {
        *n <= MAX_CREDITS as f64 && (*n - n.round()).abs() <= (4. * f64::EPSILON * n).min(0.01)
    })
    .map(|n| n.round() as u64);
    let unlimited = platform == "one-api" && limit == 100_000_000.;
    Ok(RelayQuota {
        platform,
        scope: "billing",
        used_credits,
        account_used_credits: None,
        unit: if status["display_in_currency"] == true {
            "USD"
        } else {
            "credits"
        },
        remaining: (!unlimited).then_some(limit - used),
        limit: (!unlimited).then_some(limit),
        unlimited,
        account_remaining: None,
        account_used: None,
        expires_at: expiry(&sub["access_until"])?,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
    use tokio::net::TcpListener;

    #[test]
    fn normalizes_deployment_path_and_restricts_cleartext_to_loopback() {
        for (input, expected) in [
            ("https://relay.test/v1/", "https://relay.test"),
            ("https://v1/", "https://v1"),
            ("https://relay.test/team/v1", "https://relay.test/team"),
            ("http://localhost:3000", "http://localhost:3000"),
            ("http://[::1]/", "http://[::1]"),
        ] {
            assert_eq!(root(input).unwrap(), expected);
        }
        for address in [
            "http://relay.test",
            "http://localhost.example",
            "https://example.test@evil.test",
            "https://user:pass@relay.test",
            "https://relay.test?q=test",
            "https://relay.test/#key",
            "https:///relay.test",
            "https://fake\\@relay.test",
            "ftp://localhost",
            "https://example.\ntest",
        ] {
            assert_eq!(root(address).unwrap_err(), "invalid_address");
        }
    }

    #[test]
    fn separates_account_from_token_and_requires_a_verifiable_conversion() {
        let mut body = json!({"code":true,"data":{"object":"token_usage","total_granted":1000,
            "total_available":0,"unlimited_quota":false,"expires_at":-1,"user_quota":{"total_available":300}}});
        for status in [
            Value::Null,
            json!({"quota_display_type":"CNY","quota_per_unit":10}),
            json!({"quota_display_type":"USD","quota_per_unit":0}),
            json!({"quota_display_type":"CUSTOM","quota_per_unit":10,"display_in_currency":true}),
        ] {
            let snapshot = new_api(&status, &body).unwrap();
            assert_eq!(snapshot.unit, "credits");
            assert_eq!(snapshot.remaining, Some(0.));
            assert_eq!(snapshot.limit, Some(1000.));
            assert_eq!(snapshot.expires_at, None);
        }
        let usd = json!({"quota_display_type":"USD","quota_per_unit":100});
        assert_eq!(new_api(&usd, &body).unwrap().limit, Some(10.));
        body["data"]["total_available"] = Value::Null;
        assert_eq!(new_api(&usd, &body).unwrap_err(), "invalid_response");
        body["data"]["unlimited_quota"] = json!(true);
        let snapshot = new_api(&usd, &body).unwrap();
        assert_eq!(snapshot.account_remaining, Some(3.));
        assert!(snapshot.unlimited && snapshot.remaining.is_none() && snapshot.limit.is_none());
    }

    #[test]
    fn new_api_keeps_key_and_account_credits_separate_even_for_unlimited_keys() {
        let status = json!({"quota_display_type":"USD","quota_per_unit":500000});
        let mut body = json!({"code":true,"data":{"object":"token_usage","unlimited_quota":true,
            "total_used":0,"total_granted":2000,"total_available":1000,
            "user_quota":{"total_used":12345,"total_available":500000}}});
        let read = |body: &Value| json!(new_api(&status, body).unwrap());
        let result = read(&body);
        assert_eq!(result["usedCredits"], 0);
        assert_eq!(result["accountUsedCredits"], 12345);
        assert_eq!(result["accountRemaining"], 1.);
        assert_eq!(result["accountUsed"], 12345. / 500000.);
        assert!(result["remaining"].is_null());
        body["data"]["total_used"] = Value::Null;
        assert!(read(&body).get("usedCredits").is_none());
        body["data"]["unlimited_quota"] = json!(false);
        body["data"].as_object_mut().unwrap().remove("user_quota");
        assert_eq!(read(&body)["usedCredits"], 1000);
        assert!(read(&body).get("accountUsedCredits").is_none());
        for invalid in [
            json!(-1),
            json!(0.5),
            json!("10"),
            json!(9007199254740992_u64),
        ] {
            body["data"]["total_used"] = invalid;
            assert!(read(&body).get("usedCredits").is_none());
        }
    }

    #[test]
    fn billing_credits_require_an_explicit_unit_and_preserve_whole_points() {
        let sub = json!({"hard_limit_usd":100000000});
        for platform in ["one-api", "one-hub", "done-hub"] {
            let read = |status: Value, total: f64| {
                json!(one_api(
                    platform,
                    &status,
                    &sub,
                    &json!({"object":"list","total_usage":total})
                )
                .unwrap())
            };
            assert_eq!(
                read(json!({"display_in_currency":false}), 500.)["usedCredits"],
                5
            );
            assert_eq!(
                read(json!({"display_in_currency":false}), 0.)["usedCredits"],
                0
            );
            let usd = json!({"display_in_currency":true,"quota_per_unit":500000});
            assert_eq!(read(usd.clone(), 350.)["usedCredits"], 1750000);
            assert_eq!(read(usd.clone(), 0.0006)["usedCredits"], 3);
            assert!(read(usd, 0.0001).get("usedCredits").is_none());
            for unknown in [
                Value::Null,
                json!({"display_in_currency":true}),
                json!({"display_in_currency":true,"quota_per_unit":0}),
            ] {
                assert!(read(unknown, 500.).get("usedCredits").is_none());
            }
        }
    }

    #[test]
    fn one_api_distinguishes_unlimited_from_zero_and_malformed_usage() {
        let mut sub = json!({"hard_limit_usd":100000000,"access_until":0});
        let usage = json!({"object":"list","total_usage":500});
        let snapshot = one_api("one-api", &Value::Null, &sub, &usage).unwrap();
        assert!(snapshot.unlimited && snapshot.remaining.is_none() && snapshot.limit.is_none());
        sub["hard_limit_usd"] = json!(5);
        let snapshot = one_api(
            "one-api",
            &json!({"display_in_currency":false}),
            &sub,
            &usage,
        )
        .unwrap();
        assert_eq!(snapshot.remaining, Some(0.));
        assert_eq!(snapshot.unit, "credits");
        assert_eq!(
            one_api("one-api", &Value::Null, &sub, &json!({"object":"list"})).unwrap_err(),
            "invalid_response"
        );
    }

    // Verify the exact requests; usage logs must not be queried or imported.
    async fn mock(responses: Vec<(&'static str, u16, Value)>) -> Result<RelayQuota, &'static str> {
        mock_platform("auto", responses).await
    }

    async fn mock_platform(
        platform: &str,
        responses: Vec<(&'static str, u16, Value)>,
    ) -> Result<RelayQuota, &'static str> {
        mock_allowed(platform, responses, |_| true).await
    }

    async fn mock_allowed(
        platform: &str,
        responses: Vec<(&'static str, u16, Value)>,
        allowed: impl Fn(&str) -> bool,
    ) -> Result<RelayQuota, &'static str> {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let base = format!("http://{}/proxy/v1/", listener.local_addr().unwrap());
        let server = tokio::spawn(async move {
            for (path, status, body) in responses {
                let (socket, _) = listener.accept().await.unwrap();
                let mut socket = BufReader::new(socket);
                let mut request = String::new();
                while !request.ends_with("\r\n\r\n") {
                    assert!(socket.read_line(&mut request).await.unwrap() > 0);
                }
                assert!(request.starts_with(&format!("GET /proxy{path} HTTP/1.1\r\n")));
                assert_eq!(
                    request
                        .to_lowercase()
                        .contains("authorization: bearer sk-demo"),
                    !matches!(path, "/api/status" | "/api/v1/settings/public" | "/")
                );
                let body = body.to_string();
                let location = if status == 302 {
                    "Location: /unsafe\r\n"
                } else {
                    ""
                };
                let response = format!("HTTP/1.1 {status} Status\r\n{location}Content-Length: {}\r\nConnection: close\r\n\r\n{body}",body.len());
                socket.write_all(response.as_bytes()).await.unwrap();
            }
        });
        let result = query(&base, "sk-demo", platform, allowed).await;
        tokio::time::timeout(Duration::from_secs(2), server)
            .await
            .unwrap()
            .unwrap();
        result
    }

    #[tokio::test]
    async fn denied_platforms_do_not_connect_or_send_keys_after_detection() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let url = format!("http://{}", listener.local_addr().unwrap());
        for platform in [
            "auto", "new-api", "one-api", "one-hub", "done-hub", "sub2api", "litellm",
        ] {
            assert_eq!(
                query(&url, "sk-demo", platform, |_| false)
                    .await
                    .unwrap_err(),
                "relay_permission_denied"
            );
        }
        assert!(
            tokio::time::timeout(Duration::from_millis(30), listener.accept())
                .await
                .is_err()
        );
        for (host, id) in [
            ("https://openrouter.ai/api/v1", "openrouter"),
            ("https://ai-gateway.vercel.sh/v1", "vercel"),
        ] {
            for mode in ["auto", id] {
                assert_eq!(
                    query(host, "sk-demo", mode, |p| p != id).await.unwrap_err(),
                    "relay_permission_denied"
                );
            }
        }
        for responses in [
            vec![(
                "/api/status",
                200,
                json!({"success":true,"data":{"system_name":"New API"}}),
            )],
            vec![
                ("/api/status", 404, Value::Null),
                (
                    "/api/v1/settings/public",
                    200,
                    json!({"code":0,"data":{"purchase_subscription_enabled":true,"hide_ccs_import_button":true,"api_base_url":"ignored"}}),
                ),
            ],
            vec![
                ("/api/status", 404, Value::Null),
                ("/api/v1/settings/public", 404, Value::Null),
                ("/", 200, json!("LiteLLM: RUNNING")),
            ],
        ] {
            assert_eq!(
                mock_allowed("auto", responses, |p| p == "auto" || p == "one-api")
                    .await
                    .unwrap_err(),
                "relay_permission_denied"
            );
        }
        // Revoke after the first billing request and before the second.
        let checks = std::cell::Cell::new(0);
        let result = mock_allowed(
            "one-api",
            vec![
                (
                    "/api/status",
                    200,
                    json!({"success":true,"data":{"system_name":"One API"}}),
                ),
                (
                    "/v1/dashboard/billing/subscription",
                    200,
                    json!({"object":"billing_subscription"}),
                ),
            ],
            |_| {
                checks.set(checks.get() + 1);
                checks.get() <= 2
            },
        )
        .await;
        assert_eq!(result.unwrap_err(), "relay_permission_denied");
    }

    #[tokio::test]
    async fn recognizes_custom_named_new_api_and_converts_credits() {
        let result = mock(vec![
            ("/api/status",200,json!({"success":true,"data":{"system_name":"My server","quota_display_type":"CNY","usd_exchange_rate":7,"quota_per_unit":500000}})),
            ("/api/usage/token/",200,json!({"code":true,"data":{"object":"token_usage","name":"private","total_granted":1000000,"total_available":250000,"unlimited_quota":false,"expires_at":1900000000}})),
        ]).await.unwrap();
        assert_eq!(
            json!(result),
            json!({"platform":"new-api","scope":"key","unit":"CNY","remaining":3.5,"limit":14.0,"usedCredits":750000,"unlimited":false,"expiresAt":1900000000})
        );
    }

    #[tokio::test]
    async fn recognizes_custom_named_one_api_and_converts_usage() {
        let result = mock(vec![
            ("/api/status",200,json!({"success":true,"data":{"system_name":"My server","display_in_currency":true,"quota_per_unit":500000}})),
            ("/v1/dashboard/billing/subscription",200,json!({"object":"billing_subscription","hard_limit_usd":32,"access_until":0})),
            ("/v1/dashboard/billing/usage",200,json!({"object":"list","total_usage":350})),
        ]).await.unwrap();
        assert_eq!(
            json!(result),
            json!({"platform":"one-api","scope":"billing","unit":"USD","remaining":28.5,"limit":32.0,"usedCredits":1750000,"unlimited":false,"expiresAt":null})
        );
    }

    #[tokio::test]
    async fn unknown_identity_and_http_errors_never_return_server_details() {
        let unknown = mock(vec![(
            "/api/status",
            200,
            json!({"success":true,"data":{"system_name":"Unknown"}}),
        )])
        .await
        .unwrap_err();
        assert_eq!(unknown, "unsupported");
        for (code, expected) in [
            (302, "unavailable"),
            (401, "unauthorized"),
            (403, "unauthorized"),
            (404, "unsupported"),
            (500, "unavailable"),
        ] {
            let result = mock(vec![
                (
                    "/api/status",
                    200,
                    json!({"success":true,"data":{"system_name":"New API"}}),
                ),
                ("/api/usage/token/", code, json!({"error":"private"})),
            ])
            .await
            .unwrap_err();
            assert_eq!(result, expected);
        }
    }

    #[tokio::test]
    async fn hosted_gateways_bind_the_key_to_the_correct_origin() {
        for (url, platform) in [
            ("https://openrouter.ai/api/v1/", "openrouter"),
            ("https://openrouter.ai", "openrouter"),
            ("https://ai-gateway.vercel.sh/v1", "vercel"),
        ] {
            assert_eq!(hosted::platform(&root(url).unwrap()), Some(platform));
        }
        for (url, platform) in [
            ("https://openrouter.ai.example.org/api/v1", "openrouter"),
            ("https://ai-gateway.vercel.sh/other", "vercel"),
            ("https://ai-gateway.vercel.sh", "openrouter"),
            ("https://openrouter.ai/api/v1", "litellm"),
        ] {
            assert_eq!(
                query(url, "sk-demo", platform, |_| true).await.unwrap_err(),
                "invalid_address"
            );
        }
    }

    #[tokio::test]
    async fn hub_forks_share_billing_math_but_keep_their_identities() {
        for (platform, status) in [
            (
                "one-hub",
                json!({"system_name":"My Hub","PaymentUSDRate":7,"UptimeEnabled":false,"quota_per_unit":500000,"display_in_currency":true}),
            ),
            (
                "done-hub",
                json!({"system_name":"Done Hub","display_in_currency":true}),
            ),
        ] {
            let q = mock(vec![
                ("/api/status", 200, json!({"success":true,"data":status})),
                (
                    "/v1/dashboard/billing/subscription",
                    200,
                    json!({"object":"billing_subscription","hard_limit_usd":100000000}),
                ),
                (
                    "/v1/dashboard/billing/usage",
                    200,
                    json!({"object":"list","total_usage":350}),
                ),
            ])
            .await
            .unwrap();
            assert_eq!(
                (q.platform, q.remaining, q.scope),
                (platform, Some(99999996.5), "billing")
            );
            assert!(!q.unlimited);
        }
    }

    #[tokio::test]
    async fn only_identified_gateways_receive_the_key_and_manual_selection_skips_detection() {
        let settings = json!({"code":0,"data":{"purchase_subscription_enabled":true,"hide_ccs_import_button":true,"api_base_url":"https://untrusted.example"}});
        let q = mock(vec![
            ("/api/status", 404, Value::Null),
            ("/api/v1/settings/public", 200, settings),
            (
                "/v1/usage",
                200,
                json!({"mode":"unrestricted","isValid":true,"unit":"USD","balance":12}),
            ),
        ])
        .await
        .unwrap();
        assert_eq!(
            (q.platform, q.scope, q.remaining),
            ("sub2api", "account", Some(12.))
        );
        let q = mock(vec![
            ("/api/status", 404, Value::Null),
            ("/api/v1/settings/public", 404, Value::Null),
            ("/", 200, json!("LiteLLM: RUNNING")),
            (
                "/key/info",
                200,
                json!({"info":{"max_budget":10,"spend":3}}),
            ),
        ])
        .await
        .unwrap();
        assert_eq!(
            (q.platform, q.scope, q.remaining),
            ("litellm", "key", Some(7.))
        );
        for (platform, path) in [("litellm", "/key/info"), ("sub2api", "/v1/usage")] {
            let err = mock_platform(platform, vec![(path, 401, json!({"message":"private"}))])
                .await
                .unwrap_err();
            assert_eq!(err, "unauthorized");
        }
        assert_eq!(
            mock(vec![
                ("/api/status", 404, Value::Null),
                ("/api/v1/settings/public", 404, Value::Null),
                ("/", 200, json!("Some other gateway")),
            ])
            .await
            .unwrap_err(),
            "unsupported"
        );
    }
}
