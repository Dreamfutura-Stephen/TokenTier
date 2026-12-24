//! Public plan metadata only. A hand-entered balance is a local note, never a
//! change to credentials, routing, the provider reading or the billing ledger.
use crate::{
    billing_config,
    channel_balance::{island_balance, IslandBalance},
    island_agent_id,
    island_quota::Quota,
    Agent, AppState, Channel,
};
use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, path::PathBuf, sync::Mutex};
use tokio::sync::{watch, Notify};

#[derive(Clone, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct ManualQuota {
    unit: String,
    remaining: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    limit: Option<f64>,
}

// A remaining/limit pair is only valid in one unit. Unlimited keys can still
// show account usage when remaining and used were converted the same way.
fn relay_limit(relay: &serde_json::Value, remaining: Option<f64>, unit: &str) -> Option<f64> {
    if let Some(limit) = relay["limit"].as_f64().filter(|n| *n > 0. && n.is_finite()) {
        return Some(limit);
    }
    if relay["unlimited"] != true {
        return None;
    }
    let remaining = remaining.filter(|n| n.is_finite() && *n >= 0.)?;
    let used = relay["accountUsed"]
        .as_f64()
        .or_else(|| {
            (unit == "credits")
                .then(|| relay["accountUsedCredits"].as_f64())
                .flatten()
        })
        .filter(|n| n.is_finite() && *n >= 0.)?;
    let total = remaining + used;
    (total > 0. && total.is_finite()).then_some(total)
}

impl ManualQuota {
    fn valid(&self) -> bool {
        let precision = match self.unit.as_str() {
            "CNY" | "USD" => 6,
            "tokens" | "requests" | "credits" => 0,
            _ => return false,
        };
        let valid = |n: f64| {
            (0.0..=1e12).contains(&n)
                && n.to_string()
                    .split_once('.')
                    .is_none_or(|(_, frac)| frac.len() <= precision)
        };
        valid(self.remaining)
            && self
                .limit
                .is_none_or(|v| valid(v) && v > 0. && v >= self.remaining)
    }
}

#[derive(Clone, Serialize)]
pub struct Plan {
    id: String,
    name: String,
    mode: &'static str,
    provider: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    plan: Option<String>,
    #[serde(rename = "channelId", skip_serializing_if = "Option::is_none")]
    channel_id: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    target: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    balance: Option<IslandBalance>,
    manual: bool,
    shared: bool,
    #[serde(skip)]
    key: String,
}

type Records = BTreeMap<String, ManualQuota>;
struct RelayReading {
    balance: IslandBalance,
    expires: Option<u64>,
    platform: String,
}

pub struct ApiQuotas {
    path: PathBuf,
    records: Mutex<Option<Records>>,
    relays: Mutex<Vec<RelayReading>>,
    pub changed: Notify,
}

impl ApiQuotas {
    pub fn load(path: PathBuf) -> Self {
        // Don't overwrite a damaged or unreadable file with a fresh map.
        let records = match std::fs::read(&path) {
            Ok(data) => serde_json::from_slice::<Records>(&data)
                .ok()
                .filter(|m| m.values().all(ManualQuota::valid)),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Some(Records::new()),
            Err(_) => None,
        };
        Self {
            path,
            records: Mutex::new(records),
            relays: Mutex::default(),
            changed: Notify::new(),
        }
    }

    pub(crate) fn validate_records(bytes: &[u8]) -> Result<(), String> {
        serde_json::from_slice::<Records>(bytes).ok().filter(|m| m.values().all(ManualQuota::valid))
            .map(|_| ()).ok_or_else(|| "invalid".into())
    }

    pub(crate) fn reload(&self) {
        if let Ok(mut records) = self.records.lock() {
            *records = Self::load(self.path.clone()).records.into_inner().unwrap_or_default();
            self.changed.notify_one();
        }
    }

    // Keep only display fields in the island. Never send the billing configuration
    // (which includes account associations and endpoint URLs) to the tray.
    pub fn update_relays(&self, config: &serde_json::Value) {
        let readings = config["accounts"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|account| {
                let relay = &account["relay"];
                let unit = relay["unit"].as_str()?;
                if account["mode"] != "api" || !matches!(unit, "USD" | "CNY" | "credits") {
                    return None;
                }
                let remaining = if relay["unlimited"] == true {
                    relay["accountRemaining"].as_f64()
                } else {
                    relay["remaining"].as_f64()
                };
                // Old snapshots may use "credits" for unknown units. Only
                // forward measured API key credits, never account totals.
                let used_credits = relay["usedCredits"]
                    .as_f64()
                    .filter(|n| n.is_finite() && *n >= 0.);
                if remaining.is_none() && used_credits.is_none() {
                    return None;
                }
                Some(RelayReading {
                    balance: IslandBalance {
                        name: account["name"].as_str()?.to_owned(),
                        checked: Some(relay["checked"].as_u64()?),
                        remaining,
                        used_credits,
                        limit: relay_limit(relay, remaining, unit),
                        unit: unit.to_owned(),
                    },
                    expires: relay["expiresAt"].as_u64(),
                    platform: relay["platform"].as_str().unwrap_or_default().to_owned(),
                })
            })
            .collect();
        if let Ok(mut relays) = self.relays.lock() {
            *relays = readings;
            self.changed.notify_one();
        }
    }

    fn save(&self, key: String, value: Option<ManualQuota>) -> Result<(), &'static str> {
        let _storage = crate::storage::LOCK.lock().map_err(|_| "storage")?;
        let mut guard = self.records.lock().map_err(|_| "locked")?;
        let mut next = guard.as_ref().ok_or("unreadable")?.clone();
        if let Some(v) = value {
            if !v.valid() {
                return Err("invalid quota");
            }
            next.insert(key, v);
        } else {
            next.remove(&key);
        }
        let data = serde_json::to_vec(&next).map_err(|_| "invalid quota")?;
        crate::atomic_write_with_rollback(&self.path, &data, None).map_err(|_| "write failed")?;
        *guard = Some(next);
        self.changed.notify_one();
        Ok(())
    }

    pub fn rows(
        &self,
        channels: &[Channel],
        agents: &[Agent],
        quota: &Quota,
        now: u64,
    ) -> (Vec<Plan>, Vec<IslandBalance>) {
        let mut plans = vec![];
        let mut balances = vec![];
        for (id, name, fallback) in [
            ("codex", "Codex CLI", "openai"),
            ("claude", "Claude Code", "anthropic"),
        ] {
            let route = quota.routes.iter().find(|r| r.agent_type == id);
            let provider = route.map_or(fallback, |r| r.provider.as_str());
            let local_mode = route.and_then(|r| r.plan_type);
            let codex_login = id == "codex" && provider == "openai";
            let mode = local_mode.or(if codex_login { quota.mode } else { None });
            let Some(mode @ ("api" | "subscription")) = mode else {
                continue;
            };
            let target = (mode == "api").then(|| format!("local/{id}/{provider}"));
            let label = match provider {
                "openai" => "OpenAI",
                "anthropic" => "Anthropic",
                "bedrock" => "Amazon Bedrock",
                "vertex" => "Vertex AI",
                "foundry" => "Microsoft Foundry",
                other => other,
            };
            plans.push(Plan {
                id: id.into(),
                name: name.into(),
                mode,
                provider: label.into(),
                plan: route.and_then(|r| r.plan_label).map(str::to_owned),
                channel_id: None,
                key: target.clone().unwrap_or_default(),
                target,
                balance: None,
                manual: false,
                shared: false,
            });
        }
        for ch in channels {
            let balance = island_balance(ch, now);
            let start = plans.len();
            if ch.status == "ACTIVE"
                && ch.vendor_type != "Local"
                && !ch.name.trim().is_empty()
                && matches!(ch.plan_type.as_deref(), Some("api" | "codingplan"))
                && channels.iter().filter(|c| c.id == ch.id).count() == 1
            {
                let api = ch.plan_type.as_deref() == Some("api");
                let id = format!("channel/{}", ch.id);
                let target = api.then(|| id.clone());
                // Keep the note scoped to this account, independent of agent bindings.
                let key = serde_json::json!([
                    target,
                    ch.name,
                    ch.vendor_type,
                    ch.provider_id,
                    ch.billing_account_id
                ])
                .to_string();
                let source = Plan {
                    id,
                    name: ch.name.clone(),
                    mode: if api { "api" } else { "subscription" },
                    provider: ch.name.clone(),
                    plan: ch.quota.plan_label.clone(),
                    channel_id: Some(ch.id),
                    target,
                    balance: balance.clone(),
                    manual: false,
                    shared: false,
                    key,
                };
                // Legacy wildcard channels generate routes for every tool. Only a
                // real call or an explicit binding is evidence for this association.
                for agent in agents
                    .iter()
                    .filter(|a| a.is_enabled && a.provider == ch.name)
                {
                    let Some(id) = island_agent_id(&agent.agent_type) else {
                        continue;
                    };
                    if (ch.uses_legacy_agents() && agent.last_success_at == 0)
                        || billing_config::for_agent(agent, channels).channel_id != Some(ch.id)
                        || plans[start..].iter().any(|p| p.id == id)
                    {
                        continue;
                    }
                    let name = crate::agent_channels::MANUAL_CLIENTS
                        .iter()
                        .find(|(kind, _)| *kind == id)
                        .map(|(_, name)| name.to_string())
                        .unwrap_or_else(|| crate::island_short_name(agent));
                    plans.push(Plan {
                        id: id.into(),
                        name,
                        ..source.clone()
                    });
                }
                // An unbound API is still a configurable quota source, not a client.
                if api && start == plans.len() {
                    plans.push(source);
                }
            }
            if start == plans.len() {
                balances.extend(balance);
            } else if plans.len() - start > 1 {
                for plan in &mut plans[start..] {
                    plan.shared = true;
                }
            }
        }
        if let Ok(records) = self.records.lock() {
            for plan in plans.iter_mut().filter(|p| p.target.is_some()) {
                if let Some(value) = records.as_ref().and_then(|r| r.get(&plan.key)) {
                    plan.balance = Some(IslandBalance {
                        checked: None,
                        name: plan.provider.clone(),
                        unit: value.unit.clone(),
                        remaining: Some(value.remaining),
                        used_credits: None,
                        limit: value.limit,
                    });
                    plan.manual = true;
                }
            }
        }
        let prefs = std::cell::LazyCell::new(crate::local_usage::sources::current);
        self.append_relays(&mut balances, now, |id| prefs.allows_relay(id));
        (plans, balances)
    }

    fn append_relays(
        &self,
        balances: &mut Vec<IslandBalance>,
        now: u64,
        allowed: impl Fn(&str) -> bool,
    ) {
        let Ok(relays) = self.relays.lock() else {
            return;
        };
        for relay in relays.iter() {
            if !relay.balance.checked.is_some_and(|t| t > 0 && t <= now)
                || relay.expires.is_some_and(|t| t <= now)
            {
                continue;
            }
            let mut balance = relay.balance.clone();
            if balance.used_credits.is_some()
                && (!matches!(
                    relay.platform.as_str(),
                    "new-api" | "one-api" | "one-hub" | "done-hub"
                ) || !allowed(&relay.platform))
            {
                balance.used_credits = None;
            }
            if balance.remaining.is_some() || balance.used_credits.is_some() {
                balances.push(balance);
            }
        }
    }

    fn find(
        &self,
        target: &str,
        state: &AppState,
        current: &watch::Receiver<Quota>,
    ) -> Result<Plan, &'static str> {
        if !crate::local_usage::sources::quota_allowed() {
            return Err("permission");
        }
        let mut quota = current.borrow().clone();
        if target.starts_with("local/") {
            quota.routes = crate::local_channels::detect();
        }
        let agents = state.agents.lock().map_err(|_| "locked")?.clone();
        let channels = state.channels.lock().map_err(|_| "locked")?;
        let (plans, _) = self.rows(&channels, &agents, &quota, crate::unix_timestamp());
        let mut plan = plans
            .into_iter()
            .find(|p| p.target.as_deref() == Some(target))
            .ok_or("unavailable")?;
        if plan.shared {
            plan.name.clone_from(&plan.provider);
        }
        Ok(plan)
    }
}

#[tauri::command]
pub fn get_api_quota(
    target: String,
    state: tauri::State<'_, AppState>,
    current: tauri::State<'_, watch::Receiver<Quota>>,
    records: tauri::State<'_, ApiQuotas>,
) -> Result<Plan, &'static str> {
    records.find(&target, &state, &current)
}

#[tauri::command]
pub fn set_api_quota(
    target: String,
    value: Option<ManualQuota>,
    state: tauri::State<'_, AppState>,
    current: tauri::State<'_, watch::Receiver<Quota>>,
    records: tauri::State<'_, ApiQuotas>,
) -> Result<(), &'static str> {
    let plan = records.find(&target, &state, &current)?;
    records.save(plan.key, value)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::local_channels::LocalChannel;
    use serde_json::json;

    fn temporary(file: &str) -> PathBuf {
        std::env::temp_dir().join(format!(
            "tt-island-quota-{}-{file}.json",
            std::process::id()
        ))
    }

    fn manual(unit: &str, remaining: f64, limit: Option<f64>) -> ManualQuota {
        ManualQuota {
            unit: unit.into(),
            remaining,
            limit,
        }
    }

    #[test]
    fn relay_snapshot_is_display_only_and_expires() {
        let store = ApiQuotas::load(temporary("relay"));
        store.update_relays(
            &json!({"accounts":[{"name":"Relay","mode":"api","apiUrl":"private",
            "relay":{"unit":"credits","remaining":0,"checked":10,"expiresAt":50}}]}),
        );
        let read = |now| store.rows(&[], &[], &Quota::default(), now).1;
        assert_eq!(
            json!(read(20)),
            json!([{"name":"Relay","unit":"credits","remaining":0.0,"checked":10}])
        );
        assert!(read(50).is_empty());
        store.update_relays(&json!({"accounts":[]}));
        assert!(read(20).is_empty());
    }

    #[test]
    fn relay_only_projects_confirmed_key_credits_even_when_displaying_currency() {
        let store = ApiQuotas::load(temporary("credits"));
        let read = |mut relay: serde_json::Value| {
            relay["platform"] = json!("new-api");
            store.update_relays(
                &json!({"accounts":[{"name":"Relay", "mode":"api", "relay":relay}]}),
            );
            let visible = |enabled| {
                let mut rows = Vec::new();
                store.append_relays(&mut rows, 20, |id| enabled && id == "new-api");
                json!(rows)[0].clone()
            };
            let denied = visible(false);
            assert!(denied.get("usedCredits").is_none());
            assert!(denied.is_null() || denied.get("remaining").is_some());
            visible(true)
        };
        let row = read(
            json!({"unit":"CNY","remaining":7,"limit":12,"checked":10,"usedCredits":3456,"accountUsedCredits":8888}),
        );
        assert_eq!(
            row,
            json!({"name":"Relay","unit":"CNY","remaining":7.0,"limit":12.0,"checked":10,"usedCredits":3456.0})
        );
        let row = read(json!({"unit":"USD","remaining":0,"checked":10,"usedCredits":0}));
        assert_eq!(row["usedCredits"], 0.0);
        let unlimited = read(json!({"unit":"USD","unlimited":true,"checked":10,"usedCredits":13}));
        assert_eq!(
            unlimited,
            json!({"name":"Relay","unit":"USD","checked":10,"usedCredits":13.0})
        );
        assert!(
            read(json!({"unit":"USD","unlimited":true,"checked":10,"accountUsedCredits":999}))
                .is_null()
        );
        let account = read(json!({
            "unit":"USD","unlimited":true,"checked":10,"accountRemaining":3.0,"accountUsed":1.0,"usedCredits":13
        }));
        assert_eq!(
            account,
            json!({"name":"Relay","unit":"USD","remaining":3.0,"limit":4.0,"checked":10,"usedCredits":13.0})
        );
        let credits = read(json!({
            "unit":"credits","unlimited":true,"checked":10,"accountRemaining":10.0,"accountUsedCredits":5
        }));
        assert_eq!(credits["limit"], 15.0);
        assert!(
            read(json!({
                "unit":"USD","unlimited":true,"checked":10,"accountRemaining":3.0,"accountUsedCredits":500000
            }))
            .get("limit")
            .is_none()
        );
        for bad in [json!(null), json!(-1), json!("12")] {
            let row = read(
                json!({"unit":"credits","remaining":3,"limit":12,"checked":10,"usedCredits":bad}),
            );
            assert!(row.get("usedCredits").is_none());
        }
        let legacy = read(json!({"unit":"credits","remaining":3,"limit":12,"checked":10}));
        assert!(legacy.get("usedCredits").is_none());
    }

    #[test]
    fn local_login_and_explicit_routes_are_scoped_and_secret_free() {
        let store = ApiQuotas::load(temporary("local"));
        let mut quota = Quota::default();
        assert!(store.rows(&[], &[], &quota, 10).0.is_empty());
        quota.mode = Some("api");
        let rows = store.rows(&[], &[], &quota, 10).0;
        assert_eq!(rows[0].target.as_deref(), Some("local/codex/openai"));
        quota.mode = Some("subscription");
        quota.routes = vec![
            LocalChannel {
                agent_type: "codex",
                provider: "example".into(),
                plan_type: Some("api"),
                plan_label: None,
                since: None,
            },
            LocalChannel {
                agent_type: "claude",
                provider: "anthropic".into(),
                plan_type: Some("subscription"),
                plan_label: Some("Claude Max 5x"),
                since: None,
            },
        ];
        let (rows, _) = store.rows(&[], &[], &quota, 10);
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0].target.as_deref(), Some("local/codex/example"));
        assert!(rows[0].balance.is_none());
        assert_eq!(rows[1].plan.as_deref(), Some("Claude Max 5x"));
        assert!(rows[1].target.is_none());
        assert!(json!(quota).get("routes").is_none());
    }

    #[test]
    fn standalone_api_has_an_editor_without_a_balance_or_an_agent() {
        let mut ch = crate::default_config().channels.remove(0);
        let store = ApiQuotas::load(temporary("standalone"));
        let quota = Quota::default();
        let read = |ch: &Channel| store.rows(std::slice::from_ref(ch), &[], &quota, 20).0;
        assert!(read(&ch).is_empty());
        ch.base_url = "https://private.invalid".into();
        ch.api_key = "secret-value".into();
        assert!(read(&ch).is_empty());
        ch.plan_type = Some("api".into());
        let rows = read(&ch);
        assert_eq!(rows.len(), 1);
        let row = &rows[0];
        assert_eq!(row.id, "channel/1");
        assert_eq!(row.name, ch.name);
        assert_eq!(row.provider, ch.name);
        assert_eq!(row.mode, "api");
        assert_eq!(row.target.as_deref(), Some("channel/1"));
        assert_eq!(row.channel_id, Some(1));
        assert!(row.balance.is_none() && !row.shared && !row.manual);
        let data = json!(row).to_string();
        assert!(!data.contains("secret-value") && !data.contains("private.invalid"));
        assert!(store
            .rows(&[ch.clone(), ch.clone()], &[], &quota, 20)
            .0
            .is_empty());
        ch.status = "DISABLED".into();
        assert!(read(&ch).is_empty());
        ch.status = "ACTIVE".into();
        ch.vendor_type = "Local".into();
        assert!(read(&ch).is_empty());
    }

    #[test]
    fn shared_api_is_one_record_and_clearing_restores_reported_balance() {
        let mut ch: Channel = serde_json::from_value(json!({
            "id":7, "name":"Demo", "status":"ACTIVE", "vendorType":"OpenAI","providerId":"deepseek", "planType":"api",
            "apiKey":"secret-value", "baseUrl":"https://private.invalid", "agentTypes":["codex","codex_desktop","aider"],
            "models":["test"],"weight":1, "balance":2.05,"currency":"USD"
        })).unwrap();
        let mut agents = vec![];
        for kind in &ch.agent_types {
            agents.push(crate::Agent {
                agent_type: kind.clone(),
                is_enabled: true,
                provider: ch.name.clone(),
                base_url: ch.base_url.clone(),
                api_key: ch.api_key.clone(),
                ..Default::default()
            });
        }
        let path = temporary("shared");
        let store = ApiQuotas::load(path.clone());
        let quota = Quota::default();
        let read = |store: &ApiQuotas, ch: &Channel| {
            store.rows(std::slice::from_ref(ch), &agents, &quota, 20)
        };
        let (rows, balances) = read(&store, &ch);
        assert!(balances.is_empty());
        assert_eq!(rows.len(), 2);
        assert!(rows
            .iter()
            .all(|r| r.shared && r.target.as_deref() == Some("channel/7")));
        let key = rows[0].key.clone();
        store
            .save(key.clone(), Some(manual("tokens", 0., Some(10.))))
            .unwrap();
        let restored = ApiQuotas::load(path.clone());
        let rows = read(&restored, &ch).0;
        assert!(rows
            .iter()
            .all(|r| r.manual && r.balance.as_ref().unwrap().remaining == Some(0.)));
        for data in [
            json!(rows).to_string(),
            std::fs::read_to_string(&path).unwrap(),
        ] {
            assert!(!data.contains("secret-value") && !data.contains("private.invalid"));
        }
        ch.plan_type = Some("codingplan".into());
        ch.quota.plan_label = Some("Team".into());
        let (subs, standalone) = read(&restored, &ch);
        assert!(standalone.is_empty());
        assert!(subs.iter().all(|p| p.mode == "subscription"
            && p.channel_id == Some(7)
            && p.target.is_none()
            && !p.manual
            && p.plan.as_deref() == Some("Team")));
        ch.plan_type = Some("api".into());
        ch.billing_account_id = Some("another".into());
        assert!(!read(&restored, &ch).0[0].manual);
        ch.billing_account_id = None;
        ch.agent_types.clear();
        let (rows, balances) = read(&restored, &ch);
        assert!(balances.is_empty());
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].id, "channel/7");
        assert!(rows[0].manual && !rows[0].shared);
        assert_eq!(rows[0].balance.as_ref().unwrap().remaining, Some(0.));
        restored.save(key, None).unwrap();
        let (mut rows, balances) = read(&restored, &ch);
        assert!(balances.is_empty());
        let row = rows.remove(0);
        assert!(!row.manual);
        assert_eq!(row.balance.unwrap().remaining, Some(2.05));
        ch.status = "DISABLED".into();
        assert!(read(&restored, &ch).1.is_empty());
        std::fs::remove_file(path).unwrap();
    }

    #[test]
    fn rejects_invalid_amounts_and_preserves_unreadable_records() {
        assert!(manual("USD", 0.000001, None).valid());
        assert!(manual("requests", 0., None).valid());
        assert!(!manual("tokens", 0.01, None).valid());
        assert!(!manual("credits", 1., Some(0.)).valid());
        assert!(!manual("USD", 4., Some(3.)).valid());
        assert!(!manual("USD", 1.0000001, None).valid());
        assert!(!manual("CNY", f64::NAN, None).valid());
        assert!(!manual("CNY", -1., None).valid());
        assert!(!manual("CNY", 1e13, None).valid());
        assert!(!manual("%", 80., None).valid());
        let path = temporary("damaged");
        std::fs::write(&path, "broken").unwrap();
        let store = ApiQuotas::load(path.clone());
        assert!(store
            .save("example".into(), Some(manual("tokens", 0., None)))
            .is_err());
        assert_eq!(std::fs::read_to_string(&path).unwrap(), "broken");
        std::fs::remove_file(path).unwrap();
    }
}
