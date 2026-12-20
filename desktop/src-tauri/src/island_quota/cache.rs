//! Last successful measurements, shared by the desktop, tray and island.
//! No raw client data, login identifiers, credentials or installation lists.
use super::{mcode::Issue, Quota, Window};
use serde::{Deserialize, Serialize};
use std::{fs, path::Path, sync::Mutex};

static LOCK: Mutex<()> = Mutex::new(());

#[derive(Deserialize, Serialize)]
struct Reading {
    checked: u64,
    plan: Option<String>,
    region: Option<String>,
    windows: Vec<Window>,
}

#[derive(Default, Deserialize, Serialize)]
struct Cache {
    codex: Option<Reading>,
    minimax: Option<Reading>,
    mmx: Option<Reading>,
}

impl Reading {
    fn valid(&mut self, now: u64) -> bool {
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
        !self.windows.is_empty()
    }
}

impl Cache {
    fn merge(&mut self, q: &mut Quota, now: u64) {
        // A successful read replaces the whole set. Never fill a missing
        // window from a different login, plan or previous reset cycle.
        let switched = q.signed_out
            || q.mode == Some("api")
            || q.routes.iter().any(|route| {
                route.agent_type == "codex" && matches!(route.plan_type, Some("local" | "api"))
            });
        if switched {
            self.codex = None;
        } else if !q.windows.is_empty() {
            self.codex = Some(Reading {
                checked: q.checked,
                plan: q.plan.map(str::to_owned),
                region: None,
                windows: q.windows.clone(),
            });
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
        let agents = q.installed.get_or_insert_with(Vec::new);
        // Discovery can fail independently of the quota check (for example,
        // after restart with a different PATH). Keep a historical source only
        // while at least one of its own readings remains valid.
        for (id, name, slot) in [
            ("minimax", "MiniMax Code", &mut self.minimax),
            ("mmx", "MiniMax Token Plan · mmx", &mut self.mmx),
        ] {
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
                agent.cached = true;
                agent.checked = Some(last.checked);
                agent.windows.clone_from(&last.windows);
            }
        }
    }

    fn apply(path: &Path, q: &mut Quota, now: u64) {
        let previous = fs::metadata(path)
            .ok()
            .filter(|m| m.is_file() && m.len() < 8192)
            .and_then(|_| fs::read(path).ok());
        let mut cache = previous
            .as_deref()
            .and_then(|data| serde_json::from_slice::<Self>(data).ok())
            .unwrap_or_default();
        cache.merge(q, now);
        if q.checked == 0 {
            return;
        }
        if cache.codex.is_none() && cache.minimax.is_none() && cache.mmx.is_none() {
            let _ = fs::remove_file(path);
        } else if let Ok(bytes) = serde_json::to_vec(&cache) {
            if previous.as_ref() != Some(&bytes) {
                let _ = crate::atomic_write_with_rollback(path, &bytes, None);
            }
        }
    }
}

pub(super) fn reconcile(q: &mut Quota) {
    let Ok(_lock) = LOCK.lock() else { return };
    if super::sources::quota_allowed() {
        Cache::apply(
            &crate::get_config_path().with_file_name("last-quota.json"),
            q,
            super::now(),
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
    fn cold_start_and_failed_refresh_preserve_original_times_and_each_reset() {
        let dir = std::env::temp_dir().join(format!("tt-quota-cache-{}", std::process::id()));
        let path = dir.join("test.json");
        let mut live = sample();
        Cache::apply(&path, &mut live, 100);
        assert!(!live.cached);
        let raw = fs::read_to_string(&path).unwrap();
        assert!(!raw.contains("private") && !raw.contains("cursor"));
        let mut cold = Quota::default();
        Cache::apply(&path, &mut cold, 400);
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
        Cache::apply(&path, &mut failed, 800);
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
        Cache::apply(&path, &mut expired, 9000);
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
}
