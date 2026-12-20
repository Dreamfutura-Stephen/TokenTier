//! Number subscriptions by first observation within each local quota reader.
//! Only numbered, normalized readings leave the cache. The random history key
//! prevents a new 1st account inheriting old history after access is revoked.
use super::{cache::Reading, CreditUsage, Quota, Window};
use crate::usage_parser::fingerprint;
use serde::{Deserialize, Serialize};
use std::hash::{BuildHasher, RandomState};

#[derive(Clone)]
pub(super) struct Identity {
    pub fingerprint: u64,
    pub masked_name: Option<String>,
}

impl From<u64> for Identity {
    fn from(fingerprint: u64) -> Self {
        Self {
            fingerprint,
            masked_name: None,
        }
    }
}

// Validate even cached and subprocess labels before publishing a display hint.
pub(super) fn safe_mask(name: &str) -> bool {
    let Some(prefix) = name.strip_suffix("***") else {
        return false;
    };
    prefix.chars().count() == 3
        && prefix.chars().any(char::is_alphabetic)
        && prefix
            .chars()
            .all(|c| c.is_alphanumeric() || "._-".contains(c))
}

#[derive(Clone, Serialize)]
pub(crate) struct Account {
    pub id: &'static str,
    pub number: usize,
    #[serde(rename = "maskedName", skip_serializing_if = "Option::is_none")]
    pub masked_name: Option<String>,
    pub multiple: bool,
    pub current: bool,
    pub cached: bool,
    pub checked: u64,
    pub plan: Option<String>,
    #[serde(rename = "expiresAt", skip_serializing_if = "Option::is_none")]
    pub expires_at: Option<u64>,
    pub region: Option<String>,
    pub windows: Vec<Window>,
    #[serde(rename = "creditUsage", skip_serializing_if = "Option::is_none")]
    pub(super) credit_usage: Option<CreditUsage>,
    pub(super) key: String,
}

#[derive(Clone, Serialize, Deserialize)]
pub(crate) struct Period {
    pub id: String,
    pub number: usize,
    pub start: u64,
    pub end: u64,
}

#[derive(Serialize, Deserialize)]
struct Entry {
    key: String,
    lookup: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    masked_name: Option<String>,
    reading: Reading,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    debits: Vec<super::credits::Debit>,
}

#[derive(Default, Serialize, Deserialize)]
pub(super) struct Book {
    entries: Vec<Entry>,
    periods: Vec<Period>,
    connected: bool,
}

impl Book {
    pub(super) fn update_credits(&mut self, account: &mut Account, previous: &[Account], now: u64) {
        if let Some(entry) = self
            .entries
            .get_mut(account.number - 1)
            .filter(|e| e.key == account.key)
        {
            super::credits::update(&mut entry.debits, account, previous, now);
        }
    }

    fn number(&mut self, profile: &Identity, reading: Reading) -> usize {
        let identity = profile.fingerprint;
        if let Some(i) = self
            .entries
            .iter()
            .position(|e| e.lookup == fingerprint((&e.key, identity)))
        {
            let entry = &mut self.entries[i];
            if profile.masked_name.is_some() {
                entry.masked_name.clone_from(&profile.masked_name);
            }
            let old = &mut entry.reading;
            if !reading.windows.is_empty()
                || reading.credit_usage.is_some()
                || (reading.plan.is_some() && reading.plan != old.plan)
            {
                *old = reading;
            }
            return i + 1;
        }
        let key = format!("{:016x}", RandomState::new().hash_one(identity));
        self.entries.push(Entry {
            lookup: fingerprint((&key, identity)),
            key,
            masked_name: profile.masked_name.clone(),
            reading,
            debits: Vec::new(),
        });
        self.entries.len()
    }

    // Only bridge two consecutive observations of the same login. Never
    // extrapolate backwards across a switch, a failed read or a long absence.
    fn observe(&mut self, id: &str, number: usize, at: u64) {
        if let Some(last) = self.periods.last_mut() {
            if last.end > at {
                return;
            }
            if self.connected && last.number == number && at - last.end <= 300 {
                last.end = at;
                return;
            }
            if last.end == at {
                if last.start == at {
                    self.periods.pop();
                } else {
                    last.end -= 1;
                }
            }
        }
        self.periods.push(Period {
            id: id.into(),
            number,
            start: at,
            end: at,
        });
        self.connected = true;
    }

    pub(super) fn update(
        &mut self,
        q: &mut Quota,
        id: &'static str,
        now: u64,
        mut reading: Reading,
        disabled: bool,
    ) {
        // MiniMax membership and limits come from independent requests. A
        // balance-only response must not replace still-valid subscription windows.
        let wallet = if id == "minimax" && reading.windows.is_empty() {
            reading.credit_usage.take()
        } else {
            None
        };
        let live = !reading.windows.is_empty() || reading.credit_usage.is_some();
        let at = reading.checked;
        let identity = q.identities.get(id).filter(|_| !disabled && at > 0);
        let current = identity.map(|profile| self.number(profile, reading));
        if let Some(number) = current {
            self.observe(id, number, at);
        } else {
            self.connected = false;
        }
        // Match the desktop quota history horizon, including reports older
        // than the island's 30-day view. Bound the shared cache per reader.
        let since = now.saturating_sub(366 * 86400);
        self.periods
            .retain(|p| p.id == id && p.start <= p.end && p.end >= since && p.end <= now);
        self.periods
            .drain(..self.periods.len().saturating_sub(6000));
        q.account_periods.extend_from_slice(&self.periods);
        let multiple = self.entries.len() > 1;
        for (i, entry) in self.entries.iter_mut().enumerate() {
            let number = i + 1;
            let active = current == Some(number);
            let last = &mut entry.reading;
            if active && id == "codex" && q.codex_reported && q.credit_usage.is_none() {
                last.credit_usage = None;
            }
            if !last.valid(now) {
                last.windows.clear();
                last.credit_usage = None;
            }
            let live_wallet = wallet.filter(|_| active);
            let wallet_only = live_wallet.is_some() && last.windows.is_empty();
            let credit_usage = match id {
                "minimax" => live_wallet
                    .map(|mut value| {
                        if !wallet_only {
                            value.checked_at = Some(at);
                        }
                        value
                    })
                    .or(last.credit_usage),
                "codex" => last.credit_usage,
                _ => None,
            };
            entry.masked_name = entry.masked_name.take().filter(|name| safe_mask(name));
            q.accounts.push(Account {
                id,
                number,
                masked_name: entry.masked_name.clone(),
                multiple,
                current: active,
                cached: !active || (!live && !wallet_only),
                checked: if wallet_only { at } else { last.checked },
                plan: last.plan.clone(),
                // Only a confirmed current membership can supply an expiry.
                // Never inherit an older login's term from cached windows.
                expires_at: q
                    .installed
                    .iter()
                    .flatten()
                    .find(|a| active && a.id == id)
                    .and_then(|a| a.expires_at),
                region: last.region.clone(),
                windows: last.windows.clone(),
                credit_usage,
                key: entry.key.clone(),
            });
            // Counters without a reset deadline are valid only in a live response.
            last.credit_usage = last.credit_usage.and_then(CreditUsage::historical);
        }
    }
}
