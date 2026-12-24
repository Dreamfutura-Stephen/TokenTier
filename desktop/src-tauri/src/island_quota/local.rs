//! Detect installed tools independently of a running process or logged-in plan.
//! Installation discovery alone never establishes a plan or quota.
use super::Window;
use serde::Serialize;
use std::path::{Path, PathBuf};

#[derive(Clone, Serialize)]
pub struct Agent {
    pub id: &'static str,
    name: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) plan: Option<String>,
    #[serde(rename = "expiresAt", skip_serializing_if = "Option::is_none")]
    pub(super) expires_at: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) region: Option<&'static str>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub(super) windows: Vec<Window>,
    #[serde(rename = "creditUsage", skip_serializing_if = "Option::is_none")]
    pub(super) credit_usage: Option<super::CreditUsage>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) issue: Option<super::mcode::Issue>,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub(super) cached: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(super) checked: Option<u64>,
}

impl Agent {
    pub(super) fn new(id: &'static str, name: &'static str) -> Self {
        Self {
            id,
            name,
            plan: None,
            expires_at: None,
            region: None,
            windows: vec![],
            credit_usage: None,
            issue: None,
            cached: false,
            checked: None,
        }
    }
}

pub(super) struct Discovery {
    pub agents: Vec<Agent>,
    pub mmx: Option<PathBuf>,
    pub mcode: Option<PathBuf>,
    pub grok: Option<PathBuf>,
}

// Without local discovery permission, locate only the two client executables
// used for account lookups. Do not enumerate app bundles or configuration files.
pub(super) fn discover(include_apps: bool) -> Discovery {
    if !include_apps {
        let home = crate::home_dir_path().ok();
        return scan(&[], &command_paths(), home.as_deref(), false);
    }
    let home = crate::home_dir_path().ok();
    let mut apps = vec![PathBuf::from("/Applications")];
    if let Some(home) = &home {
        apps.push(home.join("Applications"));
    }
    scan(&apps, &command_paths(), home.as_deref(), true)
}

// Finder-launched apps usually lack the Homebrew paths needed by Node CLI shims.
pub(crate) fn command_paths() -> Vec<PathBuf> {
    let mut bins = vec![PathBuf::from("/opt/homebrew/bin"), "/usr/local/bin".into()];
    if let Ok(home) = crate::home_dir_path() {
        bins.push(home.join(".local/bin"));
        bins.push(home.join(".grok/bin"));
        bins.push(home.join(".minimax-code/bin"));
    }
    if let Some(grok_home) = std::env::var_os("GROK_HOME").filter(|value| !value.is_empty()) {
        bins.push(PathBuf::from(grok_home).join("bin"));
    }
    bins.extend(
        std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default())
            .filter(|p| p.is_absolute()),
    );
    bins
}

fn scan(apps: &[PathBuf], bins: &[PathBuf], home: Option<&Path>, include_apps: bool) -> Discovery {
    let binary = |name: &str| {
        let executable = format!("{}{}", name, std::env::consts::EXE_SUFFIX);
        bins.iter()
            .map(|p| p.join(&executable))
            .find(|p| p.is_file())
    };
    let mut agents = vec![];
    let mut add = |id, name, bundles: &[&str], cli: &str, config: &str| {
        if !include_apps && id != "minimax" {
            return;
        }
        let installed = apps.iter().any(|dir| {
            bundles.iter().any(|bundle| {
                let path = dir.join(bundle);
                path.join("Contents/Info.plist").is_file()
                    || path.join("WrappedBundle/Info.plist").is_file()
            })
        });
        if installed
            || (!cli.is_empty() && binary(cli).is_some())
            || (!config.is_empty() && home.is_some_and(|p| p.join(config).is_file()))
        {
            agents.push(Agent::new(id, name));
        }
    };
    add(
        "codex",
        "Codex",
        &["Codex.app"],
        "codex",
        ".codex/config.toml",
    );
    add(
        "minimax",
        "MiniMax Code",
        &["MiniMax Code.app", "MiniMax Agent.app", "MiniMax.app"],
        "mcode",
        ".minimax/v2/sqlite/runtime-state.sqlite",
    );
    add(
        "workbuddy",
        "WorkBuddy",
        &["WorkBuddy.app"],
        "workbuddy",
        ".workbuddy/workbuddy.db",
    );
    add(
        "codebuddy",
        if apps
            .iter()
            .any(|dir| dir.join("CodeBuddy CN.app/Contents/Info.plist").is_file())
        {
            "CodeBuddy CN"
        } else {
            "CodeBuddy"
        },
        &["CodeBuddy CN.app", "CodeBuddy.app"],
        "codebuddy",
        "",
    );
    add(
        "claude",
        "Claude",
        &["Claude.app", "Claude Code.app"],
        "claude",
        ".claude.json",
    );
    add(
        "dsh",
        "DeepSeek Harness",
        &["DeepSeek Harness.app"],
        "dsh",
        "",
    );
    add(
        "grokbuild",
        "Grok Build",
        &["Grok Build.app"],
        "grok",
        "",
    );
    add("cursor", "Cursor", &["Cursor.app"], "cursor", "");
    add("opencode", "OpenCode", &["OpenCode.app"], "opencode", "");
    add("openclaw", "OpenClaw", &["OpenClaw.app"], "openclaw", "");
    add("windsurf", "Windsurf", &["Windsurf.app"], "windsurf", "");
    add("hermes_agent", "Hermes", &["Hermes.app"], "hermes", "");
    add(
        "trae",
        "TRAE",
        &[
            "Trae.app",
            "Trae CN.app",
            "TRAE SOLO CN.app",
            "TRAE SOLO.app",
        ],
        "",
        "",
    );
    add("kimi", "Kimi", &["Kimi.app"], "kimi", "");
    add(
        "codearts",
        "CodeArts Agent",
        &["CodeArts Agent.app"],
        "",
        "",
    );
    let mmx = binary("mmx");
    if mmx.is_some() {
        // mmx may use a different account from the desktop app. Do not merge them.
        agents.push(Agent::new("mmx", "MiniMax Token Plan · mmx"));
    }
    let grok_home = std::env::var_os("GROK_HOME")
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .or_else(|| home.map(|path| path.join(".grok")));
    let grok = binary("grok").or_else(|| {
        grok_home.as_ref().and_then(|home| {
            let path = home
                .join("bin")
                .join(format!("grok{}", std::env::consts::EXE_SUFFIX));
            path.is_file().then_some(path)
        })
    });
    let grok_local = grok_home.as_ref().is_some_and(|path| {
        path.join("logs").is_dir() || path.join("sessions").is_dir()
    });
    if (grok.is_some() || grok_local) && !agents.iter().any(|agent| agent.id == "grokbuild") {
        agents.push(Agent::new("grokbuild", "Grok Build"));
    }
    Discovery {
        agents,
        mmx,
        mcode: binary("mcode"),
        grok,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    #[test]
    fn detects_bundles_and_cli_once_without_reading_private_files() {
        let root = std::env::temp_dir().join(format!(
            "tt-local-agents-{}-{}",
            std::process::id(),
            super::super::now()
        ));
        let apps = [root.join("Applications"), root.join("user/Applications")];
        let bins = [root.join("bin")];
        fs::create_dir_all(&bins[0]).unwrap();
        let ids = || {
            scan(&apps, &bins, Some(&root), true)
                .agents
                .into_iter()
                .map(|a| a.id)
                .collect::<Vec<_>>()
        };
        assert!(ids().is_empty());
        let install = |root: &Path, bundle: &str| {
            let dir = root.join(bundle).join("Contents");
            fs::create_dir_all(&dir).unwrap();
            fs::write(dir.join("Info.plist"), "not exported").unwrap();
        };
        install(&apps[0], "CodeBuddy CN.app");
        assert_eq!(ids(), ["codebuddy"]);
        install(&apps[1], "WorkBuddy.app");
        install(&apps[0], "MiniMax Code.app");
        install(&apps[1], "MiniMax.app");
        fs::write(
            bins[0].join(format!("mcode{}", std::env::consts::EXE_SUFFIX)),
            "",
        )
        .unwrap();
        assert_eq!(ids(), ["minimax", "workbuddy", "codebuddy"]);
        fs::write(
            bins[0].join(format!("mmx{}", std::env::consts::EXE_SUFFIX)),
            "",
        )
        .unwrap();
        assert_eq!(ids(), ["minimax", "workbuddy", "codebuddy", "mmx"]);
        fs::write(
            bins[0].join(format!("cursor{}", std::env::consts::EXE_SUFFIX)),
            "",
        )
        .unwrap();
        let limited = scan(&[], &bins, None, false);
        assert_eq!(
            limited.agents.iter().map(|a| a.id).collect::<Vec<_>>(),
            ["minimax", "mmx"]
        );
        assert!(limited.mcode.is_some() && limited.mmx.is_some());
        let agents = scan(&apps, &bins, Some(&root), true).agents;
        let json = serde_json::to_string(&agents).unwrap();
        assert!(
            !json.contains("not exported")
                && !json.contains("Applications")
                && !json.contains("windows")
        );
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    #[ignore = "requires the desktop applications on this Mac"]
    fn local_workbuddy_and_minimax() {
        let found = discover(true);
        println!("{}", serde_json::to_string(&found.agents).unwrap());
        for id in ["minimax", "workbuddy"] {
            assert_eq!(found.agents.iter().filter(|a| a.id == id).count(), 1);
        }
    }
}
