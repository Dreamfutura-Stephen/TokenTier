//! MiniMax Code and mmx can use different accounts. Keep their limits separate.
use super::Window;
use serde_json::Value;
use std::{path::Path, process::Stdio};
use tokio::process::Command;

#[derive(Clone, serde::Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(super) enum Issue {
    Client,
    Login,
    #[serde(rename = "login")]
    LeaseUnavailable,
    Incompatible,
    NoLimit,
    Network,
    Failed,
}

pub(super) struct Reading {
    pub identity: Option<super::accounts::Identity>,
    pub plan: Option<String>,
    pub expires_at: Option<u64>,
    pub region: Option<&'static str>,
    pub windows: Vec<Window>,
    pub credit_usage: Option<super::CreditUsage>,
    pub issue: Option<Issue>,
}

pub(super) async fn read(entry: &Path) -> Result<Reading, Issue> {
    let Some(node) = super::local::command_paths()
        .into_iter()
        .map(|dir| dir.join(format!("node{}", std::env::consts::EXE_SUFFIX)))
        .find(|bin| bin.is_file())
    else {
        return Err(Issue::Client);
    };
    let result = Command::new(node)
        .args(["--input-type=module", "--eval", include_str!("mcode.mjs")])
        .arg(entry)
        .current_dir(std::env::temp_dir())
        .env_remove("NODE_OPTIONS")
        .env_remove("NODE_PATH")
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .output()
        .await;
    let output = result.map_err(|_| Issue::Client)?;
    match output.status.code() {
        Some(0) if output.stdout.len() <= 1024 => {}
        Some(2) => return Err(Issue::Login),
        Some(3) => return Err(Issue::Incompatible),
        Some(4) => return Err(Issue::NoLimit),
        Some(5) => return Err(Issue::Network),
        Some(6) => return Err(Issue::LeaseUnavailable),
        _ => return Err(Issue::Failed),
    }
    let data = serde_json::from_slice(&output.stdout).map_err(|_| Issue::Failed)?;
    reading(&data, super::now())
}

fn reading(data: &Value, now: u64) -> Result<Reading, Issue> {
    // New and legacy plans share the client's token_plan_tier field.
    let plan = match data["tier"].as_str() {
        Some(tier @ ("Go" | "Explore" | "Build" | "Scale")) => Some(format!("M Plan · {tier}")),
        Some(tier @ ("Starter" | "Plus" | "Max" | "Ultra")) => Some(format!("Token Plan · {tier}")),
        _ => None,
    };
    let windows = parse(data, now);
    let credit_usage = super::CreditUsage::minimax(data, now);
    let issue = windows.is_empty().then_some(if data["network"] == true {
        Issue::Network
    } else {
        Issue::NoLimit
    });
    if plan.is_none() && credit_usage.is_none() {
        if let Some(reason) = issue {
            return Err(reason);
        }
    }
    Ok(Reading {
        identity: data["profile"]
            .as_str()
            .filter(|s| s.len() == 16)
            .and_then(|s| u64::from_str_radix(s, 16).ok())
            .map(|fingerprint| super::accounts::Identity {
                fingerprint,
                masked_name: data["maskedName"]
                    .as_str()
                    .filter(|s| super::accounts::safe_mask(s))
                    .map(str::to_owned),
            }),
        plan,
        expires_at: data["expiresAt"]
            .as_u64()
            .filter(|&end| end > now && end <= 253_402_300_799),
        region: match data["region"].as_str() {
            Some("cn") => Some("cn"),
            Some("en") => Some("en"),
            _ => None,
        },
        windows,
        credit_usage,
        issue,
    })
}

fn parse(plan: &Value, now: u64) -> Vec<Window> {
    [("fiveHour", 300u64), ("weekly", 10080)]
        .into_iter()
        .filter_map(|(key, minutes)| {
            let limit = &plan[key];
            if limit["unlimited"] != false {
                return None;
            }
            let remaining = limit["remainingPercent"].as_u64()?;
            let reset = limit["resetAtMs"].as_u64()? / 1000;
            if remaining > 100 || reset <= now || reset - now > minutes * 60 + 60 {
                return None;
            }
            Some(Window {
                minutes,
                remaining,
                reset: Some(reset),
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn plan_expiration_is_independent_of_limits() {
        let now = 1700002000;
        for invalid in [
            json!(null),
            json!(-1),
            json!(now),
            json!("private"),
            json!(1700003000000_u64),
        ] {
            assert!(reading(&json!({"tier":"Build", "expiresAt":invalid}), now)
                .unwrap()
                .expires_at
                .is_none());
        }
        assert_eq!(
            reading(&json!({"tier":"Build", "expiresAt": now + 600}), now)
                .unwrap()
                .expires_at,
            Some(now + 600)
        );
    }

    #[test]
    fn tier_is_independent_of_windows_and_cannot_expose_unknown_values() {
        let mut data = json!({"tier":"Build","region":"en"});
        let result = reading(&data, 1700002000).unwrap();
        assert_eq!(result.plan.as_deref(), Some("M Plan · Build"));
        assert_eq!(result.region, Some("en"));
        assert!(result.windows.is_empty());
        assert_eq!(result.issue, Some(Issue::NoLimit));
        data["network"] = json!(true);
        data["region"] = json!("cn");
        let partial = reading(&data, 1700002000).unwrap();
        assert_eq!(partial.region, Some("cn"));
        assert_eq!(partial.issue, Some(Issue::Network));
        assert_eq!(partial.plan, result.plan);
        data["network"] = json!(false);
        data["tier"] = json!("Plus");
        assert_eq!(
            reading(&data, 1700002000).unwrap().plan.as_deref(),
            Some("Token Plan · Plus")
        );
        data["tier"] = json!("private");
        data["region"] = json!("private");
        assert!(matches!(reading(&data, 1700002000), Err(Issue::NoLimit)));
        data["weekly"] =
            json!({"remainingPercent":0,"resetAtMs":1700604800456_u64,"unlimited":false});
        let result = reading(&data, 1700002000).unwrap();
        assert_eq!(result.region, None);
        assert_eq!(result.plan, None);
        assert_eq!(result.issue, None);
        assert_eq!(result.windows[0].remaining, 0);
    }

    #[test]
    fn independent_windows_and_resets() {
        let plan = json!({
            "fiveHour": {"remainingPercent":0, "resetAtMs":1700018000123_u64,"unlimited":false},
            "weekly": {"remainingPercent":98, "resetAtMs":1700604800456_u64,"unlimited":false},
            "video": {"remainingCount":3}
        });
        let windows = parse(&plan, 1700002000);
        assert_eq!(
            json!(windows),
            json!([
                {"minutes":300, "remaining":0,"reset":1700018000},
                {"minutes":10080, "remaining":98,"reset":1700604800}
            ])
        );
        assert_eq!(parse(&plan, 1700018000).len(), 1);
        assert!(parse(&plan, 1700604800).is_empty());
    }

    #[test]
    fn no_guesses_for_unlimited_missing_or_invalid_values() {
        let mut plan = json!({
            "fiveHour":{"unlimited":true,"remainingPercent":100,"resetAtMs":1700018000123_u64},
            "weekly":{"unlimited":false,"remainingCount":3,"resetAtMs":1700604800456_u64}
        });
        for invalid in [json!(-1), json!(101), json!(null), json!("80"), json!(80.5)] {
            plan["weekly"]["remainingPercent"] = invalid;
            assert!(parse(&plan, 1700002000).is_empty());
        }
        plan["weekly"]["remainingPercent"] = json!(97);
        for invalid in [json!(null), json!(1700604800), json!(1700604800456000_u64)] {
            plan["weekly"]["resetAtMs"] = invalid;
            assert!(parse(&plan, 1700002000).is_empty());
        }
        assert!(parse(&json!({"model_remains":[]}), 1700002000).is_empty());
    }

    #[tokio::test]
    #[ignore = "requires a signed-in local MiniMax Code CLI and an active limited plan"]
    async fn live_mcode() {
        let snapshot = json!(super::super::refresh(None).await);
        let tool = snapshot["installed"]
            .as_array()
            .unwrap()
            .iter()
            .find(|tool| tool["id"] == "minimax")
            .unwrap();
        assert!(tool["issue"].is_null(), "{}", tool["issue"]);
        assert!(tool["windows"].as_array().is_some_and(|v| !v.is_empty()));
        println!("MiniMax {} {}", tool["plan"], tool["windows"]);
    }

    #[test]
    fn grant_total_is_live_only_and_not_a_weekly_counter() {
        for used in [0.0, 2.75] {
            let data = json!({"balance":800,"activeGrantUsed":used,"grantExpiresAt":1000});
            let credits = reading(&data, 900).unwrap().credit_usage.unwrap();
            assert_eq!(
                json!(credits),
                json!({"balance":800.0,"activeGrantUsed":used,"grantExpiresAt":1000})
            );
            assert!(credits.historical().is_none());
            assert_eq!(
                json!(reading(&data, 1000).unwrap().credit_usage),
                json!({"balance":800.0})
            );
        }
    }

    #[tokio::test]
    #[ignore = "requires signed-in MiniMax Code and active credit grants"]
    async fn live_minimax_grants() {
        let cli = std::env::var_os("TOKENTIER_TEST_MCODE").unwrap();
        let result = super::read(std::path::Path::new(&cli)).await.unwrap();
        let credits = json!(result.credit_usage);
        assert!(credits["activeGrantUsed"].is_number());
        assert!(credits["balance"].is_number());
        assert!(credits.get("week").is_none());
        println!("MiniMax credits {credits}");
    }

    #[test]
    fn wallet_amount_is_independent_of_token_plan_windows() {
        for amount in [0.0, 800.0, 0.125] {
            let data = reading(&json!({"tier":"Build","balance":amount}), 10).unwrap();
            assert_eq!(json!(data.credit_usage), json!({"balance":amount}));
            assert!(data.windows.is_empty());
        }
        for amount in [json!(-1), json!("private"), json!(true)] {
            let data = reading(&json!({"tier":"Build","balance":amount}), 10).unwrap();
            assert!(data.credit_usage.is_none());
        }
    }
}
