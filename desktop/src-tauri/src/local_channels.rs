//! Current local routing hints. Never persist configuration contents or return endpoints.
use serde::{de::IgnoredAny, Deserialize, Serialize};
use std::{
    fs::File,
    io::Read,
    path::{Path, PathBuf},
    time::UNIX_EPOCH,
};
use toml_edit::{DocumentMut, Item};

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalChannel {
    pub agent_type: &'static str,
    pub provider: String,
    pub plan_type: Option<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub plan_label: Option<&'static str>,
    pub since: Option<u64>,
}

pub(crate) fn read_config<T>(path: &Path, parse: impl FnOnce(&str) -> Option<T>) -> Option<(T, Option<u64>)> {
    const MAX: u64 = 4 * 1024 * 1024;
    if !path.symlink_metadata().ok()?.is_file() {
        return None;
    }
    let file = File::open(path).ok()?;
    let meta = file.metadata().ok()?;
    let since = meta
        .modified()
        .ok()?
        .duration_since(UNIX_EPOCH)
        .ok()?
        .as_secs();
    let mut data = String::new();
    if file.take(MAX + 1).read_to_string(&mut data).ok()? as u64 > MAX {
        return None;
    }
    Some((parse(&data)?, Some(since)))
}

fn codex(path: &Path) -> Option<LocalChannel> {
    let (doc, since) = read_config(path, |data| data.parse::<DocumentMut>().ok())?;
    let profile = match doc.get("profile") {
        Some(name) => Some(doc.get("profiles")?.get(name.as_str()?)?),
        None => None,
    };
    let field = |key: &str| profile.and_then(|p| p.get(key)).or_else(|| doc.get(key));
    let provider = match field("model_provider") {
        Some(value) => value.as_str()?,
        None => "openai",
    };
    // A provider identifier may be user-defined. Do not export URLs or free text.
    if provider.is_empty()
        || provider.len() > 64
        || provider.starts_with("sk-")
        || !provider
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
    {
        return None;
    }
    let custom = doc.get("model_providers").and_then(|p| p.get(provider));
    let plan_type = match provider {
        "ollama" | "lmstudio" | "ollama-chat" if custom.is_none() => Some("local"),
        "openai" if custom.is_none() && field("openai_base_url").is_none() => {
            match field("forced_login_method").and_then(Item::as_str) {
                Some("api") => Some("api"),
                Some("chatgpt") => Some("subscription"),
                _ => None,
            }
        }
        _ if custom.is_some_and(|p| {
            p.get("env_key").is_some()
                && p.get("requires_openai_auth").and_then(Item::as_bool) != Some(true)
        }) =>
        {
            Some("api")
        }
        _ => None,
    };
    Some(LocalChannel {
        agent_type: "codex",
        provider: provider.to_owned(),
        plan_type,
        plan_label: None,
        since,
    })
}

// Deserialize only routing flags. Presence-only markers never retain a key value.
#[derive(Default, Deserialize)]
#[serde(default, rename_all = "SCREAMING_SNAKE_CASE")]
struct Routes {
    anthropic_base_url: Option<IgnoredAny>,
    anthropic_api_key: Option<IgnoredAny>,
    anthropic_auth_token: Option<IgnoredAny>,
    claude_code_use_bedrock: Option<String>,
    claude_code_use_vertex: Option<String>,
    claude_code_use_foundry: Option<String>,
}

#[derive(Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Settings {
    env: Routes,
    force_login_method: Option<String>,
    api_key_helper: Option<IgnoredAny>,
}

#[derive(Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Account {
    has_available_subscription: Option<bool>,
    subscription_type: Option<String>,
    rate_limit_tier: Option<String>,
}

#[derive(Default, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Global {
    custom_base_url: Option<IgnoredAny>,
    primary_api_key: Option<IgnoredAny>,
    oauth_account: Option<Account>,
}

fn claude(settings: &Path, global: &Path) -> Option<LocalChannel> {
    let (settings, modified) =
        match read_config(settings, |s| serde_json::from_str::<Settings>(s).ok()) {
            Some(value) => value,
            None if settings.try_exists().ok()? => return None,
            None => (Settings::default(), None),
        };
    let (global, global_time) =
        read_config(global, |s| serde_json::from_str::<Global>(s).ok()).unwrap_or_default();
    if modified.is_none() && global_time.is_none() {
        return None;
    }
    let env = settings.env;
    let account = global
        .oauth_account
        .as_ref()
        .filter(|account| account.has_available_subscription != Some(false));
    let subscription = account.and_then(|account| {
        crate::usage_parser::claude_plan(
            account.subscription_type.as_deref()?,
            account.rate_limit_tier.as_deref(),
        )
    });
    let mut routes = [
        ("bedrock", env.claude_code_use_bedrock),
        ("vertex", env.claude_code_use_vertex),
        ("foundry", env.claude_code_use_foundry),
    ]
    .into_iter()
    .filter(|(_, value)| matches!(value.as_deref(), Some("1" | "true")));
    let (provider, plan_type, since) = if let Some((provider, _)) = routes.next() {
        if routes.next().is_some() {
            return None;
        }
        (provider, Some("api"), modified)
    } else if env.anthropic_base_url.is_some() || global.custom_base_url.is_some() {
        let api = env.anthropic_api_key.is_some()
            || settings.api_key_helper.is_some()
            || global.primary_api_key.is_some()
            || settings.force_login_method.as_deref() == Some("console");
        ("custom", api.then_some("api"), modified.max(global_time))
    } else if env.anthropic_api_key.is_some() || settings.api_key_helper.is_some() {
        ("anthropic", Some("api"), modified)
    } else if env.anthropic_auth_token.is_some() {
        ("anthropic", None, modified)
    } else {
        let plan = match settings.force_login_method.as_deref() {
            Some("console") => Some("api"),
            Some("claudeai") => Some("subscription"),
            None if global.primary_api_key.is_some() => None,
            None if subscription.is_some()
                || account
                    .is_some_and(|account| account.has_available_subscription == Some(true)) =>
            {
                Some("subscription")
            }
            _ => None,
        };
        ("anthropic", plan, modified.max(global_time))
    };
    Some(LocalChannel {
        agent_type: "claude",
        provider: provider.to_owned(),
        plan_type,
        plan_label: subscription
            .filter(|_| provider == "anthropic" && plan_type == Some("subscription")),
        since,
    })
}

pub fn detect() -> Vec<LocalChannel> {
    if !crate::local_usage::sources::quota_allowed() { return Vec::new(); }
    let Ok(home) = crate::home_dir_path() else {
        return Vec::new();
    };
    let configured = |key: &str| {
        std::env::var_os(key)
            .filter(|v| !v.is_empty())
            .map(PathBuf::from)
    };
    let codex_dir = configured("CODEX_HOME").unwrap_or_else(|| home.join(".codex"));
    let claude_dir = configured("CLAUDE_CONFIG_DIR").unwrap_or_else(|| home.join(".claude"));
    let global = if claude_dir == home.join(".claude") {
        home.join(".claude.json")
    } else {
        claude_dir.join(".claude.json")
    };
    [
        codex(&codex_dir.join("config.toml")),
        claude(&claude_dir.join("settings.json"), &global),
    ]
    .into_iter()
    .flatten()
    .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    #[test]
    fn detects_only_explicit_routes_and_outputs_no_config_values() {
        let dir = std::env::temp_dir().join(format!(
            "tt-channel-test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir(&dir).unwrap();
        let config = dir.join("config.toml");
        fs::write(&config, "model = 'example'").unwrap();
        assert_eq!(codex(&config).unwrap().plan_type, None);
        fs::write(&config, "forced_login_method = 'chatgpt'").unwrap();
        assert_eq!(codex(&config).unwrap().plan_type, Some("subscription"));
        fs::write(&config, "profile='work'\n[profiles.work]\nmodel_provider='proxy'\n[model_providers.proxy]\nenv_key='TEST_ONLY'\nbase_url='https://example.invalid'").unwrap();
        let row = codex(&config).unwrap();
        assert_eq!(row.provider, "proxy");
        assert_eq!(row.plan_type, Some("api"));
        assert!(row.since.is_some());
        let serialized = serde_json::to_string(&row).unwrap();
        assert!(!serialized.contains("TEST_ONLY") && !serialized.contains("example.invalid"));
        fs::write(
            &config,
            "model_provider='proxy'\n[model_providers.proxy]\nbase_url='https://example.invalid'",
        )
        .unwrap();
        assert_eq!(codex(&config).unwrap().plan_type, None);
        fs::write(&config, "model_provider='https://example.invalid'").unwrap();
        assert!(codex(&config).is_none());

        let settings = dir.join("settings.json");
        let global = dir.join("global.json");
        assert!(claude(&settings, &global).is_none());
        fs::write(
            &global,
            r#"{"oauthAccount":{"hasAvailableSubscription":true}}"#,
        )
        .unwrap();
        assert_eq!(
            claude(&settings, &global).unwrap().plan_type,
            Some("subscription")
        );
        assert_eq!(claude(&settings, &global).unwrap().plan_label, None);
        fs::write(
            &global,
            r#"{"oauthAccount":{"hasAvailableSubscription":false,"subscriptionType":"pro"}}"#,
        )
        .unwrap();
        assert_eq!(claude(&settings, &global).unwrap().plan_label, None);
        assert_eq!(claude(&settings, &global).unwrap().plan_type, None);
        fs::write(&global, r#"{"oauthAccount":{"subscriptionType":"ultra"}}"#).unwrap();
        let channel = claude(&settings, &global).unwrap();
        assert_eq!(channel.plan_type, Some("subscription"));
        assert_eq!(
            serde_json::to_value(channel).unwrap()["planLabel"],
            "Claude Ultra"
        );
        fs::write(&global, r#"{"oauthAccount":{"subscriptionType":"max","rateLimitTier":"default_claude_max_5x"}}"#).unwrap();
        assert_eq!(
            claude(&settings, &global).unwrap().plan_label,
            Some("Claude Max 5x")
        );
        fs::write(&settings, r#"{"forceLoginMethod":"console"}"#).unwrap();
        assert_eq!(claude(&settings, &global).unwrap().plan_label, None);
        fs::write(
            &settings,
            r#"{"env":{"ANTHROPIC_BASE_URL":"https://example.invalid"}}"#,
        )
        .unwrap();
        assert_eq!(claude(&settings, &global).unwrap().plan_type, None);
        assert_eq!(claude(&settings, &global).unwrap().plan_label, None);
        fs::write(&settings, "{}").unwrap();
        fs::write(&global, r#"{"customBaseUrl":"https://example.invalid"}"#).unwrap();
        assert_eq!(claude(&settings, &global).unwrap().plan_type, None);
        fs::write(&settings, r#"{"env":{"ANTHROPIC_BASE_URL":"https://example.invalid","ANTHROPIC_API_KEY":"TEST_ONLY"}}"#).unwrap();
        let row = claude(&settings, &global).unwrap();
        assert_eq!(row.provider, "custom");
        assert_eq!(row.plan_type, Some("api"));
        let serialized = serde_json::to_string(&row).unwrap();
        assert!(!serialized.contains("TEST_ONLY") && !serialized.contains("example.invalid"));
        fs::write(&settings, "bad json").unwrap();
        assert!(claude(&settings, &global).is_none());
        fs::remove_dir_all(&dir).unwrap();
    }
}
