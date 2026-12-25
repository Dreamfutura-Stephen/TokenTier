//! Discover Grok Build quota and usage files by relative path.
//! Any user whose install writes the same layout under GROK_HOME, ~/.grok or
//! XDG_DATA_HOME/grok is covered without machine-specific paths.
//! Never open auth stores, credential files, or conversation transcripts.
use std::path::{Path, PathBuf};

const SNAPSHOTS: &[&str] = &["quota.json", "billing.json", "credits.json", "usage.json"];

pub(crate) fn homes() -> Vec<PathBuf> {
    homes_for(crate::home_dir_path().ok().as_deref())
}

pub(crate) fn homes_for(user_home: Option<&Path>) -> Vec<PathBuf> {
    let mut homes = Vec::new();
    push_home(
        &mut homes,
        std::env::var_os("GROK_HOME")
            .filter(|value| !value.is_empty())
            .map(PathBuf::from),
    );
    if let Some(home) = user_home {
        push_home(&mut homes, Some(home.join(".grok")));
    }
    if let Some(xdg) = std::env::var_os("XDG_DATA_HOME").filter(|value| !value.is_empty()) {
        let path = PathBuf::from(xdg);
        if path.is_absolute() {
            push_home(&mut homes, Some(path.join("grok")));
        }
    }
    homes
}

pub(crate) fn present_for(user_home: Option<&Path>) -> bool {
    homes_for(user_home).iter().any(|home| {
        home.join("logs").is_dir()
            || home.join("sessions").is_dir()
            || home.join("agent-host-daemon").is_dir()
            || home.join("build-desktop").is_dir()
            || home.join("bin").is_dir()
    })
}

pub(crate) fn cli_bins() -> Vec<PathBuf> {
    cli_bins_for(crate::home_dir_path().ok().as_deref())
}

pub(crate) fn cli_bins_for(user_home: Option<&Path>) -> Vec<PathBuf> {
    homes_for(user_home)
        .into_iter()
        .map(|home| home.join("bin"))
        .collect()
}

pub(crate) fn quota_files() -> Vec<PathBuf> {
    let mut files = Vec::new();
    for home in homes() {
        collect_quota_files(&home, &mut files);
    }
    files.sort();
    files.dedup();
    files
}

pub(crate) fn usage_roots() -> Vec<PathBuf> {
    let mut roots = Vec::new();
    for home in homes() {
        for relative in ["sessions", "agent-host-daemon/sessions"] {
            let path = home.join(relative);
            if path.is_dir() && !roots.contains(&path) {
                roots.push(path);
            }
        }
    }
    roots
}

// Desktop Grok Build keeps agent-host-daemon / build-desktop and may omit the
// official logs/ and sessions/ layout. Quota still comes from CLI or billing files.
pub(crate) fn desktop_fork() -> bool {
    let homes = homes();
    let fork = homes.iter().any(|home| {
        home.join("agent-host-daemon").is_dir() || home.join("build-desktop").is_dir()
    });
    let official = homes.iter().any(|home| {
        home.join("logs").is_dir() || home.join("sessions").is_dir()
    });
    fork && !official
}

fn push_home(homes: &mut Vec<PathBuf>, path: Option<PathBuf>) {
    let Some(path) = path.filter(|path| !path.as_os_str().is_empty()) else {
        return;
    };
    if !homes.iter().any(|home| home == &path) {
        homes.push(path);
    }
}

fn collect_quota_files(home: &Path, files: &mut Vec<PathBuf>) {
    collect_logs(&home.join("logs"), files);
    let daemon = home.join("agent-host-daemon");
    push_file(&daemon.join("daemon.log"), files);
    collect_logs_ext(&daemon, "log", files);
    collect_logs(&daemon.join("logs"), files);
    for dir in [
        home.to_path_buf(),
        home.join("logs"),
        daemon,
        home.join("build-desktop"),
    ] {
        for name in SNAPSHOTS {
            push_file(&dir.join(name), files);
        }
    }
}

fn collect_logs(dir: &Path, files: &mut Vec<PathBuf>) {
    collect_logs_ext(dir, "jsonl", files);
    collect_logs_ext(dir, "log", files);
}

fn collect_logs_ext(dir: &Path, ext: &str, files: &mut Vec<PathBuf>) {
    let Ok(entries) = std::fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        let Some(name) = path.file_name().and_then(|name| name.to_str()) else {
            continue;
        };
        if name.ends_with(&format!(".{ext}")) || (ext == "jsonl" && name.contains(".jsonl")) {
            push_file(&path, files);
        }
    }
}

fn push_file(path: &Path, files: &mut Vec<PathBuf>) {
    if path.is_file() && !files.iter().any(|seen| seen == path) {
        files.push(path.to_path_buf());
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn discovers_official_and_desktop_quota_paths_under_grok_home() {
        let root = std::env::temp_dir().join(format!(
            "tt-grok-paths-{}-{}",
            std::process::id(),
            crate::unix_timestamp()
        ));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("logs")).unwrap();
        fs::create_dir_all(root.join("sessions/app/sess-1")).unwrap();
        fs::create_dir_all(root.join("agent-host-daemon/sessions/desk-1")).unwrap();
        fs::create_dir_all(root.join("agent-host-daemon/logs")).unwrap();
        fs::create_dir_all(root.join("build-desktop")).unwrap();
        fs::write(root.join("logs/unified.jsonl"), "{}\n").unwrap();
        fs::write(root.join("logs/billing.jsonl"), "{}\n").unwrap();
        fs::write(root.join("agent-host-daemon/daemon.log"), "ok\n").unwrap();
        fs::write(root.join("agent-host-daemon/logs/credits.jsonl"), "{}\n").unwrap();
        fs::write(root.join("build-desktop/quota.json"), "{}\n").unwrap();
        fs::write(root.join("sessions/app/sess-1/updates.jsonl"), "{}\n").unwrap();
        let previous = std::env::var_os("GROK_HOME");
        std::env::set_var("GROK_HOME", &root);
        let files = quota_files();
        let roots = usage_roots();
        match previous {
            Some(value) => std::env::set_var("GROK_HOME", value),
            None => std::env::remove_var("GROK_HOME"),
        }
        assert!(files.iter().any(|path| path.ends_with("logs/unified.jsonl")));
        assert!(files.iter().any(|path| path.ends_with("logs/billing.jsonl")));
        assert!(files
            .iter()
            .any(|path| path.ends_with("agent-host-daemon/daemon.log")));
        assert!(files
            .iter()
            .any(|path| path.ends_with("agent-host-daemon/logs/credits.jsonl")));
        assert!(files
            .iter()
            .any(|path| path.ends_with("build-desktop/quota.json")));
        assert!(roots.iter().any(|path| path.ends_with("sessions")));
        assert!(roots
            .iter()
            .any(|path| path.ends_with("agent-host-daemon/sessions")));
        let _ = fs::remove_dir_all(root);
    }
}
