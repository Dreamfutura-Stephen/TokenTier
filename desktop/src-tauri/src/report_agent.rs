// The launcher only receives a known application id. No report text, command
// line from the UI, file, custom URL or paste/submit automation crosses IPC.
#[cfg(any(target_os = "macos", test))]
const DESKTOP_APPS: &[&str] = &[
    "codex_desktop",
    "claudecode_desktop",
    "minimax",
    "workbuddy",
    "codebuddy",
    "grokbuild",
    "windsurf",
    "vscode",
    "hermes_desktop",
];

#[cfg(any(target_os = "macos", test))]
fn bundle_names(id: &str) -> Option<&'static [&'static str]> {
    if !DESKTOP_APPS.contains(&id) {
        return None;
    }
    crate::agent_installations::bundle_names(id)
}

#[cfg(target_os = "macos")]
fn bundle(id: &str) -> Option<std::path::PathBuf> {
    let names = bundle_names(id)?;
    let roots = [
        std::path::PathBuf::from("/Applications"),
        crate::home_dir_path().ok()?.join("Applications"),
    ];
    roots
        .iter()
        .flat_map(|root| names.iter().map(move |name| root.join(name)))
        .find(|p| p.join("Contents/Info.plist").is_file())
}

#[tauri::command]
pub fn report_apps() -> Vec<String> {
    #[cfg(target_os = "macos")]
    return DESKTOP_APPS
        .iter()
        .filter(|id| bundle(id).is_some())
        .map(|id| id.to_string())
        .collect();
    #[cfg(not(target_os = "macos"))]
    Vec::new()
}

#[tauri::command]
pub async fn open_report_agent(id: String) -> Result<(), ()> {
    #[cfg(target_os = "macos")]
    if let Some(app) = bundle(&id) {
        let status = tokio::process::Command::new("/usr/bin/open")
            .arg(app)
            .status()
            .await
            .map_err(|_| ())?;
        if status.success() {
            return Ok(());
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = id;
    Err(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn launcher_only_accepts_known_app_ids() {
        for id in [
            "",
            "/Applications/Cursor.app",
            "open",
            "chatgpt",
            "https://example.org",
            "codex_desktop --arg",
            "../codex_desktop",
        ] {
            assert!(bundle_names(id).is_none());
        }
        assert_eq!(bundle_names("workbuddy"), Some(&["WorkBuddy.app"][..]));
        for id in DESKTOP_APPS {
            let names = bundle_names(id).unwrap();
            assert!(!names.is_empty());
            assert!(names
                .iter()
                .all(|name| !name.contains('/') && name.ends_with(".app")));
        }
    }
}
