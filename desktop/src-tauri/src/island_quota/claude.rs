//! Opt-in Claude Code status line. Only a normalized snapshot crosses processes.
//! https://code.claude.com/docs/en/statusline#rate-limit-usage
use super::{local::Agent, sources, Quota, Window};
use crate::usage_parser::{claude_plan, fingerprint};
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    fs::{self, File},
    io::{self, Read},
    path::{Path, PathBuf},
};

const SETTINGS: &str = "claude-quota-settings.json";
const SNAPSHOT: &str = "claude-quota.json";
const FLAG: &str = "--claude-quota-statusline";
const MAX_INPUT: u64 = 64 * 1024;
const MAX_SNAPSHOT: u64 = 4096;

fn path(name: &str) -> PathBuf {
    crate::get_config_path().with_file_name(name)
}

fn bounded<T: DeserializeOwned>(input: impl Read, limit: u64) -> Option<T> {
    let mut bytes = Vec::new();
    if input.take(limit + 1).read_to_end(&mut bytes).ok()? as u64 > limit {
        return None;
    }
    serde_json::from_slice(&bytes).ok()
}

fn read<T: DeserializeOwned>(file: &Path, limit: u64) -> Option<T> {
    if !file.symlink_metadata().ok()?.is_file() {
        return None;
    }
    bounded(File::open(file).ok()?, limit)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Global {
    oauth_account: Login,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Login {
    account_uuid: String,
    organization_uuid: String,
    has_available_subscription: Option<bool>,
    subscription_type: Option<String>,
    rate_limit_tier: Option<String>,
}

struct Profile {
    identity: u64,
    plan: Option<&'static str>,
}

impl Login {
    fn profile(self) -> Option<Profile> {
        let valid = |s: &str| {
            !s.is_empty()
                && s.len() <= 128
                && s.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"-_".contains(&b))
        };
        if self.has_available_subscription == Some(false)
            || !valid(&self.account_uuid)
            || !valid(&self.organization_uuid)
        {
            return None;
        }
        // Some releases store UUIDs but no tier in the public profile. Never
        // consult a credential store or guess a plan from a percentage.
        let plan = self
            .subscription_type
            .as_deref()
            .and_then(|tier| claude_plan(tier, self.rate_limit_tier.as_deref()));
        Some(Profile {
            identity: fingerprint(("claude", self.account_uuid, self.organization_uuid)),
            plan,
        })
    }
}

fn profile() -> Option<Profile> {
    let home = crate::home_dir_path().ok()?;
    let dir = std::env::var_os("CLAUDE_CONFIG_DIR")
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
        .unwrap_or_else(|| home.join(".claude"));
    if !dir.is_absolute() {
        return None;
    }
    let global = if dir == home.join(".claude") {
        home
    } else {
        dir
    }
    .join(".claude.json");
    read::<Global>(&global, 4 * 1024 * 1024)?
        .oauth_account
        .profile()
}

#[derive(Deserialize)]
struct Input {
    rate_limits: Limits,
    session_id: Option<String>,
    context_window: Option<Totals>,
}

#[derive(Deserialize)]
struct Totals {
    total_input_tokens: Option<u64>,
    total_output_tokens: Option<u64>,
}

#[derive(Deserialize)]
struct Limits {
    five_hour: Option<Value>,
    seven_day: Option<Value>,
}

fn valid_reset(minutes: u64, reset: u64, checked: u64) -> bool {
    matches!(minutes, 300 | 10080) && reset > checked && reset - checked <= minutes * 60 + 60
}

impl Input {
    fn windows(&self, at: u64) -> Vec<Window> {
        [
            (300, &self.rate_limits.five_hour),
            (10080, &self.rate_limits.seven_day),
        ]
        .into_iter()
        .filter_map(|(minutes, raw)| {
            let raw = raw.as_ref()?;
            let used = raw["used_percentage"].as_f64()?;
            let reset = raw["resets_at"].as_u64()?;
            if !(0.0..=100.0).contains(&used) || !valid_reset(minutes, reset, at) {
                return None;
            }
            // Do not turn 0.1% used into a false "fully replenished" event.
            Some(Window {
                minutes,
                remaining: 100 - used.ceil() as u64,
                reset: Some(reset),
            })
        })
        .collect()
    }

    fn stamp(&self, window: &Window) -> u64 {
        // UI events and refreshInterval redraw a previous API response. A
        // short, anonymous replay list also covers overlapping sessions.
        let totals = self
            .context_window
            .as_ref()
            .map(|t| (t.total_input_tokens, t.total_output_tokens));
        let raw = if window.minutes == 300 {
            &self.rate_limits.five_hour
        } else {
            &self.rate_limits.seven_day
        };
        let used = raw
            .as_ref()
            .and_then(|r| r["used_percentage"].as_f64())
            .map(f64::to_bits);
        fingerprint((&self.session_id, totals, window.minutes, used, window.reset))
    }
}

#[derive(Deserialize, Serialize)]
struct Snapshot {
    identity: u64,
    checked: u64,
    plan: Option<String>,
    windows: Vec<Window>,
    recent: Vec<u64>,
    sessions: Vec<(u64, u64)>,
}

impl Snapshot {
    fn capture(profile: &Profile, input: &Input, checked: u64, last: Option<Self>) -> Option<Self> {
        let windows = input.windows(checked);
        if checked == 0 || windows.is_empty() {
            return None;
        }
        // When a window expires Claude removes it, even while idle. Its
        // disappearance alone cannot make the other measurement fresh.
        let stamps: Vec<_> = windows.iter().map(|w| input.stamp(w)).collect();
        // A terminal can remain open while another terminal changes the
        // global login. Never reassign a known session to the new account.
        let session = fingerprint(input.session_id.as_deref().filter(|s| !s.is_empty())?);
        let (mut recent, mut sessions) = last.map(|s| (s.recent, s.sessions)).unwrap_or_default();
        if sessions
            .iter()
            .any(|&(id, owner)| id == session && owner != profile.identity)
        {
            return None;
        }
        if stamps.iter().all(|stamp| recent.contains(stamp)) {
            return None;
        }
        recent.retain(|stamp| !stamps.contains(stamp));
        recent.splice(0..0, stamps);
        recent.truncate(32);
        sessions.retain(|&(id, _)| id != session);
        sessions.insert(0, (session, profile.identity));
        sessions.truncate(32);
        Some(Self {
            identity: profile.identity,
            checked,
            plan: profile.plan.map(str::to_owned),
            windows,
            recent,
            sessions,
        })
    }

    fn apply(mut self, profile: &Profile, q: &mut Quota) {
        if self.identity != profile.identity
            || self.plan.as_deref() != profile.plan
            || self.checked == 0
            || self.checked > q.checked
            || !q.routes.iter().any(|r| {
                r.agent_type == "claude"
                    && r.provider == "anthropic"
                    && r.plan_label.is_none_or(|label| Some(label) == profile.plan)
                    && (r.plan_type == Some("subscription")
                        || (r.plan_type.is_none() && profile.plan.is_none()))
            })
        {
            return;
        }
        self.windows.retain(|w| {
            w.remaining <= 100
                && q.checked - self.checked < w.minutes.saturating_mul(60)
                && w.reset.is_some_and(|reset| {
                    reset > q.checked && valid_reset(w.minutes, reset, self.checked)
                })
        });
        if self.windows.is_empty()
            || self.windows.len() > 2
            || (self.windows.len() == 2 && self.windows[0].minutes == self.windows[1].minutes)
        {
            return;
        }
        q.identities.insert("claude", self.identity.into());
        let agents = q.installed.get_or_insert_with(Vec::new);
        let mut agent = Agent::new("claude", "Claude Code");
        agent.plan = self.plan;
        agent.checked = Some(self.checked);
        agent.cached = q.checked - self.checked > 240;
        agent.windows = self.windows;
        if let Some(slot) = agents.iter_mut().find(|a| a.id == "claude") {
            *slot = agent;
        } else {
            agents.push(agent);
        }
    }
}

pub(super) fn attach(q: &mut Quota) {
    if !sources::quota_allowed() {
        return;
    }
    if let Some(snapshot) = read::<Snapshot>(&path(SNAPSHOT), MAX_SNAPSHOT) {
        if let Some(profile) = profile() {
            snapshot.apply(&profile, q);
        }
    }
}

// Serialize independent CLI callbacks and consent revocation. Dropping the
// file also releases the lock if Claude cancels a superseded callback.
fn lock() -> Option<File> {
    let file = File::options()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(path("claude-quota.lock"))
        .ok()?;
    file.lock().ok()?;
    Some(file)
}

pub(super) fn clear() {
    let _lock = lock();
    for name in [SNAPSHOT, SETTINGS] {
        let _ = fs::remove_file(path(name));
    }
}

fn record(input: Input) -> Option<String> {
    let _lock = lock()?;
    if !sources::quota_allowed() {
        return None;
    }
    let at = super::now();
    let profile = profile()?;
    let file = path(SNAPSHOT);
    let last = read(&file, MAX_SNAPSHOT);
    if let Some(new) = Snapshot::capture(&profile, &input, at, last) {
        let bytes = serde_json::to_vec(&new).ok()?;
        crate::atomic_write_with_rollback(&file, &bytes, None).ok()?;
    }
    let text = input
        .windows(at)
        .iter()
        .map(|w| {
            let period = if w.minutes == 300 { "5h" } else { "7d" };
            format!("{period} {}%", w.remaining)
        })
        .collect::<Vec<_>>()
        .join(" · ");
    (!text.is_empty()).then(|| format!("Claude · {text} left"))
}

/// This subprocess runs before Tauri starts, with Claude Code JSON on stdin.
pub(crate) fn statusline() {
    if !sources::quota_allowed() {
        return;
    }
    if let Some(text) = bounded(io::stdin().lock(), MAX_INPUT).and_then(record) {
        println!("{text}");
    }
}

fn commands(executable: &Path, settings: &Path, windows: bool) -> Option<(Value, String)> {
    fn clean(path: &Path) -> Option<&str> {
        let s = path.to_str()?;
        (!s.is_empty() && !s.chars().any(char::is_control)).then_some(s)
    }
    let exe = clean(executable)?;
    let file = clean(settings)?;
    let shell = |s: &str| format!("'{}'", s.replace('\'', "'\\''"));
    let ps = |s: &str| format!("'{}'", s.replace('\'', "''"));
    let (callback, argument) = if windows {
        // Claude runs this under Git Bash or PowerShell. Keep the outer
        // double-quoted script free of expansions in either shell.
        let exe = exe.strip_prefix(r"\\?\").unwrap_or(exe).replace('\\', "/");
        if exe.contains(['$', '"', '\u{60}'])
            || [exe.as_str(), file]
                .iter()
                .any(|s| s.contains(['\u{2018}', '\u{2019}', '\u{201c}', '\u{201d}']))
        {
            return None;
        }
        (format!("powershell.exe -NoProfile -NonInteractive -Command \"[Console]::In.ReadToEnd() | & {} {FLAG}\"", ps(&exe)), ps(file))
    } else {
        (format!("{} {FLAG}", shell(exe)), shell(file))
    };
    Some((
        json!({"statusLine":{"type":"command","command":callback}}),
        format!("claude --settings {argument}"),
    ))
}

/// Write only TokenTier's session override, never edit ~/.claude/settings.json.
#[tauri::command]
pub(crate) fn claude_quota_command() -> Result<String, String> {
    if !sources::quota_allowed() {
        return Err("disabled".into());
    }
    let _lock = lock().ok_or("storage")?;
    if !sources::quota_allowed() {
        return Err("disabled".into());
    }
    let exe = std::env::current_exe().map_err(|_| "executable")?;
    let file = path(SETTINGS);
    if !exe.is_absolute() || !file.is_absolute() {
        return Err("path".into());
    }
    let (settings, command) = commands(&exe, &file, cfg!(windows)).ok_or("path")?;
    crate::atomic_write_with_rollback(
        &file,
        &serde_json::to_vec(&settings).map_err(|_| "settings")?,
        None,
    )
    .map_err(|_| "storage")?;
    Ok(command)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{island_quota::cache::Cache, local_channels::LocalChannel};

    fn profile_for(org: &str) -> Profile {
        serde_json::from_value::<Global>(json!({"oauthAccount": {
            "accountUuid": "private-user", "organizationUuid": org,
            "emailAddress":"hidden@example.com", "subscriptionType":"max",
            "rateLimitTier":"default_claude_max_5x"
        }}))
        .unwrap()
        .oauth_account
        .profile()
        .unwrap()
    }

    fn payload() -> Input {
        serde_json::from_value(json!({
            "session_id": "private-session", "transcript_path": "/private/transcript",
            "context_window":{"total_output_tokens":1234},
            "rate_limits":{
                "five_hour":{"used_percentage":0.1,"resets_at":800},
                "seven_day":{"used_percentage":100,"resets_at":10000},
                "spend_limit":{"limit_usd":123.45,"resets_at":20000}
            }
        }))
        .unwrap()
    }

    fn poll(checked: u64) -> Quota {
        Quota {
            checked,
            routes: vec![LocalChannel {
                agent_type: "claude",
                provider: "anthropic".into(),
                plan_type: Some("subscription"),
                plan_label: Some("Claude Max 5x"),
                since: None,
            }],
            ..Default::default()
        }
    }

    #[test]
    fn accepts_only_bounded_valid_independent_windows() {
        assert!(bounded::<Input>(&b"{}"[..], MAX_INPUT).is_none());
        let raw = br#"{"rate_limits":{"spend_limit":{"used_percentage":2,"resets_at":900}}}"#;
        assert!(bounded::<Input>(&raw[..], raw.len() as u64 - 1).is_none());
        assert!(bounded::<Input>(&raw[..], MAX_INPUT)
            .unwrap()
            .windows(100)
            .is_empty());
        let mut input = payload();
        let windows = input.windows(100);
        assert_eq!((windows[0].minutes, windows[0].remaining), (300, 99));
        assert_eq!((windows[1].minutes, windows[1].remaining), (10080, 0));
        for invalid in [
            json!({"used_percentage": -1, "resets_at": 500}),
            json!({"used_percentage": 101, "resets_at": 500}),
            json!({"used_percentage": "50", "resets_at": 500}),
            json!({"used_percentage": 25, "resets_at": 100}),
            json!({"used_percentage": 25, "resets_at": 1700000000000u64}),
            json!({"used_percentage": 25, "resets_at": 100.1}),
            Value::Null,
        ] {
            input.rate_limits.five_hour = Some(invalid);
            let windows = input.windows(100);
            assert_eq!(windows.len(), 1);
            assert_eq!(windows[0].minutes, 10080);
        }
        input.rate_limits.seven_day = None;
        input.rate_limits.five_hour = Some(json!({"used_percentage":0, "resets_at":999}));
        assert_eq!(input.windows(100)[0].remaining, 100);
    }

    #[test]
    fn profile_requires_scoped_identity_but_does_not_infer_a_tier() {
        let mut raw = json!({"accountUuid":"user", "organizationUuid":"org"});
        let parse = |data| {
            serde_json::from_value::<Login>(data)
                .ok()
                .and_then(Login::profile)
        };
        assert!(parse(raw.clone()).unwrap().plan.is_none());
        raw["hasAvailableSubscription"] = json!(false);
        assert!(parse(raw.clone()).is_none());
        raw["hasAvailableSubscription"] = json!(true);
        raw["organizationUuid"] = json!("");
        assert!(parse(raw).is_none());
        assert!(parse(json!({"emailAddress":"a@b.com"})).is_none());
        assert_ne!(profile_for("org1").identity, profile_for("org2").identity);
    }

    #[test]
    fn redraws_cannot_refresh_or_reassign_an_old_response() {
        let p = profile_for("first");
        let input = payload();
        let first = || Snapshot::capture(&p, &input, 100, None).unwrap();
        let encoded = serde_json::to_string(&first()).unwrap();
        for text in [
            "private",
            "first",
            "hidden",
            "transcript",
            "123.45",
            "total_output_tokens",
        ] {
            assert!(!encoded.contains(text));
        }
        assert!(Snapshot::capture(&p, &input, 500, Some(first())).is_none());
        let mut idle = payload();
        idle.rate_limits.five_hour = None;
        assert!(Snapshot::capture(&p, &idle, 801, Some(first())).is_none());
        let other = profile_for("second");
        assert!(Snapshot::capture(&other, &input, 500, Some(first())).is_none());
        let mut next = payload();
        next.context_window.as_mut().unwrap().total_output_tokens = Some(1235);
        assert!(Snapshot::capture(&other, &next, 550, Some(first())).is_none());
        let mut other_input = payload();
        other_input.session_id = Some("other-session".into());
        let switched = Snapshot::capture(&other, &other_input, 550, Some(first())).unwrap();
        assert!(Snapshot::capture(&other, &next, 555, Some(switched)).is_none());
        let updated = Snapshot::capture(&p, &next, 550, Some(first())).unwrap();
        assert_eq!(updated.checked, 550);
        assert!(Snapshot::capture(&p, &input, 600, Some(updated)).is_none());
    }

    #[test]
    fn preserves_original_check_time_and_only_caches_unexpired_matching_accounts() {
        let p = profile_for("first");
        let mut cache = Cache::default();
        let mut sample = |now, profile: &Profile, provider: &str| {
            let mut q = poll(now);
            q.routes[0].provider = provider.into();
            Snapshot::capture(&p, &payload(), 100, None)
                .unwrap()
                .apply(profile, &mut q);
            cache.merge(&mut q, now);
            q
        };
        let fresh = sample(340, &p, "anthropic");
        let row = &fresh.accounts[0];
        assert!(row.current && !row.cached);
        assert_eq!(row.plan.as_deref(), Some("Claude Max 5x"));
        assert_eq!(row.checked, 100);
        let cached = sample(341, &p, "anthropic");
        let row = &cached.accounts[0];
        assert!(row.current && row.cached);
        assert_eq!(row.checked, 100);
        let installed = &cached.installed.as_ref().unwrap()[0];
        assert!(installed.cached);
        assert_eq!(installed.checked, Some(100));
        let one_left = sample(800, &p, "anthropic");
        assert_eq!(one_left.accounts[0].windows.len(), 1);
        assert_eq!(one_left.accounts[0].windows[0].minutes, 10080);
        let mut changed = profile_for("first");
        changed.plan = Some("Claude Pro");
        for q in [
            sample(801, &p, "custom"),
            sample(802, &profile_for("second"), "anthropic"),
            sample(803, &changed, "anthropic"),
            sample(10000, &p, "anthropic"),
        ] {
            assert!(q.identities.is_empty());
            assert!(q.accounts.iter().all(|a| a.cached && !a.current));
        }
    }

    #[test]
    fn rejects_future_duplicate_and_non_subscription_snapshots() {
        let p = profile_for("first");
        let data = || Snapshot::capture(&p, &payload(), 100, None).unwrap();
        let mut future = poll(99);
        data().apply(&p, &mut future);
        assert!(future.identities.is_empty());
        let mut duplicate = data();
        duplicate.windows[1].minutes = 300;
        let mut q = poll(130);
        duplicate.apply(&p, &mut q);
        assert!(q.identities.is_empty());
        q.routes[0].plan_type = Some("api");
        data().apply(&p, &mut q);
        assert!(q.identities.is_empty());
    }

    #[test]
    fn command_only_sets_statusline_and_quotes_both_paths() {
        let (settings, command) = commands(
            Path::new("/Applications/A B's/app"),
            Path::new("/home/A B's/$test.json"),
            false,
        )
        .unwrap();
        assert_eq!(
            settings,
            json!({"statusLine":{"type":"command",
            "command":r"'/Applications/A B'\''s/app' --claude-quota-statusline"}})
        );
        assert_eq!(command, r"claude --settings '/home/A B'\''s/$test.json'");
        let (settings, command) = commands(
            Path::new(r"\\?\C:\Program Files\A's\app.exe"),
            Path::new(r"C:\A B's\$test.json"),
            true,
        )
        .unwrap();
        assert_eq!(command, r"claude --settings 'C:\A B''s\$test.json'");
        assert!(settings["statusLine"]["command"]
            .as_str()
            .unwrap()
            .contains("'C:/Program Files/A''s/app.exe' --claude-quota-statusline"));
        assert!(commands(Path::new("/a\nb"), Path::new("file"), false).is_none());
        assert!(commands(Path::new(r"C:\$foo.exe"), Path::new("file"), true).is_none());
    }
}
