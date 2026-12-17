// Only existing channel IDs cross IPC. Linking updates TokenTier's own routes, never an agent's login.
use crate::{
    adapter_for, atomic_write_with_rollback, config_snapshot, get_config_path,
    safe_tool_model_for_adapter, unix_timestamp_string, Agent, AgentStrategy, AgentStrategyEntry,
    AgentToolAdapter, AppState, Channel,
};
use std::{collections::HashSet, path::Path};

// Empty legacy allow-lists predate the manual clients. Expanding one must not
// silently expose a new local route to a configured upstream account.
const LEGACY_TYPES: &[&str] = &[
    "cursor",
    "claudecode",
    "claudecode_desktop",
    "codex",
    "codex_desktop",
    "vscode",
    "opencode",
    "openclaw",
    "windsurf",
    "hermes_agent",
    "hermes_desktop",
];

impl Channel {
    pub(super) fn uses_legacy_agents(&self) -> bool {
        !self.explicit_agent_selection && self.agent_types.is_empty()
    }
}

// A backup may restore a route after its link was removed. Only match the
// channel's own credentials, leaving independent client configuration alone.
pub(super) fn unlinked(agent: &Agent, channels: &[Channel]) -> bool {
    channels.iter().any(|ch| {
        ch.explicit_agent_selection
            && ch.name == agent.provider
            && ch.base_url == agent.base_url
            && ch.api_key == agent.api_key
            && !ch.agent_types.contains(&agent.agent_type)
    })
}

pub(super) const MANUAL_CLIENTS: &[(&str, &str)] = &[
    ("workbuddy", "WorkBuddy"),
    ("codebuddy", "CodeBuddy CN"),
    ("qwen_code", "Qwen Code"),
    ("aider", "Aider"),
    ("cline_vscode", "Cline · VS Code"),
    ("continue_vscode", "Continue"),
    ("zed", "Zed"),
    ("cherry_studio", "Cherry Studio"),
];

pub(super) fn manual_adapters() -> impl Iterator<Item = AgentToolAdapter> {
    MANUAL_CLIENTS.iter().map(|&(key, name)| AgentToolAdapter {
        agent_type: key.into(),
        display_name: name.into(),
        protocols: vec!["openai-compatible".into()],
        supports_model_config: true,
        write_mode: "manual".into(),
        connection_mode: "proxy".into(),
        ..Default::default()
    })
}

pub(super) fn is_manual(key: &str) -> bool {
    MANUAL_CLIENTS.iter().any(|&(id, _)| id == key)
}

// Keep the exclusion list aligned with responsesOnly in providerCatalog.ts.
fn chat_model(model: &str) -> bool {
    !matches!(
        model.trim(),
        "" | "*"
            | "gpt-5.5-pro"
            | "gpt-5.4-pro"
            | "gpt-5.2-pro"
            | "gpt-5.3-codex"
            | "grok-4.20-multi-agent-0309"
    ) && !crate::media_usage::is_media_model(model.trim())
}

pub(super) struct ManualRoute<'a> {
    pub tool_model: &'a str,
    upstream: &'a str,
    agent: &'a Agent,
    priority: usize,
}

impl ManualRoute<'_> {
    pub fn candidate(self) -> Agent {
        let mut candidate = self.agent.clone();
        candidate.default_model = self.upstream.into();
        candidate.model_map.clear();
        candidate
            .model_map
            .insert(self.tool_model.into(), self.upstream.into());
        candidate
    }
}

// Match the same (channel ID, model) pairs as the editor. A restored or
// no-longer-synced Agent alone is never sufficient authorization.
pub(super) fn manual_routes<'a>(
    key: &str,
    channels: &'a [Channel],
    agents: &'a [Agent],
    strategies: &'a [AgentStrategy],
) -> (String, Vec<ManualRoute<'a>>) {
    let strategy = strategies.iter().find(|s| s.agent_type == key);
    let Some(adapter) = manual_adapters().find(|a| a.agent_type == key) else {
        return ("sequential".into(), Vec::new());
    };
    let mut ordered = Vec::new();
    for ch in channels {
        if !ch.agent_types.iter().any(|id| id == key)
            || !compatible(ch, &adapter)
            || channels
                .iter()
                .filter(|c| c.id == ch.id || c.name.trim() == ch.name.trim())
                .count()
                != 1
        {
            continue;
        }
        let Some(agent) = agents.iter().find(|a| {
            a.is_enabled
                && a.agent_type == key
                && a.provider == ch.name
                && crate::normalize_agent_route(&a.route_path) == key
                && a.api_key == ch.api_key
                && a.base_url == ch.base_url
        }) else {
            continue;
        };
        let mut seen = HashSet::new();
        for model in ch.models.iter().filter(|id| chat_model(id)) {
            let saved = strategy.and_then(|s| {
                s.entries
                    .iter()
                    .find(|e| e.channel_id == ch.id && e.model == *model)
            });
            if saved.is_some_and(|entry| !entry.enabled) {
                continue;
            }
            let tool_model = saved
                .map(|e| e.tool_model.trim())
                .filter(|v| !v.is_empty())
                .unwrap_or(model);
            if seen.insert((tool_model, model)) {
                ordered.push(ManualRoute {
                    agent,
                    tool_model,
                    upstream: model,
                    priority: saved.map_or(usize::MAX, |e| e.priority),
                });
            }
        }
    }
    ordered.sort_by_key(|route| route.priority);
    (
        strategy.map_or_else(|| "sequential".into(), |s| s.mode.clone()),
        ordered,
    )
}

pub(super) fn sync_channels(agents: &mut Vec<Agent>, channels: &[Channel]) {
    // Drop stale copies of credentials without deleting session history.
    for agent in agents
        .iter_mut()
        .filter(|a| is_manual(&a.agent_type) || unlinked(a, channels))
    {
        agent.is_enabled = false;
        agent.api_key.clear();
        agent.gateway_ok = false;
    }
    for ch in channels {
        if ch.status != "ACTIVE" || ch.api_key.is_empty() || ch.base_url.is_empty() {
            continue;
        }
        if ch.uses_legacy_agents() {
            for key in LEGACY_TYPES {
                sync_channel_agent(agents, ch, key);
            }
        } else {
            for key in &ch.agent_types {
                sync_channel_agent(agents, ch, key);
            }
        }
    }
}

pub(super) fn sync_channel_agent(agents: &mut Vec<Agent>, ch: &Channel, agent_type: &str) {
    let adapter = adapter_for(agent_type);
    if adapter
        .as_ref()
        .is_some_and(|a| a.write_mode == "manual" && !compatible(ch, a))
    {
        return;
    }
    let tool_model = |model: &str| {
        adapter.as_ref().map_or_else(
            || model.to_owned(),
            |adapter| safe_tool_model_for_adapter(adapter, model),
        )
    };
    let upstream = ch.models.first().map_or("gpt-4o", String::as_str);
    let default_model = tool_model(upstream);
    let mut model_map = std::collections::HashMap::new();
    for model in &ch.models {
        model_map
            .entry(tool_model(model))
            .or_insert_with(|| model.clone());
    }
    if model_map.is_empty() {
        model_map.insert(default_model.clone(), upstream.to_owned());
    }

    let idx = agents
        .iter()
        .position(|a| a.agent_type == agent_type && a.provider == ch.name)
        .unwrap_or_else(|| {
            agents.push(Agent {
                id: agents
                    .iter()
                    .map(|a| a.id)
                    .max()
                    .unwrap_or_default()
                    .saturating_add(1),
                name: format!("{}-{}", ch.name, agent_type),
                agent_type: agent_type.to_owned(),
                provider: ch.name.clone(),
                status: "Idle".to_owned(),
                gateway_ok: true,
                ..Default::default()
            });
            agents.len() - 1
        });
    let agent = &mut agents[idx];
    agent.base_url = ch.base_url.clone();
    agent.api_key = ch.api_key.clone();
    agent.default_model = default_model;
    agent.model_map = model_map;
    agent.is_enabled = true;
    if is_manual(agent_type) {
        agent.gateway_ok = true;
    }
    agent.route_path = format!("/v1/{agent_type}");
    agent.execution_policy = ch.execution_policy.clone();
}

fn compatible(channel: &Channel, adapter: &AgentToolAdapter) -> bool {
    if channel.status != "ACTIVE"
        || channel.name.trim().is_empty()
        || channel.api_key.trim().is_empty()
        || channel.models.is_empty()
        || channel.models.iter().any(|name| name.trim().is_empty())
        || channel.plan_type.as_deref() == Some("local")
        || channel.vendor_type == "Local"
    {
        return false;
    }
    let Ok(url) = reqwest::Url::parse(&channel.base_url) else {
        return false;
    };
    if !matches!(url.scheme(), "http" | "https") || !url.has_host() {
        return false;
    }
    if adapter.write_mode == "manual" {
        let host = url.host_str().unwrap_or("").trim_end_matches('.');
        if !channel.models.iter().any(|m| chat_model(m))
            || channel.api_key.trim() == "tokentier-local"
            || !url.username().is_empty()
            || url.password().is_some()
            || url.query().is_some()
            || url.fragment().is_some()
            || (url.port() == Some(18080)
                && (matches!(host, "localhost" | "[::1]" | "0.0.0.0") || host.starts_with("127.")))
        {
            return false;
        }
    }
    let path = url.path().trim_end_matches('/').to_ascii_lowercase();
    if channel.vendor_type == "Anthropic" || path.split('/').any(|part| part == "anthropic") {
        return adapter
            .protocols
            .iter()
            .any(|protocol| protocol == "anthropic");
    }
    (channel.vendor_type == "OpenAI"
        || (channel.vendor_type == "Google" && path.ends_with("/openai")))
        && adapter.protocols.iter().any(|protocol| {
            matches!(
                protocol.as_str(),
                "openai-compatible" | "openai-compatible-via-proxy"
            )
        })
}

fn append_models(
    strategy: &mut AgentStrategy,
    ch: &Channel,
    adapter: &AgentToolAdapter,
) -> Result<(), String> {
    let mut priority = strategy
        .entries
        .iter()
        .map(|entry| entry.priority)
        .max()
        .unwrap_or(0);
    for model in &ch.models {
        if adapter.write_mode == "manual" && !chat_model(model) {
            continue;
        }
        if strategy
            .entries
            .iter()
            .any(|entry| entry.channel_id == ch.id && entry.model == *model)
        {
            continue;
        }
        priority = priority.checked_add(1).ok_or("invalid_selection")?;
        strategy.entries.push(AgentStrategyEntry {
            channel_id: ch.id,
            channel_name: ch.name.clone(),
            model: model.clone(),
            tool_model: safe_tool_model_for_adapter(adapter, model),
            upstream_model: model.clone(),
            enabled: true,
            priority,
            weight: ch.weight.max(1),
        });
    }
    strategy.updated_at = unix_timestamp_string();
    Ok(())
}

fn link_at(
    state: &AppState,
    agent_type: &str,
    ids: &[usize],
    path: &Path,
) -> Result<Option<AgentStrategy>, String> {
    let adapter = adapter_for(agent_type).ok_or("invalid_selection")?;
    if ids.is_empty() || ids.iter().collect::<HashSet<_>>().len() != ids.len() {
        return Err("invalid_selection".into());
    }

    // Keep locks in proxy order. Only publish the staged change after the file is replaced.
    let mut channels = state.channels.lock().map_err(|_| "save_failed")?;
    let mut agents = state.agents.lock().map_err(|_| "save_failed")?;
    let mut strategies = state.agent_strategies.lock().map_err(|_| "save_failed")?;
    let mut next = config_snapshot(state, &channels, &agents, &strategies);
    let mut strategy = next
        .agent_strategies
        .iter_mut()
        .find(|s| s.agent_type == agent_type);
    let mut changed = false;
    for &id in ids {
        let ch = next
            .channels
            .iter_mut()
            .find(|ch| ch.id == id)
            .ok_or("invalid_selection")?;
        // Routes match on provider name, while strategies and billing use channel IDs.
        if channels
            .iter()
            .filter(|c| c.id == id || c.name.trim() == ch.name.trim())
            .count()
            != 1
        {
            return Err("invalid_selection".into());
        }
        if !compatible(ch, &adapter) {
            return Err("incompatible_channel".into());
        }
        if ch.uses_legacy_agents() {
            if adapter.write_mode != "manual" {
                continue;
            }
            ch.agent_types = LEGACY_TYPES.iter().map(|key| key.to_string()).collect();
        }
        if ch.agent_types.iter().any(|agent| agent == agent_type) {
            continue;
        }
        if let Some(saved) = strategy.as_deref_mut() {
            if saved
                .entries
                .iter()
                .any(|e| (e.channel_id == id) != (e.channel_name == ch.name))
            {
                return Err("invalid_selection".into());
            }
            append_models(saved, ch, &adapter)?;
        }
        ch.agent_types.push(agent_type.to_owned());
        sync_channel_agent(&mut next.agents, ch, agent_type);
        changed = true;
    }
    let result = strategy.cloned();
    if changed {
        let data = serde_json::to_vec_pretty(&next).map_err(|_| "save_failed")?;
        atomic_write_with_rollback(path, &data, None).map_err(|_| "save_failed")?;
        *channels = next.channels;
        *agents = next.agents;
        *strategies = next.agent_strategies;
    }
    Ok(result)
}

#[tauri::command]
pub fn link_agent_channels(
    state: tauri::State<AppState>,
    agent_type: String,
    channel_ids: Vec<usize>,
) -> Result<Option<AgentStrategy>, String> {
    link_at(&state, &agent_type, &channel_ids, &get_config_path())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{default_config, resolve_strategy_candidates, ConfigData};
    use std::fs;

    fn channel(id: usize) -> Channel {
        Channel {
            id,
            name: format!("Provider {id}"),
            api_key: "private-test-key".into(),
            base_url: "https://example.test/v1".into(),
            models: vec![format!("model-{id}")],
            agent_types: vec!["cursor".into()],
            explicit_agent_selection: false,
            ..default_config().channels.remove(0)
        }
    }

    fn fixture() -> AppState {
        let state = AppState::default();
        *state.channels.lock().unwrap() = vec![channel(1), channel(2)];
        *state.agents.lock().unwrap() = default_config().agents;
        state
    }

    fn path(name: &str) -> std::path::PathBuf {
        std::env::temp_dir().join(format!("tt-link-{}-{name}.json", std::process::id()))
    }

    #[test]
    fn empty_permissions_roundtrip_as_unassigned_without_changing_legacy_channels() {
        let mut data = serde_json::to_value(channel(1)).unwrap();
        data["agentTypes"] = serde_json::json!([]);
        data["explicitAgentSelection"] = true.into();
        let unassigned: Channel = serde_json::from_value(data.clone()).unwrap();
        let mut agents = vec![];
        sync_channels(&mut agents, std::slice::from_ref(&unassigned));
        assert!(agents.is_empty());
        assert_eq!(serde_json::to_value(unassigned).unwrap(), data);
        assert!(default_config().channels[0].explicit_agent_selection);

        data.as_object_mut()
            .unwrap()
            .remove("explicitAgentSelection");
        let legacy: Channel = serde_json::from_value(data).unwrap();
        sync_channels(&mut agents, &[legacy]);
        assert_eq!(agents.len(), LEGACY_TYPES.len());
        assert!(agents
            .iter()
            .all(|a| LEGACY_TYPES.contains(&a.agent_type.as_str())));
    }

    #[test]
    fn first_link_only_grants_the_selected_regular_or_manual_client() {
        let state = fixture();
        for ch in state.channels.lock().unwrap().iter_mut() {
            ch.agent_types.clear();
            ch.explicit_agent_selection = true;
        }
        let file = path("explicit");
        for (key, id) in [("codex", 1), ("workbuddy", 2)] {
            link_at(&state, key, &[id], &file).unwrap();
        }
        let saved: ConfigData = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
        fs::remove_file(file).unwrap();
        assert_eq!(saved.channels[0].agent_types, ["codex"]);
        assert_eq!(saved.channels[1].agent_types, ["workbuddy"]);
        let mut agents = vec![];
        sync_channels(&mut agents, &saved.channels);
        assert_eq!(agents.len(), 2);
        assert_eq!(agents[0].agent_type, "codex");
        assert_eq!(agents[1].agent_type, "workbuddy");
    }

    #[test]
    fn stale_routes_cannot_reuse_credentials_without_a_link() {
        let mut ch = channel(1);
        ch.explicit_agent_selection = true;
        let mut agents = vec![];
        sync_channels(&mut agents, std::slice::from_ref(&ch));
        assert_eq!(agents[0].agent_type, "cursor");
        ch.agent_types.clear();
        let channels = [ch];
        let (_, candidates) = resolve_strategy_candidates("cursor", &agents, &[], &channels);
        assert!(candidates.is_empty());
        sync_channels(&mut agents, &channels);
        assert!(!agents[0].is_enabled && agents[0].api_key.is_empty());
    }

    #[test]
    fn scoped_add_updates_saved_strategy_and_runtime_but_preserves_other_access() {
        let state = fixture();
        let file = path("batch");
        let target = "codex_desktop";
        let saved = AgentStrategyEntry {
            priority: 7,
            channel_id: 1,
            channel_name: "Provider 1".into(),
            model: "model-1".into(),
            tool_model: "old".into(),
            enabled: false,
            ..Default::default()
        };
        state.agent_strategies.lock().unwrap().push(AgentStrategy {
            agent_type: target.into(),
            mode: "fallback".into(),
            entries: vec![saved.clone()],
            ..Default::default()
        });
        let strategy = link_at(&state, target, &[1, 2], &file).unwrap().unwrap();
        assert_eq!(strategy.mode, "fallback");
        assert_eq!(strategy.entries.len(), 2);
        assert_eq!(
            serde_json::json!(strategy.entries[0]),
            serde_json::json!(saved)
        );
        assert_eq!(strategy.entries[1].priority, 8);
        assert!(!serde_json::to_string(&strategy)
            .unwrap()
            .contains("private-test-key"));
        let config: ConfigData = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
        assert_eq!(config.agents.len(), 3);
        assert_eq!(config.agents[0].provider, "Default");
        assert!(config
            .channels
            .iter()
            .all(|ch| ch.agent_types == ["cursor", target]));
        let (mode, candidates) = resolve_strategy_candidates(
            target,
            &config.agents,
            &config.agent_strategies,
            &config.channels,
        );
        assert_eq!(mode, "fallback");
        assert_eq!(candidates.len(), 1);
        let agent = &candidates[0];
        assert_eq!(agent.provider, "Provider 2");
        assert_eq!(agent.model_map[&agent.default_model], "model-2");
        assert_eq!(state.agents.lock().unwrap().len(), config.agents.len());
        assert_eq!(state.agent_strategies.lock().unwrap()[0].entries.len(), 2);
        fs::remove_file(file).unwrap();
    }

    #[test]
    fn no_strategy_keeps_defaults_and_wildcard_or_existing_grants_are_idempotent() {
        let state = fixture();
        state.channels.lock().unwrap()[0].agent_types.clear();
        let file = path("wildcard");
        for _ in 0..2 {
            assert!(link_at(&state, "codex", &[1, 2], &file).unwrap().is_none());
        }
        let channels = state.channels.lock().unwrap();
        assert!(channels[0].agent_types.is_empty());
        assert_eq!(channels[1].agent_types, ["cursor", "codex"]);
        assert_eq!(state.agents.lock().unwrap().len(), 2);
        assert!(state.agent_strategies.lock().unwrap().is_empty());
        fs::remove_file(file).unwrap();
    }

    #[test]
    fn errors_do_not_change_runtime_or_disk() {
        let state = fixture();
        let file = path("failure");
        fs::write(&file, b"original").unwrap();
        for (agent, ids) in [
            ("codex", vec![]),
            ("codex", vec![1, 1]),
            ("codex", vec![1, 99]),
            ("chatgpt", vec![1]),
            ("claudecode_desktop", vec![1]),
        ] {
            assert!(link_at(&state, agent, &ids, &file).is_err());
        }
        assert!(link_at(&state, "codex", &[1], &file.join("blocked")).is_err());
        {
            let mut channels = state.channels.lock().unwrap();
            channels[1].name = channels[0].name.clone();
        }
        assert!(link_at(&state, "codex", &[1], &file).is_err());
        {
            let mut channels = state.channels.lock().unwrap();
            channels[1] = channel(2);
            channels[1].id = 1;
        }
        assert!(link_at(&state, "codex", &[1], &file).is_err());
        assert_eq!(state.agents.lock().unwrap().len(), 1);
        assert_eq!(state.channels.lock().unwrap()[0].agent_types, ["cursor"]);
        assert_eq!(fs::read(&file).unwrap(), b"original");
        fs::remove_file(file).unwrap();
    }

    #[test]
    fn updating_an_existing_route_preserves_account_and_session_details() {
        let mut agents = vec![Agent {
            id: 17,
            agent_type: "codex".into(),
            provider: "Provider 1".into(),
            plan: "CodingPlan".into(),
            session_tokens_used: 52,
            ..Default::default()
        }];
        sync_channel_agent(&mut agents, &channel(1), "codex");
        assert_eq!(agents.len(), 1);
        assert_eq!(agents[0].id, 17);
        assert_eq!(agents[0].plan, "CodingPlan");
        assert_eq!(agents[0].session_tokens_used, 52);
        assert_eq!(agents[0].model_map["model-1"], "model-1");
        sync_channel_agent(&mut agents, &channel(2), "codex");
        assert_eq!(agents[1].id, 18);
    }

    #[test]
    fn protocols_and_completeness_match_real_adapters() {
        let mut ch = channel(1);
        let codex = adapter_for("codex").unwrap();
        let desktop = adapter_for("claudecode_desktop").unwrap();
        assert!(compatible(&ch, &codex));
        assert!(compatible(&ch, &adapter_for("claudecode").unwrap()));
        assert!(!compatible(&ch, &desktop));
        ch.vendor_type = "Google".into();
        assert!(!compatible(&ch, &codex));
        ch.base_url = "https://example.test/v1beta/openai/".into();
        assert!(compatible(&ch, &codex));
        ch.vendor_type = "OpenAI".into();
        ch.base_url = "https://example.test/anthropic/v1".into();
        assert!(!compatible(&ch, &codex));
        assert!(compatible(&ch, &desktop));
        ch.vendor_type = "Local".into();
        assert!(!compatible(&ch, &desktop));
        for incomplete in [
            Channel {
                api_key: " ".into(),
                ..channel(1)
            },
            Channel {
                models: vec![],
                ..channel(1)
            },
            Channel {
                base_url: "file:///bad".into(),
                ..channel(1)
            },
            Channel {
                status: "INACTIVE".into(),
                ..channel(1)
            },
        ] {
            assert!(!compatible(&incomplete, &codex));
        }
    }

    #[test]
    fn manual_gateways_use_channel_model_and_cannot_write_client_configs() {
        for key in [
            "workbuddy",
            "codebuddy",
            "qwen_code",
            "aider",
            "cline_vscode",
            "continue_vscode",
            "zed",
            "cherry_studio",
        ] {
            let a = adapter_for(key).unwrap();
            assert_eq!(a.write_mode, "manual");
            assert_eq!(a.protocols, ["openai-compatible"]);
            assert_eq!(a.connection_mode, "proxy");
            assert_eq!(safe_tool_model_for_adapter(&a, "chosen"), "chosen");
            assert!(crate::write_agent_config_for_adapter(&a, "", None, None, None).is_err());
            let mut ch = channel(1);
            for url in [
                "http://127.0.0.1:18080/v1/aider",
                "http://[::1]:18080/v1",
                "http://localhost:18080",
                "https://example.test/v1?token=123",
                "https://example.test/anthropic/v1",
            ] {
                ch.base_url = url.into();
                assert!(!compatible(&ch, &a));
            }
            ch = channel(1);
            ch.api_key = "tokentier-local".into();
            assert!(!compatible(&ch, &a));
        }
    }

    #[test]
    fn manual_grant_expands_only_legacy_wildcard_and_the_requested_client() {
        let state = fixture();
        state.channels.lock().unwrap()[0].agent_types.clear();
        let file = path("manual-grant");
        for _ in 0..2 {
            link_at(&state, "workbuddy", &[1], &file).unwrap();
        }
        let config: ConfigData = serde_json::from_slice(&fs::read(&file).unwrap()).unwrap();
        fs::remove_file(file).unwrap();
        let types = &config.channels[0].agent_types;
        assert_eq!(types.len(), 12);
        assert!(types.iter().any(|key| key == "workbuddy"));
        assert!(types.iter().any(|key| key == "claudecode_desktop"));
        assert!(types.iter().all(|key| key != "aider"));
        assert_eq!(config.channels[1].agent_types, ["cursor"]);
        assert_eq!(config.agents.len(), 2);
        assert_eq!(config.agents[1].route_path, "/v1/workbuddy");
    }

    #[tokio::test]
    async fn manual_chat_matches_model_and_rechecks_grants_before_forwarding() {
        use serde_json::json;
        use warp::Filter;
        let state = fixture();
        let file = path("manual-chat");
        let upstream = warp::path!("v1" / "chat" / "completions")
            .and(warp::header::exact("authorization", "Bearer tk-test-channel"))
            .and(warp::body::json())
            .map(|body: serde_json::Value| {
                assert_eq!(body["model"], "model-2");
                assert!(body.get("metadata").is_none());
                if body["stream"] == true {
                    assert_eq!(body["stream_options"]["include_usage"], true);
                    warp::http::Response::builder()
                        .header("content-type", "text/event-stream; charset=utf-8")
                        .body("data: {\"usage\":null}\n\ndata: {\"usage\":{\"prompt_tokens\":20,\"completion_tokens\":4}}\r\n\r\ndata: [DONE]\n\n")
                        .unwrap()
                } else {
                    warp::http::Response::builder()
                        .header("content-type", "application/json")
                        .body(r#"{"usage":{"prompt_tokens":4,"completion_tokens":2}}"#)
                        .unwrap()
                }
            });
        let (addr, server) = warp::serve(upstream).bind_ephemeral(([127, 0, 0, 1], 0));
        let task = tokio::spawn(server);
        for ch in state.channels.lock().unwrap().iter_mut() {
            ch.api_key = "tk-test-channel".into();
            ch.base_url = format!("http://{addr}/v1");
        }
        link_at(&state, "workbuddy", &[1, 2], &file).unwrap();
        fs::remove_file(file).unwrap();
        let gateway = crate::gateway_route(&state);
        let request = |path: &str, streaming| {
            warp::test::request()
                .method("POST")
                .path(path)
                .header("authorization", "Bearer tokentier-local")
                .json(&json!({"model":"model-2","stream":streaming,"metadata":"secret"}))
        };
        let url = "/v1/workbuddy/chat/completions";
        assert_eq!(request(url, false).reply(&gateway).await.status(), 200);
        let response = request("/v1/workbuddy/v1/chat/completions", true)
            .reply(&gateway)
            .await;
        assert_eq!(response.status(), 200);
        assert!(response.headers()["content-type"]
            .to_str()
            .unwrap()
            .starts_with("text/event-stream"));
        assert!(response.body().ends_with(b"data: [DONE]\n\n"));
        {
            let logs = state.request_logs.lock().unwrap();
            assert_eq!(logs.len(), 2);
            assert_eq!(logs[0].channel_id, Some(2));
            assert_eq!(logs[0].model, "model-2");
            assert_eq!(logs[0].total_tokens, 24);
            assert_eq!(logs[1].total_tokens, 6);
        }
        assert_eq!(
            request("/v1/workbuddy/images", false)
                .reply(&gateway)
                .await
                .status(),
            404
        );
        state.agent_strategies.lock().unwrap().push(AgentStrategy {
            agent_type: "workbuddy".into(),
            entries: vec![AgentStrategyEntry {
                channel_id: 2,
                channel_name: "Provider 2".into(),
                model: "model-2".into(),
                enabled: false,
                ..Default::default()
            }],
            ..Default::default()
        });
        assert_eq!(request(url, false).reply(&gateway).await.status(), 404);
        state.agent_strategies.lock().unwrap().clear();
        state.channels.lock().unwrap()[1].status = "INACTIVE".into();
        assert_eq!(request(url, false).reply(&gateway).await.status(), 404);
        state.channels.lock().unwrap()[1].status = "ACTIVE".into();
        state.channels.lock().unwrap()[1].agent_types.clear();
        assert_eq!(request(url, false).reply(&gateway).await.status(), 404);
        state.channels.lock().unwrap().pop();
        assert_eq!(request(url, false).reply(&gateway).await.status(), 404);
        task.abort();
    }

    #[tokio::test]
    async fn manual_discovery_uses_live_aliases_and_unsaved_additions_only() {
        let state = fixture();
        let file = path("manual-models");
        link_at(&state, "aider", &[1], &file).unwrap();
        fs::remove_file(file).unwrap();
        state.agent_strategies.lock().unwrap().push(AgentStrategy {
            agent_type: "aider".into(),
            entries: vec![AgentStrategyEntry {
                channel_id: 1,
                channel_name: "Provider 1".into(),
                model: "model-1".into(),
                tool_model: "  alias  ".into(),
                enabled: true,
                ..Default::default()
            }],
            ..Default::default()
        });
        let mut channels = state.channels.lock().unwrap().clone();
        channels[1].agent_types.push("aider".into());
        channels[1]
            .models
            .extend(["gpt-image-1", "gpt-5.4-pro", "*"].map(String::from));
        sync_channels(&mut state.agents.lock().unwrap(), &channels);
        *state.channels.lock().unwrap() = channels.clone();
        let gateway = crate::gateway_route(&state);
        for url in ["/v1/aider/models", "/v1/aider/v1/models"] {
            let response = warp::test::request().path(url).reply(&gateway).await;
            assert_eq!(response.status(), 200);
            let data: serde_json::Value = serde_json::from_slice(response.body()).unwrap();
            assert_eq!(data["data"].as_array().unwrap().len(), 2);
            assert_eq!(data["data"][0]["id"], "alias");
            assert_eq!(data["data"][1]["id"], "model-2");
            assert!(!data.to_string().contains("private-test-key"));
        }
        channels[0].agent_types.clear();
        channels.pop();
        let mut agents = state.agents.lock().unwrap();
        sync_channels(&mut agents, &channels);
        assert!(agents
            .iter()
            .filter(|a| a.agent_type == "aider")
            .all(|a| !a.is_enabled && a.api_key.is_empty()));
        assert!(!agents.iter().any(|a| a.agent_type == "workbuddy"));
    }

    #[test]
    fn manual_shared_alias_preserves_model_priority_within_channel() {
        let mut ch = channel(1);
        ch.agent_types = vec!["aider".into()];
        ch.models = vec!["older".into(), "newer".into(), "newer".into()];
        let mut agents = vec![];
        sync_channels(&mut agents, std::slice::from_ref(&ch));
        let saved = AgentStrategy {
            agent_type: "aider".into(),
            mode: "fallback".into(),
            entries: ["newer", "older"]
                .into_iter()
                .enumerate()
                .map(|(i, model)| AgentStrategyEntry {
                    channel_id: 1,
                    model: model.into(),
                    tool_model: "alias".into(),
                    enabled: true,
                    priority: i + 1,
                    ..Default::default()
                })
                .collect(),
            ..Default::default()
        };
        let channels = [ch];
        let strategies = [saved];
        let (_, routes) = manual_routes("aider", &channels, &agents, &strategies);
        let models: Vec<_> = routes
            .into_iter()
            .map(|r| r.candidate().model_map["alias"].clone())
            .collect();
        assert_eq!(models, ["newer", "older"]);
    }
}
