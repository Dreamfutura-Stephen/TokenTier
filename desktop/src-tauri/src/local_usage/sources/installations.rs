//! Presence hints only. Never read third-party files, inspect credentials,
//! run commands, enumerate projects or contact local / remote services.
use std::path::{Path, PathBuf};

pub(super) struct Locations {
    config: PathBuf,
    home: PathBuf,
    bins: Vec<PathBuf>,
    apps: Vec<PathBuf>,
}

impl Locations {
    pub(super) fn new(home: &Path) -> Self {
        let mut bins = crate::island_quota::command_paths();
        let mut apps = Vec::new();
        if cfg!(target_os = "macos") {
            apps.extend([PathBuf::from("/Applications"), home.join("Applications")]);
        }
        if cfg!(windows) {
            bins.push(home.join("AppData/Roaming/npm"));
            apps.push(home.join("AppData/Local/Programs"));
            apps.extend(
                ["ProgramFiles", "ProgramFiles(x86)"]
                    .iter()
                    .filter_map(std::env::var_os)
                    .map(PathBuf::from),
            );
        }
        // Do not probe UNC network shares included in the system PATH.
        for roots in [&mut bins, &mut apps] {
            roots.retain(|p| {
                let name = p.to_string_lossy();
                p.is_absolute() && !name.starts_with(r"\\") && !name.starts_with("//")
            });
            roots.sort();
            roots.dedup();
        }
        Self {
            config: super::config_dir(home),
            home: home.to_owned(),
            bins,
            apps,
        }
    }

    pub(super) fn found(&self, id: &str) -> bool {
        let (name, files): (&str, &[&str]) = match id {
            "magpie" => ("Magpie", &["config.toml", "config.json"]),
            "cc-switch" => ("CC Switch", &["settings.json"]),
            "new-api" => ("New API", &["new-api.db", "one-api.db"]),
            "one-api" => ("One API", &["one-api.db"]),
            "one-hub" => ("One Hub", &["one-hub.db", "one-api.db"]),
            "done-hub" => ("Done Hub", &["done-hub.db", "one-api.db"]),
            "sub2api" => ("Sub2API", &["config.yaml"]),
            "litellm" => ("LiteLLM", &["config.yaml", "proxy_config.yaml"]),
            // A generic Vercel install does not prove AI Gateway usage.
            // Both hosted services require an explicit manual selection.
            _ => return false,
        };
        let user = self.home.join(format!(".{id}"));
        let config = self.config.join(id);
        files
            .iter()
            .any(|file| config.join(file).is_file() || user.join(file).is_file())
            || self.apps.iter().any(|root| {
                root.join(format!("{name}.app/Contents/Info.plist"))
                    .is_file()
                    || [id, name]
                        .iter()
                        .any(|exe| root.join(name).join(format!("{exe}.exe")).is_file())
            })
            || self.bins.iter().any(|bin| executable(bin, id))
    }
}

fn executable(bin: &Path, name: &str) -> bool {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        bin.join(name)
            .metadata()
            .is_ok_and(|m| m.is_file() && m.permissions().mode() & 0o111 != 0)
    }
    #[cfg(windows)]
    {
        ["exe", "cmd", "bat"]
            .iter()
            .any(|ext| bin.join(format!("{name}.{ext}")).is_file())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn evidence_does_not_require_log_data_or_cloud_keys() {
        let home = std::env::temp_dir().join(format!("tt-detect-{}", std::process::id()));
        let config = home.join("config");
        let app = home.join("apps");
        let bin = home.join("bin");
        let locations = Locations {
            home: home.clone(),
            config: config.clone(),
            apps: vec![app.clone()],
            bins: vec![bin.clone()],
        };
        for dir in [
            &bin,
            &config.join("one-api"),
            &config.join("litellm"),
            &app.join("Magpie.app/Contents"),
            &app.join("CC Switch"),
        ] {
            std::fs::create_dir_all(dir).unwrap();
        }
        for file in [
            config.join("litellm/config.yaml"),
            app.join("Magpie.app/Contents/Info.plist"),
            app.join("CC Switch/cc-switch.exe"),
        ] {
            std::fs::write(file, [0xff]).unwrap();
        }
        for name in ["new-api", "vercel", "openrouter"] {
            let path = bin.join(format!("{name}{}", std::env::consts::EXE_SUFFIX));
            std::fs::write(&path, b"").unwrap();
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                std::fs::set_permissions(path, std::fs::Permissions::from_mode(0o755)).unwrap();
            }
        }
        for id in ["magpie", "cc-switch", "litellm", "new-api"] {
            assert!(locations.found(id), "{id}");
        }
        for id in ["one-api", "openrouter", "vercel", "unknown"] {
            assert!(!locations.found(id), "{id}");
        }
        std::fs::remove_dir_all(home).unwrap();
    }
}
