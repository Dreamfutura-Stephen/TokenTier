//! Read-only evidence of installation for the configuration sidebar. Quota and
//! usage discovery can also find old profiles, so they cannot answer this question.
use crate::AgentInstallationStatus;
use std::{
    fs,
    path::{Path, PathBuf},
};

// Stable IPC id, macOS bundles, standalone commands. Keep CLI and desktop IDs
// independent for products where both editions have their own settings.
const AGENTS: &[(&str, &[&str], &[&str])] = &[
    ("claudecode", &[], &["claude"]),
    (
        "claudecode_desktop",
        &["Claude.app", "Claude Code.app"],
        &["claude-desktop"],
    ),
    ("codex", &[], &["codex"]),
    ("codex_desktop", &["Codex.app"], &["codex-desktop"]),
    (
        "vscode",
        &[
            "Visual Studio Code.app",
            "Visual Studio Code - Insiders.app",
            "Code.app",
        ],
        &["code", "code-insiders"],
    ),
    ("opencode", &["OpenCode.app"], &["opencode"]),
    ("openclaw", &["OpenClaw.app"], &["openclaw"]),
    ("cursor", &["Cursor.app"], &["cursor"]),
    ("grokbuild", &["Grok Build.app"], &[]),
    ("windsurf", &["Windsurf.app"], &["windsurf"]),
    ("hermes_agent", &[], &["hermes", "hermes-agent"]),
    ("hermes_desktop", &["Hermes.app"], &["hermes-desktop"]),
    (
        "minimax",
        &["MiniMax Code.app", "MiniMax Agent.app", "MiniMax.app"],
        &["mcode"],
    ),
    ("workbuddy", &["WorkBuddy.app"], &["workbuddy"]),
    (
        "codebuddy",
        &["CodeBuddy CN.app", "CodeBuddy.app"],
        &["codebuddy"],
    ),
    ("antigravity", &["Antigravity.app"], &["antigravity"]),
    (
        "antigravity_ide",
        &["Antigravity IDE.app"],
        &["antigravity-ide"],
    ),
    ("gemini_cli", &[], &["gemini"]),
    ("qwen_code", &[], &["qwen"]),
    ("copilot_cli", &[], &["copilot"]),
    ("kiro", &["Kiro.app"], &["kiro"]),
    ("kiro_cli", &[], &["kiro-cli"]),
    ("trae", &["Trae.app"], &["trae"]),
    ("trae_cn", &["Trae CN.app"], &["trae-cn"]),
    (
        "trae_solo",
        &["TRAE SOLO.app", "TRAE SOLO CN.app"],
        &["trae-solo"],
    ),
    ("kimi", &["Kimi.app"], &["kimi"]),
    ("codearts", &["CodeArts Agent.app"], &["codearts-agent"]),
    ("qoder", &["Qoder.app"], &["qoder"]),
    ("lingma", &["Lingma.app"], &["lingma"]),
    ("dsh", &["DeepSeek Harness.app"], &["dsh"]),
    ("mmx", &[], &["mmx"]),
    ("chatgpt", &["ChatGPT.app"], &[]),
    ("cherry_studio", &["Cherry Studio.app"], &["cherry-studio"]),
    ("doubao", &["Doubao.app"], &["doubao"]),
    ("qclaw", &["QClaw.app"], &["qclaw"]),
    ("easyclaw", &["easyclaw.app"], &["easyclaw"]),
    ("warp", &["Warp.app"], &["warp-terminal"]),
    ("zed", &["Zed.app"], &["zed"]),
    ("aider", &[], &["aider"]),
    ("goose", &["Goose.app"], &["goose"]),
    ("cline", &[], &["cline"]),
];

const VSCODE_EXTENSIONS: &[(&str, &[&str])] = &[
    ("copilot", &["github.copilot", "github.copilot-chat"]),
    ("codex_vscode", &["openai.chatgpt"]),
    ("claudecode_vscode", &["anthropic.claude-code"]),
    ("cline_vscode", &["saoudrizwan.claude-dev"]),
    ("continue_vscode", &["continue.continue"]),
    ("kilo_code", &["kilocode.kilo-code"]),
    ("gemini_assist", &["google.geminicodeassist"]),
];

#[cfg(any(target_os = "macos", test))]
pub(crate) fn bundle_names(id: &str) -> Option<&'static [&'static str]> {
    AGENTS
        .iter()
        .find(|(key, _, _)| *key == id)
        .map(|(_, names, _)| *names)
}

pub fn statuses() -> Vec<AgentInstallationStatus> {
    let changes = crate::local_usage::sources::subscribe();
    if !crate::local_usage::sources::local_allowed() {
        return vec![];
    }
    let home = crate::home_dir_path().ok();
    let mut bins = crate::island_quota::command_paths();
    let mut apps = Vec::new();
    if cfg!(target_os = "macos") {
        apps.push("/Applications".into());
    }
    if let Some(home) = &home {
        if cfg!(target_os = "macos") {
            apps.push(home.join("Applications"));
        }
        for dir in [
            ".opencode/bin",
            ".volta/bin",
            ".bun/bin",
            ".cargo/bin",
            ".npm-global/bin",
        ] {
            bins.push(home.join(dir));
        }
        if cfg!(windows) {
            bins.push(home.join("AppData/Roaming/npm"));
        }
    }
    bins.retain(|p| p.is_absolute());
    bins.sort();
    bins.dedup();
    let result = scan(&apps, &bins, home.as_deref());
    if changes.has_changed().unwrap_or(true) || !crate::local_usage::sources::local_allowed() {
        return vec![];
    }
    result
}

fn scan(apps: &[PathBuf], bins: &[PathBuf], home: Option<&Path>) -> Vec<AgentInstallationStatus> {
    let bundles = apps
        .iter()
        .filter_map(|root| fs::read_dir(root).ok())
        .flatten()
        .filter_map(Result::ok)
        .map(|entry| entry.path())
        .filter(|p| {
            p.extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("app"))
        })
        .collect::<Vec<_>>();
    let mut result: Vec<_> = AGENTS
        .iter()
        .map(|&(id, names, commands)| {
            let installed = bundles.iter().any(|p| matches_bundle(p, names))
                || commands
                    .iter()
                    .any(|command| bins.iter().any(|dir| executable(dir, command)));
            AgentInstallationStatus {
                agent_type: id.to_owned(),
                installed,
            }
        })
        .collect();
    let mut extensions = std::collections::HashSet::new();
    if let Some(home) = home.filter(|_| {
        result
            .iter()
            .any(|a| a.agent_type == "vscode" && a.installed)
    }) {
        collect_extensions(home, &mut extensions);
    }
    result.extend(
        VSCODE_EXTENSIONS
            .iter()
            .map(|&(id, _)| AgentInstallationStatus {
                agent_type: id.to_owned(),
                installed: extensions.contains(id),
            }),
    );
    result
}

fn matches_bundle(path: &Path, names: &[&str]) -> bool {
    let Some(stem) = path.file_stem().and_then(|s| s.to_str()) else {
        return false;
    };
    // Finder can give duplicate installations a numeric suffix. Never match
    // arbitrary prefixes such as "Claude.backup" or a different TRAE edition.
    let stem = match stem.rsplit_once(' ') {
        Some((base, suffix))
            if !suffix.is_empty() && suffix.bytes().all(|b| b.is_ascii_digit()) =>
        {
            base
        }
        _ => stem,
    };
    names.iter().any(|name| {
        name.strip_suffix(".app")
            .is_some_and(|s| s.eq_ignore_ascii_case(stem))
    }) && (path.join("Contents/Info.plist").is_file()
        || path.join("WrappedBundle/Info.plist").is_file())
}

fn executable(dir: &Path, name: &str) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        dir.join(name)
            .metadata()
            .is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
    }
    #[cfg(windows)]
    {
        ["exe", "cmd", "bat"]
            .iter()
            .any(|ext| dir.join(format!("{name}.{ext}")).is_file())
    }
}

// The extension registry is authoritative. A leftover extension folder, a
// different publisher or the presence of VS Code alone is insufficient.
fn collect_extensions(home: &Path, installed: &mut std::collections::HashSet<&'static str>) {
    let read = |path: &Path| -> Option<serde_json::Value> {
        let meta = path.metadata().ok()?;
        if !meta.is_file() || meta.len() > 4 * 1024 * 1024 {
            return None;
        }
        serde_json::from_slice(&fs::read(path).ok()?).ok()
    };
    for profile in [".vscode", ".vscode-insiders"] {
        let root = home.join(profile).join("extensions");
        let Some(serde_json::Value::Array(entries)) = read(&root.join("extensions.json")) else {
            continue;
        };
        for entry in entries {
            let Some(id) = entry["identifier"]["id"].as_str() else {
                continue;
            };
            let Some(&(agent, _)) = VSCODE_EXTENSIONS
                .iter()
                .find(|(_, ids)| ids.iter().any(|key| id.eq_ignore_ascii_case(key)))
            else {
                continue;
            };
            let Some(folder) = entry["relativeLocation"].as_str() else {
                continue;
            };
            if Path::new(folder).file_name().and_then(|s| s.to_str()) != Some(folder) {
                continue;
            }
            let Some(pkg) = read(&root.join(folder).join("package.json")) else {
                continue;
            };
            let (Some(publisher), Some(name)) = (pkg["publisher"].as_str(), pkg["name"].as_str())
            else {
                continue;
            };
            if id.eq_ignore_ascii_case(&format!("{publisher}.{name}")) {
                installed.insert(agent);
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeSet;

    #[test]
    fn catalog_has_distinct_ids_and_no_implicit_installs() {
        let results = scan(&[], &[], None);
        let ids = results
            .iter()
            .map(|s| &s.agent_type)
            .collect::<BTreeSet<_>>();
        assert_eq!(ids.len(), 48);
        assert_eq!(results.len(), ids.len());
        assert!(results.iter().all(|s| !s.installed));
    }

    #[test]
    fn installations_require_artifacts_and_keep_editions_separate() {
        let root = std::env::temp_dir().join(format!("tt-install-check-{}", std::process::id()));
        let apps = [root.join("Applications"), root.join("home/Applications")];
        let bins = [root.join("bin")];
        let write = |path: PathBuf, data: &str| {
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, data).unwrap();
        };
        let ids = || {
            scan(&apps, &bins, Some(&root))
                .into_iter()
                .filter(|s| s.installed)
                .map(|s| s.agent_type)
                .collect::<BTreeSet<_>>()
        };
        for file in [
            ".claude.json",
            ".codex/config.toml",
            ".workbuddy/workbuddy.db",
            ".minimax/v2/sqlite/runtime-state.sqlite",
            ".grok/agent-host-daemon/daemon.log",
        ] {
            write(root.join(file), "");
        }
        write(apps[0].join("Claude.backup.app/Contents/Info.plist"), "");
        fs::create_dir_all(apps[1].join("Hermes.app")).unwrap();
        #[cfg(unix)]
        write(bins[0].join("qwen"), "not executable");
        assert!(ids().is_empty());

        let mut expected = BTreeSet::new();
        for (binary, id) in [
            ("claude", "claudecode"),
            ("hermes", "hermes_agent"),
            ("gemini", "gemini_cli"),
            ("copilot", "copilot_cli"),
            ("mmx", "mmx"),
        ] {
            let path = bins[0].join(format!("{}{}", binary, std::env::consts::EXE_SUFFIX));
            write(path.clone(), "");
            #[cfg(unix)]
            fs::set_permissions(&path, std::os::unix::fs::PermissionsExt::from_mode(0o755))
                .unwrap();
            expected.insert(id.to_owned());
        }
        assert_eq!(ids(), expected);
        for (app, id) in [
            ("Visual Studio Code 3", "vscode"),
            ("Codex", "codex_desktop"),
            ("Trae CN", "trae_cn"),
            ("TRAE SOLO CN", "trae_solo"),
            ("WorkBuddy", "workbuddy"),
            ("MiniMax Code", "minimax"),
            ("Grok Build", "grokbuild"),
        ] {
            write(apps[1].join(format!("{app}.app/Contents/Info.plist")), "");
            expected.insert(id.to_owned());
        }
        write(apps[0].join("Kimi.app/WrappedBundle/Info.plist"), "");
        expected.insert("kimi".to_owned());
        assert_eq!(ids(), expected);
        let exts = root.join(".vscode/extensions");
        let index = exts.join("extensions.json");
        write(
            exts.join("github.copilot-chat-1.0.0/package.json"),
            r#"{"publisher":"GitHub","name":"copilot-chat"}"#,
        );
        write(
            index.clone(),
            r#"[{"identifier":{"id":"other.copilot-chat"},"relativeLocation":"github.copilot-chat-1.0.0"}]"#,
        );
        assert_eq!(ids(), expected);
        write(
            index.clone(),
            r#"[{"identifier":{"id":"GitHub.copilot-chat"},"relativeLocation":"github.copilot-chat-1.0.0"}]"#,
        );
        expected.insert("copilot".to_owned());
        assert_eq!(ids(), expected);
        // A registry entry with a mismatched manifest or a missing host is not an installation.
        write(
            exts.join("openai.chatgpt-1/package.json"),
            r#"{"publisher":"other","name":"chatgpt"}"#,
        );
        write(
            index,
            r#"[{"identifier":{"id":"openai.chatgpt"},"relativeLocation":"openai.chatgpt-1"},
            {"identifier":{"id":"GitHub.copilot-chat"},"relativeLocation":"github.copilot-chat-1.0.0"}]"#,
        );
        assert_eq!(ids(), expected);
        write(
            exts.join("openai.chatgpt-1/package.json"),
            r#"{"publisher":"OpenAI","name":"chatgpt"}"#,
        );
        expected.insert("codex_vscode".to_owned());
        assert_eq!(ids(), expected);
        fs::remove_dir_all(apps[1].join("Visual Studio Code 3.app")).unwrap();
        for entry in ["vscode", "codex_vscode", "copilot"] {
            expected.remove(entry);
        }
        assert_eq!(ids(), expected);
        fs::remove_dir_all(root).unwrap();
    }

    #[test]
    #[ignore = "read-only local installation check"]
    fn installed_on_this_machine() {
        let results = statuses();
        println!(
            "{:?}",
            results
                .into_iter()
                .filter(|s| s.installed)
                .map(|s| s.agent_type)
                .collect::<Vec<_>>()
        );
    }
}
