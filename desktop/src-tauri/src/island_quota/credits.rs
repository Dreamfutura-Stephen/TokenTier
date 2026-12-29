// Wallet balance and the personal spending limit are independent measurements.
// In particular, neither the weekly allowance nor a wallet drop proves spending.
use super::accounts::Account;
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Clone, Copy, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(super) struct CreditUsage {
    #[serde(skip_serializing_if = "Option::is_none")]
    used: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    limit: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) resets_at: Option<u64>,
    #[serde(skip_deserializing, skip_serializing_if = "Option::is_none")]
    balance: Option<f64>,
    // A grant set is comparable only in memory, never across a restart.
    #[serde(skip)]
    grant_set: Option<u64>,
    #[serde(skip_deserializing, skip_serializing_if = "Option::is_none")]
    active_grant_used: Option<f64>,
    #[serde(skip_deserializing, skip_serializing_if = "Option::is_none")]
    grant_expires_at: Option<u64>,
    #[serde(skip_deserializing, skip_serializing_if = "Option::is_none")]
    balance_change: Option<f64>,
    #[serde(skip_deserializing, skip_serializing_if = "Option::is_none")]
    changed_at: Option<u64>,
    // A live wallet can arrive even if the window endpoint times out.
    #[serde(skip_deserializing, skip_serializing_if = "Option::is_none")]
    pub(super) checked_at: Option<u64>,
    #[serde(skip_deserializing, skip_serializing_if = "Option::is_none")]
    week: Option<Week>,
}

fn amount(value: f64) -> bool {
    (0.0..=9_007_199_254_740_991.0).contains(&value)
}

fn decimal(value: &Value) -> Option<f64> {
    let raw = value.as_str()?;
    let (whole, fraction) = raw.split_once('.').unwrap_or((raw, "0"));
    let digits = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    if raw.len() > 48 || !digits(whole) || !digits(fraction) {
        return None;
    }
    raw.parse().ok().filter(|&n| amount(n))
}

impl CreditUsage {
    pub(super) fn wallet(value: &Value) -> Option<Self> {
        Some(Self {
            balance: Some(value.as_f64().filter(|&n| amount(n))?),
            ..Self::default()
        })
    }

    pub(super) fn minimax(data: &Value, now: u64) -> Option<Self> {
        let mut wallet = Self::wallet(&data["balance"])?;
        if let (Some(used), Some(end)) = (
            data["activeGrantUsed"].as_f64().filter(|&n| amount(n)),
            data["grantExpiresAt"]
                .as_u64()
                .filter(|&t| t > now && t <= 253_402_300_799),
        ) {
            wallet.grant_set = data["grantSet"]
                .as_str()
                .filter(|s| s.len() == 16)
                .and_then(|s| u64::from_str_radix(s, 16).ok());
            wallet.active_grant_used = Some(used);
            wallet.grant_expires_at = Some(end);
        }
        Some(wallet)
    }

    pub(super) fn valid(&self, now: u64) -> bool {
        (self.used.is_some() || self.limit.is_some() || self.balance.is_some())
            && self.used.is_none_or(amount)
            && self.limit.is_none_or(amount)
            && self.balance.is_none_or(amount)
            && self
                .resets_at
                .is_none_or(|at| at > now && at <= 253_402_300_799)
    }

    pub(super) fn parse(limits: &Value, now: u64) -> Option<Self> {
        let wallet = &limits["credits"];
        let mut result = Self::default();
        if wallet["unlimited"] == false && wallet["hasCredits"].is_boolean() {
            result.balance = decimal(&wallet["balance"]);
        }
        let cap = &limits["individualLimit"];
        // Older app-server schemas omit the credits unit. Never treat USD as credits.
        let reset = cap.get("resetsAt");
        if cap.get("unit").is_none_or(|u| u == "credit")
            && reset.is_none_or(|v| v.as_u64().is_some_and(|t| t > now && t <= 253_402_300_799))
        {
            result.used = decimal(&cap["used"]);
            result.limit = decimal(&cap["limit"]);
            if result.used.is_some() || result.limit.is_some() {
                result.resets_at = reset.and_then(Value::as_u64);
            }
        }
        result.valid(now).then_some(result)
    }

    // Only a numbered login's bounded counter can survive a restart or account switch.
    pub(super) fn historical(self) -> Option<Self> {
        self.resets_at.map(|_| Self {
            balance: None,
            grant_set: None,
            active_grant_used: None,
            grant_expires_at: None,
            balance_change: None,
            changed_at: None,
            checked_at: None,
            week: None,
            ..self
        })
    }

    fn compare(&mut self, old: Self, at: u64) {
        let (Some(latest), Some(previous)) = (self.balance, old.balance) else {
            return;
        };
        let delta = rounded(latest - previous);
        if delta != 0.0 {
            self.balance_change = Some(delta);
            self.changed_at = Some(at);
        } else if old.changed_at.is_some_and(|t| t <= at && at - t < 86400) {
            self.balance_change = old.balance_change;
            self.changed_at = old.changed_at;
        }
    }
}

// Persist debits only, inside the numbered account's existing quota cache.
// A wallet amount or a cached reading is never a baseline after restart.
const DAY: u64 = 86_400;

#[derive(Clone, Copy, Default, Serialize)]
struct Week {
    daily: [f64; 7],
    estimated: bool,
}

#[derive(Serialize, Deserialize)]
pub(super) struct Debit {
    at: u64,
    amount: f64,
    estimated: bool,
}

fn rounded(n: f64) -> f64 {
    (n * 1e8).round() / 1e8
}

impl CreditUsage {
    fn observe(&mut self, old: Self, at: u64) -> Option<Debit> {
        self.compare(old, at);
        // Wallet snapshots can briefly report zero. Only the provider's
        // usage counter can confirm a debit within the same billing cycle.
        if old.resets_at != self.resets_at {
            return None;
        }
        let amount = match (self.used, old.used) {
            (Some(current), Some(previous)) => rounded(current - previous),
            (None, None)
                if self.grant_set.is_some()
                    && self.grant_set == old.grant_set
                    && self.grant_expires_at == old.grant_expires_at
                    && self.grant_expires_at? > at =>
            {
                rounded(self.active_grant_used? - old.active_grant_used?)
            }
            _ => return None,
        };
        (amount > 0.0).then_some(Debit {
            at,
            amount,
            estimated: false,
        })
    }
}

fn live(account: &Account) -> Option<(CreditUsage, u64)> {
    let usage = account.credit_usage?;
    if !account.current || (account.cached && usage.checked_at.is_none()) {
        return None;
    }
    Some((usage, usage.checked_at.unwrap_or(account.checked)))
}

pub(super) fn update(
    history: &mut Vec<Debit>,
    account: &mut Account,
    previous: &[Account],
    now: u64,
) {
    history.retain(|d| {
        !d.estimated
            && d.at > 0
            && d.at <= now
            && now - d.at < 7 * DAY
            && amount(d.amount)
            && d.amount > 0.
    });
    let prior = previous
        .iter()
        .find(|other| {
            other.id == account.id && other.key == account.key && other.region == account.region
        })
        .and_then(live);
    if let (Some((old, before)), Some((mut reading, at))) = (prior, live(account)) {
        if before > 0 && before < at && at <= now && at - before <= 300 && now - at <= 240 {
            if let Some(debit) = reading.observe(old, at) {
                if history.last().is_none_or(|last| last.at < at) {
                    history.push(debit);
                }
            }
            account.credit_usage = Some(reading);
        }
    }
    if history.is_empty() {
        return;
    }
    let mut week = Week::default();
    for d in history {
        let index = 6 - ((now - d.at) / DAY) as usize;
        week.daily[index] = rounded(week.daily[index] + d.amount);
    }
    account.credit_usage.get_or_insert_default().week = Some(week);
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn spend_counter_wallet_and_limit_have_distinct_units_and_lifetimes() {
        let check = |unit, reset| {
            json!(CreditUsage::parse(
                &json!({
                    "individualLimit":{"used":"0.25","limit":"500","unit":unit,"resetsAt":reset},
                    "credits":{"balance":"0","hasCredits":false,"unlimited":false}
                }),
                100
            ))
        };
        assert_eq!(
            check("credit", 400),
            json!({"used":0.25,"limit":500.0,"resetsAt":400,"balance":0.0})
        );
        assert_eq!(check("usd", 400), json!({"balance":0.0}));
        assert_eq!(check("credit", 100), json!({"balance":0.0}));
        for invalid in [
            json!("-12"),
            json!("3 USD"),
            json!(true),
            json!("00.1.2"),
            json!("3e4"),
            json!(""),
            json!("9007199254740992"),
        ] {
            assert!(CreditUsage::parse(
                &json!({
                    "credits":{"balance":invalid,"hasCredits":true,"unlimited":false}
                }),
                100
            )
            .is_none());
        }
        assert!(CreditUsage::parse(
            &json!({
                "credits":{"balance":"500","hasCredits":true,"unlimited":true}
            }),
            100
        )
        .is_none());
    }

    #[test]
    fn only_increases_in_the_same_unexpired_grant_set_count() {
        let read =
            |used, balance, key| {
                CreditUsage::minimax(&json!({
            "balance":balance, "activeGrantUsed":used, "grantSet":key, "grantExpiresAt":500
        }), 100).unwrap()
            };
        let key = "1234567890abcdef";
        let first = read(0., 800., key);
        assert!(json!(first).get("grantSet").is_none());
        assert!(read(0., 0., key).observe(first, 200).is_none());
        let mut next = read(3.25, 796.75, key);
        assert_eq!(next.observe(first, 200).unwrap().amount, 3.25);
        assert!(next.observe(next, 210).is_none());
        assert!(read(1., 799., key).observe(next, 220).is_none());
        assert!(read(12., 800., "abcdef1234567890")
            .observe(next, 230)
            .is_none());
        assert!(read(12., 800., "").observe(next, 240).is_none());
        assert!(read(12., 788., key).observe(next, 500).is_none());
    }

    #[test]
    fn a_counter_increase_takes_precedence_over_wallet_changes_and_skips_resets() {
        let counter = |used, balance, reset| CreditUsage {
            used: Some(used),
            balance: Some(balance),
            resets_at: Some(reset),
            ..Default::default()
        };
        let first = counter(8., 60., 1000);
        let mut second = counter(9.25, 20., 1000);
        let spent = second.observe(first, 100).unwrap();
        assert!(!spent.estimated);
        assert_eq!(spent.amount, 1.25);
        assert!(counter(9.25, 10., 1000).observe(second, 200).is_none());
        assert!(counter(1., 10., 1000).observe(second, 200).is_none());
        assert!(counter(10., 10., 2000).observe(second, 200).is_none());
        assert!(CreditUsage::wallet(&json!(1))
            .unwrap()
            .observe(second, 200)
            .is_none());
    }

    #[test]
    fn observed_changes_expire_and_never_become_a_spend_counter() {
        let wallet = |balance| CreditUsage::wallet(&json!(balance)).unwrap();
        let mut a = wallet(798.75);
        a.compare(wallet(800.), 100);
        assert_eq!(
            json!(a),
            json!({"balance":798.75,"balanceChange":-1.25,"changedAt":100})
        );
        let mut b = wallet(798.75);
        b.compare(a, 101);
        assert_eq!(json!(b), json!(a));
        let mut c = wallet(798.75);
        c.compare(b, 86500);
        assert_eq!(json!(c), json!({"balance":798.75}));
        let mut d = wallet(800.);
        d.compare(c, 86501);
        assert_eq!(d.balance_change, Some(1.25));
        assert!(d.historical().is_none());
    }
}
