//! Last successful measurements, shared by the desktop, tray and island.
//! No raw client data, login identifiers, credentials or installation lists.
use super::{
    accounts::{Account, Book},
    mcode::Issue,
    CreditUsage, Quota, Window,
};
use serde::{Deserialize, Serialize};
use std::{collections::BTreeMap, fs, path::Path, sync::Mutex};

static LOCK: Mutex<()> = Mutex::new(());

#[derive(Deserialize, Serialize)]
pub(super) struct Reading {
    pub(super) checked: u64,
    pub(super) plan: Option<String>,
    pub(super) region: Option<String>,
    pub(super) windows: Vec<Window>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(super) credit_usage: Option<CreditUsage>,
}

#[derive(Default, Deserialize, Serialize)]
pub(super) struct Cache {
    codex: Option<Reading>,
    minimax: Option<Reading>,
    mmx: Option<Reading>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    books: BTreeMap<String, Book>,
}

impl Reading {
    pub(super) fn valid(&mut self, now: u64) -> bool {
        if self.checked == 0 || self.checked > now {
            return false;
        }
        let age = now - self.checked;
        self.windows.retain(|w| {
            let duration = w.minutes.saturating_mul(60);
            w.remaining <= 100
                && duration > 0
                && age < duration
                && w.reset.is_none_or(|reset| reset > now)
        });
        self.credit_usage = self.credit_usage.filter(|c| c.valid(now));
        !self.windows.is_empty() || self.credit_usage.is_some()
    }
}

impl Cache {
    pub(super) fn merge(&mut self, q: &mut Quota, now: u64) {
        // A successful read replaces the whole set. Never fill a missing
        // window from a different login, plan or previous reset cycle.
        let switched = q.signed_out
            || q.mode == Some("api")
            || q.routes.iter().any(|route| {
                route.agent_type == "codex" && matches!(route.plan_type, Some("local" | "api"))
            });
        q.credit_usage = q.credit_usage.filter(|c| !switched && c.valid(now));
        let preview = q.checked == 0 && q.codex_checked.is_some();
        q.accounts.retain(|a| preview && a.id != "codex");
        q.account_periods.retain(|p| preview && p.id != "codex");
        if q.identities.contains_key("codex") || self.books.contains_key("codex") {
            self.codex = None;
            // An unidentified response cannot be assigned to a previous login.
            if !q.identities.contains_key("codex") {
                q.credit_usage = None;
            }
            let reading = Reading {
                checked: q.codex_checked.unwrap_or(q.checked),
                plan: q.plan.map(str::to_owned),
                region: None,
                windows: q.windows.clone(),
                credit_usage: q.credit_usage,
            };
            self.books
                .entry("codex".into())
                .or_default()
                .update(q, "codex", now, reading, switched);
        } else if switched {
            self.codex = None;
        } else if !q.windows.is_empty() {
            self.codex = Some(Reading {
                checked: q.checked,
                plan: q.plan.map(str::to_owned),
                region: None,
                windows: q.windows.clone(),
                // Only a numbered account can safely retain historical credits.
                credit_usage: None,
            });
        } else if q.credit_usage.is_some() {
            self.codex = None;
        } else if let Some(last) = &mut self.codex {
            let plan = last
                .plan
                .as_deref()
                .and_then(crate::usage_parser::codex_plan);
            if !last.valid(now) || q.plan.is_some_and(|p| Some(p) != plan) {
                self.codex = None;
            } else {
                q.plan = plan;
                q.cached = true;
                q.codex_checked = Some(last.checked);
                q.windows.clone_from(&last.windows);
            }
        }
        // Discovery can fail independently of the quota check (for example,
        // after restart with a different PATH). Keep a historical source only
        // while at least one of its own readings remains valid.
        for (id, name, slot) in [
            ("minimax", "MiniMax Code", Some(&mut self.minimax)),
            ("mmx", "MiniMax Token Plan · mmx", Some(&mut self.mmx)),
            // Claude always requires a matching profile. No unscoped fallback.
            ("claude", "Claude Code", None),
        ] {
            if preview {
                break;
            }
            if q.identities.contains_key(id) || self.books.contains_key(id) {
                if let Some(slot) = slot {
                    *slot = None;
                }
                let agent = q.installed.iter().flatten().find(|a| a.id == id);
                let reading = Reading {
                    // A status-line observation predates the desktop poll.
                    checked: agent.and_then(|a| a.checked).unwrap_or(q.checked),
                    plan: agent.and_then(|a| a.plan.clone()),
                    region: agent.and_then(|a| a.region.map(str::to_owned)),
                    credit_usage: agent.and_then(|a| a.credit_usage),
                    windows: agent.map(|a| a.windows.clone()).unwrap_or_default(),
                };
                self.books
                    .entry(id.into())
                    .or_default()
                    .update(q, id, now, reading, false);
                continue;
            }
            let Some(slot) = slot else { continue };
            let agents = q.installed.get_or_insert_with(Vec::new);
            if let Some(last) = slot {
                if !last.valid(now) {
                    *slot = None;
                } else if !agents.iter().any(|agent| agent.id == id) {
                    agents.push(super::local::Agent::new(id, name));
                }
            }
            let Some(agent) = agents.iter_mut().find(|agent| agent.id == id) else {
                continue;
            };
            if !agent.windows.is_empty() {
                *slot = Some(Reading {
                    checked: q.checked,
                    plan: agent.plan.clone(),
                    region: agent.region.map(str::to_owned),
                    windows: agent.windows.clone(),
                    credit_usage: None,
                });
            } else if let Some(last) = slot {
                // NoLimit with a known tier can also mean that the separate
                // limits endpoint failed. NoLimit without a tier is definitive.
                if agent.issue == Some(Issue::Login)
                    || (agent.issue == Some(Issue::NoLimit) && agent.plan.is_none())
                    || agent.plan.is_some() && agent.plan != last.plan
                    || agent.region.is_some() && agent.region != last.region.as_deref()
                {
                    *slot = None;
                    continue;
                }
                agent.plan.clone_from(&last.plan);
                agent.region = match last.region.as_deref() {
                    Some("cn") => Some("cn"),
                    Some("en") => Some("en"),
                    _ => None,
                };
                if let Some(usage) = &mut agent.credit_usage {
                    usage.checked_at = Some(q.checked);
                }
                agent.cached = true;
                agent.checked = Some(last.checked);
                agent.windows.clone_from(&last.windows);
            }
        }
        q.account_periods
            .sort_by(|a, b| (&a.id, a.start).cmp(&(&b.id, b.start)));
    }

    fn apply(path: &Path, q: &mut Quota, now: u64, prior: &[Account]) {
        let previous = fs::metadata(path)
            .ok()
            .filter(|m| m.is_file() && m.len() < 4 * 1024 * 1024)
            .and_then(|_| fs::read(path).ok());
        let mut cache = previous
            .as_deref()
            .and_then(|data| serde_json::from_slice::<Self>(data).ok())
            .unwrap_or_default();
        let save =
            q.checked > 0 || (q.codex_checked.is_some() && q.identities.contains_key("codex"));
        cache.merge(q, now);
        for account in &mut q.accounts {
            if let Some(book) = cache.books.get_mut(account.id) {
                book.update_credits(account, prior, now);
            }
        }
        if !save {
            return;
        }
        if cache.codex.is_none()
            && cache.minimax.is_none()
            && cache.mmx.is_none()
            && cache.books.is_empty()
        {
            let _ = fs::remove_file(path);
        } else if let Ok(bytes) = serde_json::to_vec(&cache) {
            if previous.as_ref() != Some(&bytes) {
                let _ = crate::atomic_write_with_rollback(path, &bytes, None);
            }
        }
    }
}

pub(super) fn reconcile(q: &mut Quota, prior: &[Account]) {
    let Ok(_lock) = LOCK.lock() else { return };
    if super::sources::quota_allowed() {
        Cache::apply(
            &crate::get_config_path().with_file_name("last-quota.json"),
            q,
            super::now(),
            prior,
        );
    }
}

pub(super) fn clear() {
    let Ok(_lock) = LOCK.lock() else { return };
    let _ = fs::remove_file(crate::get_config_path().with_file_name("last-quota.json"));
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::island_quota::local::Agent;
    use serde_json::json;

    fn sample() -> Quota {
        let mut q = crate::island_quota::parse(
            &json!({"rateLimits":{"planType":"pro", "primary":{
                "windowDurationMins":10080, "usedPercent":100, "resetsAt":9000
            }}}),
            100,
        );
        let mut mini = Agent::new("minimax", "MiniMax Code");
        mini.plan = Some("M Plan · Build".into());
        mini.region = Some("cn");
        mini.windows = vec![
            Window {
                minutes: 300,
                remaining: 20,
                reset: Some(500),
            },
            Window {
                minutes: 10080,
                remaining: 75,
                reset: Some(5000),
            },
        ];
        let mut mmx = Agent::new("mmx", "mmx");
        mmx.windows = vec![Window {
            minutes: 60,
            remaining: 80,
            reset: None,
        }];
        q.installed = Some(vec![mini, mmx, Agent::new("cursor", "private")]);
        q
    }

    #[test]
    fn codex_credit_cycles_follow_the_correct_account_independently_of_windows() {
        let mut cache = Cache::default();
        let read = |login: u64, used, checked| {
            let mut q = crate::island_quota::parse(
                &json!({"rateLimits":{
                    "planType":"pro","primary":{"windowDurationMins":300,"usedPercent":90,"resetsAt":300},
                    "individualLimit":{"unit":"credit","used":used,"resetsAt":500}
                }}),
                checked,
            );
            q.identities.insert("codex", login.into());
            q
        };
        let mut first = read(91, "35", 100);
        cache.merge(&mut first, 100);
        assert_eq!(json!(first.accounts[0])["creditUsage"]["used"], 35.0);
        let mut second = read(16, "4", 200);
        cache.merge(&mut second, 200);
        assert_eq!(json!(second.accounts[0])["creditUsage"]["used"], 35.0);
        assert_eq!(json!(second.accounts[1])["creditUsage"]["used"], 4.0);
        let mut cache: Cache = serde_json::from_value(json!(cache)).unwrap();
        let mut cold = Quota::default();
        cache.merge(&mut cold, 310);
        assert!(cold.accounts.iter().all(|a| a.windows.is_empty()));
        assert_eq!(json!(cold.accounts[0])["creditUsage"]["used"], 35.0);
        assert!(json!(cold).get("creditUsage").is_none());
        let mut refreshed = sample();
        refreshed.identities.insert("codex", 91.into());
        refreshed.checked = 350;
        cache.merge(&mut refreshed, 350);
        assert!(json!(refreshed.accounts[0]).get("creditUsage").is_none());
        assert_eq!(json!(refreshed.accounts[1])["creditUsage"]["used"], 4.0);
        let mut reset = Quota::default();
        cache.merge(&mut reset, 500);
        assert!(reset
            .accounts
            .iter()
            .all(|a| json!(a).get("creditUsage").is_none()));
        assert_eq!(reset.accounts[0].windows.len(), 1);
    }

    #[test]
    fn codex_credits_do_not_leak_across_anonymous_reads_or_usd_caps() {
        let mut cache = Cache::default();
        let mut read = |input, login: Option<u64>| {
            let mut q = crate::island_quota::parse(&input, 200);
            if let Some(id) = login {
                q.identities.insert("codex", id.into());
            }
            cache.merge(&mut q, 200);
            json!(q)
        };
        let credits =
            json!({"rateLimits":{"individualLimit":{"unit":"credit","used":"12","resetsAt":500}}});
        assert_eq!(read(credits.clone(), None)["creditUsage"]["used"], 12.0);
        assert!(read(json!(null), None).get("creditUsage").is_none());
        read(credits, Some(84));
        let anonymous = read(
            json!({"rateLimits":{"individualLimit":{"used":"45"}}}),
            None,
        );
        assert!(anonymous.get("creditUsage").is_none());
        assert_eq!(anonymous["accounts"][0]["creditUsage"]["used"], 12.0);
        assert_eq!(anonymous["accounts"][0]["cached"], true);
        let usd = read(
            json!({"rateLimits":{"individualLimit":{"unit":"usd","used":"3"}}}),
            Some(84),
        );
        assert!(usd["accounts"][0].get("creditUsage").is_none());
        let undated = read(
            json!({"rateLimits":{"individualLimit":{"used":"0"}}}),
            Some(84),
        );
        assert_eq!(undated["accounts"][0]["creditUsage"]["used"], 0.0);
        assert!(read(json!(null), None)["accounts"][0]
            .get("creditUsage")
            .is_none());
    }

    #[test]
    fn plan_expiry_follows_only_the_confirmed_account() {
        let mut cache = Cache::default();
        for (number, end) in [(1, Some(600)), (2, Some(700)), (2, None)] {
            let mut q = sample();
            q.identities.insert("minimax", (number as u64).into());
            q.installed.as_mut().unwrap()[0].expires_at = end;
            cache.merge(&mut q, 100);
            assert_eq!(q.accounts.len(), number);
            for account in q.accounts {
                assert_eq!(
                    json!(account)["expiresAt"],
                    if account.number == number {
                        json!(end)
                    } else {
                        serde_json::Value::Null
                    }
                );
            }
        }
    }

    #[test]
    fn display_hints_preserve_history_and_only_masked_values_survive_restart() {
        let login = |email| {
            super::super::codex_identity(&json!({
                "account": {"type":"chatgpt", "email":email}
            }))
            .unwrap()
        };
        let mut cache = Cache::default();
        let mut old = sample();
        old.identities
            .insert("codex", login("Alice@private.example").fingerprint.into());
        cache.merge(&mut old, 100);
        let mut cache: Cache = serde_json::from_value(json!(cache)).unwrap();
        for (at, email) in [
            (150, "Alice@private.example"),
            (200, "Alison@private.example"),
        ] {
            let mut q = sample();
            q.checked = at;
            q.identities.insert("codex", login(email));
            cache.merge(&mut q, at);
        }
        let mut persisted = json!(cache);
        let mut cache: Cache = serde_json::from_value(persisted.clone()).unwrap();
        let mut cold = Quota::default();
        cache.merge(&mut cold, 210);
        assert_eq!(cold.accounts.len(), 2);
        assert_eq!(cold.accounts[0].key, old.accounts[0].key);
        assert_ne!(cold.accounts[0].key, cold.accounts[1].key);
        assert_eq!(cold.account_at("codex", 110), Some(1));
        for account in &cold.accounts {
            assert_eq!(json!(account)["maskedName"], "Ali***");
        }
        for data in [json!(cold), persisted.clone()] {
            let raw = data.to_string();
            assert!(
                !raw.contains("Alice")
                    && !raw.contains("Alison")
                    && !raw.contains("private.example")
            );
        }
        persisted["books"]["codex"]["entries"][0]["masked_name"] = json!("leaked@example.test");
        let mut bad: Cache = serde_json::from_value(persisted).unwrap();
        bad.merge(&mut cold, 220);
        assert!(json!(cold.accounts[0]).get("maskedName").is_none());
        assert!(!json!(bad).to_string().contains("leaked"));
    }

    #[test]
    fn distinct_logins_keep_their_own_windows_periods_and_history_keys() {
        let mut cache = Cache::default();
        let mut read = |login: u64, checked, remaining| {
            let mut q = sample();
            q.checked = checked;
            q.identities.insert("codex", login.into());
            q.windows[0].remaining = remaining;
            cache.merge(&mut q, checked);
            q
        };
        let first = read(9137415, 100, 90);
        assert_eq!(first.accounts[0].number, 1);
        assert!(!first.accounts[0].multiple);
        let second = read(9813219, 220, 60);
        assert_eq!(second.accounts.len(), 2);
        assert!(second.accounts.iter().all(|a| a.multiple));
        assert!(second.accounts[0].cached && !second.accounts[0].current);
        assert_eq!(second.accounts[0].windows[0].remaining, 90);
        assert_eq!(second.accounts[1].windows[0].remaining, 60);
        let again = read(9137415, 300, 70);
        let latest = read(9137415, 400, 65);
        assert_eq!(latest.accounts[0].key, first.accounts[0].key);
        assert_ne!(latest.accounts[0].key, second.accounts[1].key);
        assert!(again.accounts[0].current && !again.accounts[0].cached);
        assert_eq!(latest.accounts[1].windows[0].remaining, 60);
        assert_eq!(latest.account_at("codex", 170), None);
        assert_eq!(latest.account_at("codex", 220), Some(2));
        assert_eq!(latest.account_at("codex", 360), Some(1));
        assert_eq!(latest.account_at("codex", 401), None);
        assert!(!serde_json::to_string(&latest).unwrap().contains("9137415"));
        let mut reopened: Cache = serde_json::from_value(json!(cache)).unwrap();
        let mut cold = Quota::default();
        reopened.merge(&mut cold, 410);
        assert_eq!(cold.accounts.len(), 2);
        assert!(cold.accounts.iter().all(|a| a.cached && !a.current));
        assert_eq!(cold.accounts[0].key, first.accounts[0].key);
        assert_eq!(cold.accounts[0].windows[0].remaining, 65);
        let mut later = Quota::default();
        reopened.merge(&mut later, 90 * 86400);
        assert!(later.accounts.iter().all(|a| a.windows.is_empty()));
        assert_eq!(later.account_at("codex", 360), Some(1));
        let mut expired = Quota::default();
        reopened.merge(&mut expired, 367 * 86400);
        assert_eq!(expired.account_at("codex", 360), None);
    }

    #[test]
    fn early_codex_then_full_read_does_not_move_minimax_or_reassign_history() {
        let dir = std::env::temp_dir().join(format!("tt-numbered-{}", std::process::id()));
        let path = dir.join("cache.json");
        let mut first = sample();
        first
            .identities
            .extend([("codex", 1.into()), ("minimax", 9.into())]);
        Cache::apply(&path, &mut first, 100, &[]);
        let mut cold = Quota::default();
        Cache::apply(&path, &mut cold, 200, &[]);
        let mut other = sample();
        other.checked = 200;
        other.identities.insert("codex", 2.into());
        assert!(super::super::preview_codex(&mut cold, &other));
        Cache::apply(&path, &mut cold, 200, &[]);
        assert_eq!(cold.accounts.iter().find(|a| a.current).unwrap().number, 2);
        let key = cold
            .accounts
            .iter()
            .find(|a| a.current)
            .unwrap()
            .key
            .clone();
        assert!(cold.accounts.iter().any(|a| a.id == "minimax" && a.cached));
        other.identities.insert("minimax", 9.into());
        Cache::apply(&path, &mut other, 200, &[]);
        assert_eq!(other.accounts[1].key, key);
        assert_eq!(other.account_at("minimax", 150), Some(1));
        assert_eq!(other.account_at("codex", 150), None);
        let mut offline = Quota {
            checked: 220,
            ..Default::default()
        };
        Cache::apply(&path, &mut offline, 220, &[]);
        let mut back = sample();
        back.checked = 300;
        back.identities.insert("codex", 2.into());
        Cache::apply(&path, &mut back, 300, &[]);
        assert_eq!(back.account_at("codex", 250), None);
        assert_eq!(back.accounts[1].key, key);
        let mut later = Quota {
            checked: 10000,
            ..Default::default()
        };
        Cache::apply(&path, &mut later, 10000, &[]);
        assert!(later.accounts.iter().all(|a| a.windows.is_empty()));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn cold_start_and_failed_refresh_preserve_original_times_and_each_reset() {
        let dir = std::env::temp_dir().join(format!("tt-quota-cache-{}", std::process::id()));
        let path = dir.join("test.json");
        let mut live = sample();
        Cache::apply(&path, &mut live, 100, &[]);
        assert!(!live.cached);
        let raw = fs::read_to_string(&path).unwrap();
        assert!(!raw.contains("private") && !raw.contains("cursor"));
        // Simulate an offline upgrade from the older unnumbered Codex label.
        fs::write(&path, raw.replace("ChatGPT Pro 200", "ChatGPT Pro")).unwrap();
        let mut cold = Quota::default();
        Cache::apply(&path, &mut cold, 400, &[]);
        assert!(cold.cached);
        assert_eq!(cold.checked, 0);
        assert_eq!(cold.codex_checked, Some(100));
        assert_eq!(cold.plan, Some("ChatGPT Pro"));
        assert_eq!(cold.windows[0].remaining, 0);
        let agents = cold.installed.unwrap();
        assert_eq!(agents.len(), 2);
        assert_eq!(agents[0].windows.len(), 2);
        assert_eq!(agents[1].windows[0].remaining, 80);
        let mut mini = Agent::new("minimax", "MiniMax Code");
        mini.issue = Some(Issue::Network);
        let mut failed = Quota {
            checked: 800,
            installed: Some(vec![mini]),
            ..Default::default()
        };
        Cache::apply(&path, &mut failed, 800, &[]);
        let mini = &failed.installed.unwrap()[0];
        assert!(mini.cached);
        assert_eq!(mini.checked, Some(100));
        assert_eq!(mini.windows.len(), 1);
        assert_eq!(mini.windows[0].remaining, 75);
        assert_eq!(json!(failed.codex_checked), 100);
        let mut expired = Quota {
            checked: 9000,
            ..Default::default()
        };
        Cache::apply(&path, &mut expired, 9000, &[]);
        assert!(expired.windows.is_empty() && expired.installed.unwrap().is_empty());
        assert!(!path.exists());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn missing_lease_does_not_erase_the_last_observation() {
        let mut cache = Cache::default();
        cache.merge(&mut sample(), 100);
        let mut agent = Agent::new("minimax", "MiniMax Code");
        agent.issue = Some(Issue::LeaseUnavailable);
        let mut q = Quota {
            checked: 450,
            installed: Some(vec![agent]),
            ..Default::default()
        };
        cache.merge(&mut q, 450);
        let mini = &q.installed.unwrap()[0];
        assert!(mini.cached);
        assert_eq!(mini.checked, Some(100));
        assert_eq!(mini.windows.len(), 2);
        assert_eq!(json!(mini)["issue"], "login");
    }

    #[test]
    fn new_readings_replace_old_windows_and_logouts_or_plan_changes_clear_them() {
        let mut cache = Cache::default();
        cache.merge(&mut sample(), 100);
        let mut changed = sample();
        changed.checked = 150;
        changed.windows[0].remaining = 33;
        changed.installed.as_mut().unwrap()[0].windows.pop();
        cache.merge(&mut changed, 150);
        let mut cached = Quota::default();
        cache.merge(&mut cached, 200);
        assert_eq!(cached.windows[0].remaining, 33);
        assert_eq!(cached.installed.unwrap()[0].windows.len(), 1);
        for issue in [Issue::Login, Issue::NoLimit] {
            cache.merge(&mut sample(), 100);
            let mut mini = Agent::new("minimax", "MiniMax Code");
            mini.issue = Some(issue);
            let mut signed_out = Quota {
                signed_out: true,
                installed: Some(vec![mini]),
                ..Default::default()
            };
            cache.merge(&mut signed_out, 200);
            assert!(cache.codex.is_none() && cache.minimax.is_none());
            assert!(cache.mmx.is_some());
        }
        cache.merge(&mut sample(), 100);
        let mut mini = Agent::new("minimax", "MiniMax Code");
        mini.plan = Some("M Plan · Scale".into());
        let mut switched = Quota {
            plan: Some("ChatGPT Plus"),
            installed: Some(vec![mini]),
            ..Default::default()
        };
        cache.merge(&mut switched, 200);
        assert!(cache.codex.is_none() && cache.minimax.is_none());
        cache.merge(&mut sample(), 100);
        cache.merge(
            &mut Quota {
                mode: Some("api"),
                ..Default::default()
            },
            200,
        );
        assert!(cache.codex.is_none());
    }

    #[test]
    fn a_partial_minimax_refresh_keeps_the_old_window_time_separate() {
        let mut cache = Cache::default();
        let mut previous = sample();
        previous.identities.insert("minimax", 42.into());
        cache.merge(&mut previous, 100);
        let mut next = sample();
        next.checked = 260;
        next.identities.insert("minimax", 42.into());
        let mini = &mut next.installed.as_mut().unwrap()[0];
        mini.windows.clear();
        mini.credit_usage = CreditUsage::wallet(&json!(800));
        cache.merge(&mut next, 260);
        let row = &next.accounts[0];
        assert_eq!(row.checked, 100);
        assert!(row.cached);
        assert_eq!(row.windows.len(), 2);
        assert_eq!(
            json!(row)["creditUsage"],
            json!({"balance":800.0,"checkedAt":260})
        );
        assert!(!serde_json::to_string(&cache).unwrap().contains("balance"));
    }

    #[test]
    fn wallets_are_live_only_and_deltas_require_consecutive_matching_logins() {
        let compare_balances = |latest: &mut Quota, previous: &Quota| {
            for row in &mut latest.accounts {
                super::super::credits::update(
                    &mut Vec::new(),
                    row,
                    &previous.accounts,
                    latest.checked,
                );
            }
        };

        let mut cache = Cache::default();
        let read = |cache: &mut Cache, id: u64, at, amount| {
            let mut q = crate::island_quota::parse(
                &json!({"rateLimits":{"planType":"pro",
                    "credits":{"balance":"0","hasCredits":false,"unlimited":false},
                    "individualLimit":{"used":"7","limit":"100","resetsAt":5000}
                }}),
                at,
            );
            q.identities.insert("codex", 42.into());
            q.identities.insert("minimax", id.into());
            let mut mini = Agent::new("minimax", "MiniMax Code");
            mini.credit_usage = CreditUsage::wallet(&json!(amount));
            q.installed = Some(vec![mini]);
            cache.merge(&mut q, at);
            q
        };
        let previous = read(&mut cache, 1, 100, 800);
        let mut next = read(&mut cache, 1, 270, 780);
        compare_balances(&mut next, &previous);
        assert_eq!(
            json!(next.accounts[0])["creditUsage"],
            json!({"used":7.0,"limit":100.0,"balance":0.0,"resetsAt":5000})
        );
        assert_eq!(
            json!(next.accounts[1])["creditUsage"],
            json!({"balance":780.0,"balanceChange":-20.0,"changedAt":270})
        );
        let mut stale = read(&mut cache, 1, 571, 760);
        compare_balances(&mut stale, &next);
        assert_eq!(
            json!(stale.accounts[1])["creditUsage"],
            json!({"balance":760.0})
        );
        let mut switched = read(&mut cache, 2, 580, 35);
        compare_balances(&mut switched, &stale);
        assert!(json!(switched.accounts[1]).get("creditUsage").is_none());
        assert_eq!(
            json!(switched.accounts[2])["creditUsage"],
            json!({"balance":35.0})
        );
        let disk = serde_json::to_string(&cache).unwrap();
        assert!(!disk.contains("balance"));
        let mut restored: Cache = serde_json::from_str(&disk).unwrap();
        let mut cold = Quota::default();
        restored.merge(&mut cold, 600);
        assert_eq!(
            json!(cold.accounts[0])["creditUsage"],
            json!({"used":7.0,"limit":100.0,"resetsAt":5000})
        );
        assert!(json!(cold.accounts[2]).get("creditUsage").is_none());
    }
    #[test]
    fn credit_history_discards_estimates_and_preserves_confirmed_debits_per_login() {
        let dir = std::env::temp_dir().join(format!("tt-credit-week-{}", std::process::id()));
        let path = dir.join("cache.json");
        let read = |at, id: u64, amount, previous: &Quota| {
            let mut q = crate::island_quota::parse(
                &json!({"rateLimits":{"planType":"pro","individualLimit":{
                    "unit":"credit","used":format!("{amount}"),"resetsAt":1000000
                }}}),
                at,
            );
            q.identities.insert("codex", id.into());
            Cache::apply(&path, &mut q, at, &previous.accounts);
            q
        };
        let week =
            |q: &Quota, index: usize| json!(q.accounts)[index]["creditUsage"]["week"].clone();
        let empty = Quota::default();
        let start = read(100, 1, 0, &empty);
        let baseline = read(200, 1, 0, &start);
        assert!(week(&baseline, 0).is_null());
        let spent = read(300, 1, 20, &baseline);
        let expected = json!({"estimated":false, "daily":[0.,0.,0.,0.,0.,0.,20.]});
        assert_eq!(week(&spent, 0), expected);
        let mut old: serde_json::Value =
            serde_json::from_slice(&std::fs::read(&path).unwrap()).unwrap();
        old["books"]["codex"]["entries"][0]["debits"]
            .as_array_mut()
            .unwrap()
            .push(json!({"at":290,"amount":800.0,"estimated":true}));
        std::fs::write(&path, serde_json::to_vec(&old).unwrap()).unwrap();
        let duplicate = read(300, 1, 20, &baseline);
        assert_eq!(week(&duplicate, 0), expected);
        assert!(!std::fs::read_to_string(&path)
            .unwrap()
            .contains(r#""estimated":true"#));
        let second = read(400, 2, 0, &spent);
        assert!(week(&second, 1).is_null());
        let increased = read(500, 2, 10, &second);
        assert_eq!(week(&increased, 1)["daily"][6], 10.);
        assert_eq!(week(&increased, 0), expected);
        let cold = read(600, 1, 500, &empty);
        assert_eq!(week(&cold, 0), expected);
        let mut offline = Quota::default();
        Cache::apply(&path, &mut offline, 300 + 86400, &[]);
        assert_eq!(week(&offline, 0)["daily"][5], 20.);
        assert!(json!(offline.accounts[0])["creditUsage"]
            .get("balance")
            .is_none());
        let later = read(300 + 7 * 86400, 1, 0, &cold);
        assert!(week(&later, 0).is_null());
        assert_eq!(week(&later, 1)["daily"][0], 10.);
        let disk = std::fs::read_to_string(&path).unwrap();
        assert!(!disk.contains("balance"));
        let _ = std::fs::remove_dir_all(dir);
    }
}
