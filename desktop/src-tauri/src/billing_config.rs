//! Local billing preferences are independent of gateway credentials and transcript caches.
use crate::{atomic_write_with_rollback, Agent, Channel};
use serde_json::{json, Value};
use std::path::{Path, PathBuf};

fn path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path_resolver()
        .app_data_dir()
        .map(|dir| dir.join("billing-v1.json"))
        .ok_or_else(|| "Missing application data directory".into())
}

pub(crate) fn validate(config: &Value) -> Result<(), String> {
    for key in ["accounts", "assignments"] {
        let rows = config[key]
            .as_array()
            .ok_or("Invalid billing configuration")?;
        let mut ids = std::collections::HashSet::new();
        for row in rows {
            let Some(id) = row["id"].as_str().filter(|id| !id.trim().is_empty()) else {
                return Err("Missing billing record ID".into());
            };
            if key == "accounts"
                && CREDIT_FIELDS
                    .iter()
                    .any(|key| !valid_counter(&row["relay"], key))
            {
                return Err("Invalid relay credit counter".into());
            }
            if !ids.insert(id) {
                return Err("Duplicate billing record ID".into());
            }
        }
    }
    Ok(())
}

const CREDIT_FIELDS: [&str; 2] = ["usedCredits", "accountUsedCredits"];

fn valid_counter(relay: &Value, key: &str) -> bool {
    let Some(value) = relay.get(key) else {
        return true;
    };
    let allowed = match relay["platform"].as_str() {
        Some("new-api") => true,
        Some("one-api" | "one-hub" | "done-hub") => key == "usedCredits",
        _ => false,
    };
    allowed
        && value
            .as_u64()
            .is_some_and(|n| n <= crate::relay_quota::MAX_CREDITS)
}

fn load(path: &Path) -> Result<Value, String> {
    let bytes = match std::fs::read(path) {
        Ok(bytes) => bytes,
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
            return Ok(json!({"accounts":[], "assignments":[]}));
        }
        Err(_) => return Err("Cannot read billing configuration".into()),
    };
    let mut config: Value =
        serde_json::from_slice(&bytes).map_err(|_| "Invalid billing configuration")?;
    // A corrupt optional reading must not block access to the user's ledger.
    if let Some(accounts) = config.get_mut("accounts").and_then(Value::as_array_mut) {
        for relay in accounts.iter_mut().filter_map(|a| a.get_mut("relay")) {
            for key in CREDIT_FIELDS {
                if !valid_counter(relay, key) {
                    if let Some(fields) = relay.as_object_mut() {
                        fields.remove(key);
                    }
                }
            }
        }
    }
    validate(&config)?;
    Ok(config)
}

fn save(path: &Path, config: &Value) -> Result<(), String> {
    validate(config)?;
    let data = serde_json::to_vec(config).map_err(|_| "Cannot encode billing configuration")?;
    atomic_write_with_rollback(path, &data, None)
}

#[tauri::command]
pub fn load_billing_config(app: tauri::AppHandle) -> Result<Value, String> {
    load(&path(&app)?)
}

#[tauri::command]
pub fn save_billing_config(app: tauri::AppHandle, config: Value) -> Result<(), String> {
    use tauri::Manager;
    let _guard = crate::storage::LOCK.lock().map_err(|_| "storage")?;
    save(&path(&app)?, &config)?;
    app.state::<crate::island_plans::ApiQuotas>()
        .update_relays(&config);
    Ok(())
}

// Resolve against the exact configuration in use when dispatching. Refuse ambiguous matches.
#[derive(Clone, Default)]
pub struct RouteBilling {
    pub channel_id: Option<usize>,
    pub billing_account_id: Option<String>,
    pub plan_type: Option<String>,
}

pub fn for_agent(agent: &Agent, channels: &[Channel]) -> RouteBilling {
    let mut matches = channels.iter().filter(|ch| {
        ch.status == "ACTIVE"
            && ch.name == agent.provider
            && !ch.base_url.is_empty()
            && ch.base_url == agent.base_url
            && ch.api_key == agent.api_key
            && (ch.uses_legacy_agents() || ch.agent_types.contains(&agent.agent_type))
    });
    match (matches.next(), matches.next()) {
        (Some(ch), None) => RouteBilling {
            channel_id: Some(ch.id),
            billing_account_id: ch.billing_account_id.clone(),
            plan_type: ch.plan_type.clone(),
        },
        _ => RouteBilling::default(),
    }
}

#[derive(Default)]
pub struct Usage {
    pub input: u64,
    pub output: u64,
    pub output_only: bool,
    pub read: Option<u64>,
    pub write: Option<u64>,
    pub write_long: Option<u64>,
    pub total: u64,
    pub available: bool,
}

pub fn usage(value: Option<&Value>) -> Usage {
    usage_for_model(
        value.and_then(|v| v["model"].as_str()).unwrap_or_default(),
        value,
    )
}

pub fn usage_for_model(model: &str, value: Option<&Value>) -> Usage {
    let Some(data) = value.and_then(|response| response.get("usage")) else {
        return Usage::default();
    };
    let input = data["prompt_tokens"]
        .as_u64()
        .or_else(|| data["input_tokens"].as_u64());
    let output = data["completion_tokens"]
        .as_u64()
        .or_else(|| data["output_tokens"].as_u64());
    // OpenAI and DeepSeek include cache reads in input. Anthropic reports them separately.
    let included = data["prompt_tokens_details"]["cached_tokens"]
        .as_u64()
        .or_else(|| data["input_tokens_details"]["cached_tokens"].as_u64())
        .or_else(|| data["prompt_cache_hit_tokens"].as_u64())
        .or_else(|| data["cached_tokens"].as_u64());
    let read = data["cache_read_input_tokens"].as_u64().or(included);
    // Kimi and Qwen return cache writes inside total input in the details object.
    // Messages API cache_creation_input_tokens remains a separate counter.
    let included_write = data["prompt_tokens_details"]["cache_write_tokens"]
        .as_u64()
        .or_else(|| data["input_tokens_details"]["cache_write_tokens"].as_u64())
        .or_else(|| data["prompt_tokens_details"]["cache_creation_input_tokens"].as_u64());
    let write = data["cache_creation_input_tokens"]
        .as_u64()
        .or(included_write);
    let uncached = input
        .and_then(|n| n.checked_sub(included.unwrap_or(0)))
        .and_then(|n| n.checked_sub(included_write.unwrap_or(0)));
    let calculated = [uncached, output, read, write]
        .into_iter()
        .flatten()
        .fold(0, u64::saturating_add);
    let total = data["total_tokens"].as_u64().unwrap_or(calculated);
    // Seedance reports only the generated video tokens. Keep the missing prompt
    // counter absent, and retain the normal completeness checks for text models.
    let output_only = input.is_none()
        && data.get("prompt_tokens").is_none()
        && data.get("input_tokens").is_none()
        && read.is_none()
        && write.is_none()
        && output == Some(total)
        && crate::media_usage::is_seedance(model);
    Usage {
        input: uncached.unwrap_or(0),
        output: output.unwrap_or(0),
        output_only,
        read,
        write,
        write_long: crate::usage_parser::long_cache_write(data),
        total,
        available: output_only || (uncached.is_some() && output.is_some() && total == calculated),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_seedance_can_omit_the_prompt_counter() {
        let mut response = json!({"usage":{"completion_tokens":108000}});
        assert!(!usage(Some(&response)).available);
        let model = "doubao-seedance-2-0-260128";
        let video = usage_for_model(model, Some(&response));
        assert!(video.available && video.output_only);
        assert_eq!((video.output, video.total), (108000, 108000));
        response["usage"]["total_tokens"] = json!(99999);
        assert!(!usage_for_model(model, Some(&response)).available);
        response["usage"]["total_tokens"] = json!(108000);
        response["usage"]["input_tokens"] = json!(-10);
        assert!(!usage_for_model(model, Some(&response)).available);
    }

    #[test]
    fn roundtrip_migrates_legacy_and_snapshots_unique_routes() {
        let mut legacy = serde_json::to_value(&crate::default_config().channels[0]).unwrap();
        legacy
            .as_object_mut()
            .unwrap()
            .remove("explicitAgentSelection");
        assert!(legacy.get("planType").is_none());
        let mut channel = serde_json::from_value::<Channel>(legacy).unwrap();
        assert!(channel.plan_type.is_none());
        channel.base_url = "https://example.invalid".into();
        let agent = Agent {
            provider: channel.name.clone(),
            base_url: channel.base_url.clone(),
            ..Default::default()
        };
        for mode in ["api", "codingplan", "trial"] {
            channel.plan_type = Some(mode.into());
            channel.billing_account_id = Some("account".into());
            let saved: Channel =
                serde_json::from_value(serde_json::to_value(&channel).unwrap()).unwrap();
            let snapshot = for_agent(&agent, std::slice::from_ref(&saved));
            assert_eq!(snapshot.plan_type.as_deref(), Some(mode));
            assert_eq!(snapshot.billing_account_id.as_deref(), Some("account"));
            assert_eq!(snapshot.channel_id, Some(channel.id));
            assert!(for_agent(&agent, &[saved, channel.clone()])
                .channel_id
                .is_none());
        }
    }

    #[test]
    fn explicit_selection_bills_only_a_linked_agent() {
        let mut channel = crate::default_config().channels.remove(0);
        channel.base_url = "https://example.invalid".into();
        let agent = Agent {
            provider: channel.name.clone(),
            base_url: channel.base_url.clone(),
            agent_type: "codex".into(),
            ..Default::default()
        };
        assert!(for_agent(&agent, std::slice::from_ref(&channel))
            .channel_id
            .is_none());
        channel.agent_types.push("codex".into());
        assert_eq!(
            for_agent(&agent, std::slice::from_ref(&channel)).channel_id,
            Some(channel.id)
        );
    }

    #[test]
    fn config_survives_restart_and_invalid_write() {
        let path = std::env::temp_dir().join(format!("tt-billing-{}.json", std::process::id()));
        assert_eq!(
            load(&path).unwrap(),
            json!({"accounts":[],"assignments":[]})
        );
        let config = json!({"accounts":[{"id":"one","mode":"api","rules":[]}],"assignments":[]});
        save(&path, &config).unwrap();
        assert!(save(&path, &json!({"accounts":[{}],"assignments":[]})).is_err());
        assert_eq!(load(&path).unwrap(), config);
        std::fs::remove_file(&path).unwrap();
    }

    #[test]
    fn relay_credit_counts_survive_restart_without_accepting_invalid_snapshots() {
        let path =
            std::env::temp_dir().join(format!("tt-relay-credits-{}.json", std::process::id()));
        let config = json!({"accounts":[{"id":"one","mode":"api","relay":{
            "platform":"new-api","scope":"key","usedCredits":0,"accountUsedCredits":1200
        }}],"assignments":[]});
        save(&path, &config).unwrap();
        assert_eq!(load(&path).unwrap(), config);
        let mut broken = config.clone();
        broken["accounts"][0]["relay"]["usedCredits"] = json!(-4);
        assert!(save(&path, &broken).is_err());
        assert_eq!(load(&path).unwrap(), config);
        std::fs::write(&path, broken.to_string()).unwrap();
        let recovered = load(&path).unwrap();
        let relay = &recovered["accounts"][0]["relay"];
        assert!(relay.get("usedCredits").is_none());
        assert_eq!(relay["accountUsedCredits"], 1200);
        let mut unsupported = config;
        unsupported["accounts"][0]["relay"]["platform"] = json!("one-api");
        assert!(save(&path, &unsupported).is_err());
        unsupported["accounts"][0]["relay"]
            .as_object_mut()
            .unwrap()
            .remove("accountUsedCredits");
        save(&path, &unsupported).unwrap();
        unsupported["accounts"][0]["relay"]["platform"] = json!("openrouter");
        assert!(save(&path, &unsupported).is_err());
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn deepseek_prompt_includes_cache_hits_once() {
        let mut response = json!({"usage":{
            "prompt_tokens": 90, "completion_tokens": 10, "total_tokens": 100,
            "prompt_cache_hit_tokens": 40, "prompt_cache_miss_tokens": 50
        }});
        for details in [Value::Null, json!({"cached_tokens":40})] {
            response["usage"]["prompt_tokens_details"] = details;
            let result = usage(Some(&response));
            assert!(result.available);
            assert_eq!(
                (result.input, result.read, result.total),
                (50, Some(40), 100)
            );
        }
        response["usage"]["prompt_tokens_details"] = Value::Null;
        response["usage"]["prompt_cache_hit_tokens"] = json!(91);
        assert!(!usage(Some(&response)).available);
    }

    #[test]
    fn qwen_explicit_and_implicit_cache_use_disjoint_counters() {
        let explicit = usage(Some(&json!({"usage": {
            "prompt_tokens": 1507, "completion_tokens": 20, "total_tokens": 1527,
            "prompt_tokens_details": {"cached_tokens": 1200, "cache_creation_input_tokens": 300}
        }})));
        assert!(explicit.available);
        assert_eq!(
            (explicit.input, explicit.read, explicit.write),
            (7, Some(1200), Some(300))
        );
        let implicit = usage(Some(&json!({"usage": {
            "input_tokens": 1207, "output_tokens": 20, "total_tokens": 1227, "cached_tokens": 1200
        }})));
        assert!(implicit.available);
        assert_eq!(
            (implicit.input, implicit.read, implicit.write),
            (7, Some(1200), None)
        );
    }

    #[test]
    fn kimi_cache_reads_and_writes_are_both_part_of_input() {
        let details = json!({"cached_tokens":40, "cache_write_tokens":25});
        for data in [
            json!({"prompt_tokens":90, "completion_tokens":10, "prompt_tokens_details":details}),
            json!({"input_tokens":90, "output_tokens":10, "input_tokens_details":details, "total_tokens":100}),
        ] {
            let result = usage(Some(&json!({"usage":data})));
            assert!(result.available);
            assert_eq!(
                (result.input, result.read, result.write, result.total),
                (25, Some(40), Some(25), 100)
            );
        }
        let invalid = json!({"usage":{"prompt_tokens":64, "completion_tokens":1, "prompt_tokens_details":details}});
        assert!(!usage(Some(&invalid)).available);
    }

    #[test]
    fn one_hour_cache_writes_are_already_in_gateway_write_totals() {
        for (long, expected) in [(0, None), (4, Some(4))] {
            let result = usage(Some(&json!({"usage": {
                "input_tokens": 50, "output_tokens": 10, "cache_read_input_tokens": 30,
                "cache_creation_input_tokens": 10, "cache_creation": {
                    "ephemeral_1h_input_tokens": long, "ephemeral_5m_input_tokens": 10 - long
                }
            }})));
            assert!(result.available);
            assert_eq!(result.write, Some(10));
            assert_eq!(result.write_long, expected);
            assert_eq!(result.total, 100);
        }
    }

    #[test]
    fn missing_gateway_usage_is_not_free_and_cache_is_counted_once() {
        assert!(!usage(None).available);
        assert!(!usage(Some(&json!({"usage":{"total_tokens":10}}))).available);
        let openai = usage(Some(
            &json!({"usage":{"prompt_tokens":90,"completion_tokens":10,"prompt_tokens_details":{"cached_tokens":40}}}),
        ));
        assert!(openai.available);
        assert_eq!(
            (openai.input, openai.read, openai.total),
            (50, Some(40), 100)
        );
        let claude = usage(Some(
            &json!({"usage":{"input_tokens":50,"output_tokens":10,"cache_read_input_tokens":30,"cache_creation_input_tokens":10}}),
        ));
        assert!(claude.available);
        assert_eq!(
            (claude.input, claude.read, claude.write, claude.total),
            (50, Some(30), Some(10), 100)
        );
    }
}
