//! Updates use the public release assets already published for each platform.
//! The webview supplies only the version the user chose, never a URL or path.
#[cfg(target_os = "macos")]
pub(crate) mod macos;
#[cfg(windows)]
mod windows;

use reqwest::{Client, Url};
use serde::Serialize;
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::io::AsyncWriteExt;

const LATEST: &str = "https://api.github.com/repos/Dreamfutura-Stephen/TokenTier/releases/latest";
const RELEASES: &str = "https://github.com/Dreamfutura-Stephen/TokenTier/releases/download";
const MAX_SIZE: u64 = 256 * 1024 * 1024;
const MAC: &str = "macOS-Universal.dmg";
const WINDOWS: &str = "Windows-x64-Setup.exe";
static INSTALL: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

#[derive(Serialize, Debug)]
pub struct Update {
    version: String,
    installable: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    notes: Option<String>,
    #[serde(skip)]
    asset: Option<Asset>,
}

#[derive(Debug)]
struct Asset {
    name: String,
    url: String,
    size: u64,
    sha256: String,
}

fn platform() -> Option<&'static str> {
    if cfg!(target_os = "macos") {
        Some(MAC)
    } else if cfg!(all(windows, target_arch = "x86_64")) {
        Some(WINDOWS)
    } else {
        None
    }
}

fn asset_for(release: &Value, version: &str, suffix: &str) -> Option<Asset> {
    let name = format!("TokenTier-{version}-{suffix}");
    let url = format!("{RELEASES}/{}/{name}", release["tag_name"].as_str()?);
    let item = release["assets"]
        .as_array()?
        .iter()
        .find(|a| a["name"] == name)?;
    let size = item["size"].as_u64()?;
    let digest = item["digest"].as_str()?.strip_prefix("sha256:")?;
    if item["state"] != "uploaded"
        || item["browser_download_url"] != url
        || !(1..=MAX_SIZE).contains(&size)
        || digest.len() != 64
        || !digest.bytes().all(|b| b.is_ascii_hexdigit())
    {
        return None;
    }
    Some(Asset {
        name,
        url,
        size,
        sha256: digest.to_ascii_lowercase(),
    })
}

// Cargo and Tauri encode a fourth, numeric hotfix component as build metadata.
// Public tags and installer names always use dots.
fn public_version(version: &str) -> String {
    version.replace('+', ".")
}

fn version_key(version: &str) -> Result<[u64; 4], &'static str> {
    let mut parts = version.split('.');
    let mut key = [0; 4];
    for (i, number) in key.iter_mut().enumerate() {
        let Some(part) = parts.next() else {
            return if i == 3 { Ok(key) } else { Err("unavailable") };
        };
        if !part.bytes().all(|b| b.is_ascii_digit()) || (part.len() > 1 && part.starts_with('0')) {
            return Err("unavailable");
        }
        *number = part.parse().map_err(|_| "unavailable")?;
    }
    if parts.next().is_some() {
        return Err("unavailable");
    }
    Ok(key)
}

fn parse_release(
    release: &Value,
    current: &str,
    suffix: Option<&str>,
) -> Result<Option<Update>, &'static str> {
    let draft = release["draft"].as_bool().ok_or("unavailable")?;
    let prerelease = release["prerelease"].as_bool().ok_or("unavailable")?;
    if draft || prerelease {
        return Ok(None);
    }
    let tag = release["tag_name"].as_str().ok_or("unavailable")?;
    let version = tag.strip_prefix('v').unwrap_or(tag);
    if version.contains(['-', '+']) {
        return Ok(None);
    }
    if version_key(version)? <= version_key(&public_version(current))? {
        return Ok(None);
    }
    let asset = suffix.and_then(|suffix| asset_for(release, version, suffix));
    Ok(Some(Update {
        version: version.into(),
        installable: asset.is_some(),
        notes: release["body"]
            .as_str()
            .map(str::trim)
            .filter(|body| !body.is_empty())
            .map(str::to_owned),
        asset,
    }))
}

fn github_url(url: &Url) -> bool {
    url.scheme() == "https"
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none()
        && matches!(
            url.host_str(),
            Some(
                "github.com"
                    | "release-assets.githubusercontent.com"
                    | "objects.githubusercontent.com"
            )
        )
}

fn client() -> Result<Client, &'static str> {
    Client::builder()
        .user_agent(concat!("TokenTier/", env!("CARGO_PKG_VERSION")))
        .https_only(true)
        .connect_timeout(Duration::from_secs(10))
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() < 4 && github_url(attempt.url()) {
                attempt.follow()
            } else {
                attempt.stop()
            }
        }))
        .build()
        .map_err(|_| "network")
}

async fn latest(client: &Client, current: &str) -> Result<Option<Update>, &'static str> {
    let mut response = client
        .get(LATEST)
        .header("Accept", "application/vnd.github+json")
        .timeout(Duration::from_secs(15))
        .send()
        .await
        .map_err(|_| "network")?;
    if response.status() != 200 || response.url().as_str() != LATEST {
        return Err("network");
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| "network")? {
        if bytes.len() + chunk.len() > 1024 * 1024 {
            return Err("unavailable");
        }
        bytes.extend_from_slice(&chunk);
    }
    let data = serde_json::from_slice(&bytes).map_err(|_| "unavailable")?;
    parse_release(&data, current, platform())
}

#[tauri::command]
pub async fn check_app_update(
    window: tauri::Window,
    app: tauri::AppHandle,
) -> Result<Option<Update>, &'static str> {
    if window.label() != "main" {
        return Err("unavailable");
    }
    latest(&client()?, &app.package_info().version.to_string()).await
}

// Allocate a fresh, private directory. Never open a previous download for writing.
struct Staging(PathBuf);

impl Staging {
    fn new() -> Result<Self, &'static str> {
        let nonce = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| "install")?
            .as_nanos();
        let dir =
            std::env::temp_dir().join(format!("tokentier-update-{}-{nonce}", std::process::id()));
        let mut builder = std::fs::DirBuilder::new();
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            builder.mode(0o700);
        }
        builder.create(&dir).map_err(|_| "install")?;
        Ok(Self(dir))
    }

    // System installers may read their source asynchronously after we return.
    fn keep(mut self) {
        self.0.clear();
    }
}

impl Drop for Staging {
    fn drop(&mut self) {
        if !self.0.as_os_str().is_empty() {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }
}

async fn download(
    client: &Client,
    asset: &Asset,
    file: &Path,
    progress: impl Fn(u8),
) -> Result<(), &'static str> {
    let mut response = client
        .get(&asset.url)
        .timeout(Duration::from_secs(300))
        .send()
        .await
        .map_err(|_| "network")?;
    if response.status() != 200 || !github_url(response.url()) {
        return Err("network");
    }
    if response.content_length().is_some_and(|n| n != asset.size) {
        return Err("verify");
    }
    let mut output = tokio::fs::OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(file)
        .await
        .map_err(|_| "install")?;
    let mut received = 0;
    let mut last = 0;
    while let Some(chunk) = response.chunk().await.map_err(|_| "network")? {
        received += chunk.len() as u64;
        if received > asset.size {
            return Err("verify");
        }
        output.write_all(&chunk).await.map_err(|_| "install")?;
        let percent = (received * 100 / asset.size) as u8;
        if percent > last {
            progress(percent);
            last = percent;
        }
    }
    if received != asset.size {
        return Err("verify");
    }
    output.flush().await.map_err(|_| "install")
}

#[cfg(target_os = "macos")]
fn verify(path: &Path, digest: &str) -> Result<(), &'static str> {
    let out = std::process::Command::new("/usr/bin/shasum")
        .env_clear()
        .args(["-a", "256", "--"])
        .arg(path)
        .output()
        .map_err(|_| "verify")?;
    if !out.status.success()
        || out.stdout.split(|b| b.is_ascii_whitespace()).next() != Some(digest.as_bytes())
    {
        return Err("verify");
    }
    Ok(())
}

fn install(asset: Asset, stage: Staging, version: String) -> Result<&'static str, &'static str> {
    let path = stage.0.join(asset.name);
    #[cfg(target_os = "macos")]
    {
        verify(&path, &asset.sha256)?;
        if macos::install(&path, &version)? {
            return Ok("restarting");
        }
        stage.keep();
        Ok("installer")
    }
    #[cfg(windows)]
    {
        let _ = version;
        windows::launch(&path, &asset.sha256)?;
        stage.keep();
        Ok("installer")
    }
    #[cfg(not(any(target_os = "macos", windows)))]
    {
        let _ = (path, version);
        Err("unavailable")
    }
}

// If the offer changed since the click, return the same payload as a check.
// The user must confirm the replacement before we download anything.
#[derive(Serialize)]
#[serde(untagged)]
pub enum InstallResult {
    Started(&'static str),
    Rechecked(Option<Update>),
}

#[tauri::command]
pub async fn install_app_update(
    window: tauri::Window,
    app: tauri::AppHandle,
    version: String,
) -> Result<InstallResult, &'static str> {
    if window.label() != "main" {
        return Err("unavailable");
    }
    let _lock = INSTALL.try_lock().map_err(|_| "unavailable")?;
    let client = client()?;
    let asset = match latest(&client, &app.package_info().version.to_string()).await? {
        Some(Update {
            version: latest,
            asset: Some(asset),
            ..
        }) if latest == version => asset,
        release => return Ok(InstallResult::Rechecked(release)),
    };
    let stage = Staging::new()?;
    download(&client, &asset, &stage.0.join(&asset.name), |percent| {
        let _ = window.emit("app-update-progress", percent);
    })
    .await?;
    let outcome = tauri::async_runtime::spawn_blocking(move || install(asset, stage, version))
        .await
        .map_err(|_| "install")??;
    if outcome == "restarting" || cfg!(windows) {
        app.exit(0);
    }
    Ok(InstallResult::Started(outcome))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn release(tag: &str) -> Value {
        let assets = [MAC, WINDOWS].map(|suffix| {
            let name = format!("TokenTier-{}-{suffix}", tag.trim_start_matches('v'));
            json!({"name":name, "browser_download_url":format!("{RELEASES}/{tag}/{name}"),
                "state":"uploaded","size":42,"digest":format!("sha256:{}", "a".repeat(64))})
        });
        json!({"tag_name":tag,"draft":false,"prerelease":false,"assets":assets})
    }

    #[test]
    fn stable_upgrades_only_in_semantic_order() {
        for tag in ["v1.3.1", "v1.2.99", "v1.4.1-rc.1", "v2.0.0+test"] {
            assert!(parse_release(&release(tag), "1.3.1", Some(MAC))
                .unwrap()
                .is_none());
        }
        for flag in ["draft", "prerelease"] {
            let mut data = release("v2.0.0");
            data[flag] = Value::Null;
            assert!(parse_release(&data, "1.3.1", Some(MAC)).is_err());
            data[flag] = json!(true);
            assert!(parse_release(&data, "1.3.1", Some(MAC)).unwrap().is_none());
        }
        for tag in ["v1.10.0", "1.3.12", "v2.0.0"] {
            let data = release(tag);
            for suffix in [MAC, WINDOWS] {
                let update = parse_release(&data, "1.3.9", Some(suffix))
                    .unwrap()
                    .unwrap();
                assert!(update.asset.as_ref().unwrap().name.ends_with(suffix));
                assert_eq!(
                    json!(update),
                    json!({"version":tag.trim_start_matches('v'),"installable":true})
                );
            }
        }
        assert!(parse_release(&json!({}), "1.3.1", Some(MAC)).is_err());
        for tag in ["v1.4.0/other", "v1.4", "garbage"] {
            assert!(parse_release(&release(tag), "1.3.1", Some(MAC)).is_err());
        }
    }

    #[test]
    fn rechecked_offers_use_the_check_response_without_exposing_assets() {
        let offer = parse_release(&release("v1.6.4"), "1.6.2", Some(MAC)).unwrap();
        let expected = serde_json::to_value(&offer).unwrap();
        assert!(expected.get("asset").is_none());
        assert_eq!(
            serde_json::to_value(InstallResult::Rechecked(offer)).unwrap(),
            expected
        );
        assert_eq!(
            serde_json::to_value(InstallResult::Rechecked(None)).unwrap(),
            Value::Null
        );
        assert_eq!(
            serde_json::to_value(InstallResult::Started("installer")).unwrap(),
            "installer"
        );
    }

    #[test]
    fn compare_hotfixes_numerically_and_keep_the_exact_download_version() {
        for (current, tag, newer) in [
            ("1.6.2", "v1.6.4", true),
            ("1.6.3", "v1.6.3.1", true),
            ("1.6.3+1", "v1.6.3.1", false),
            ("1.6.3+1", "v1.6.3", false),
            ("1.6.3+1", "v1.6.4", true),
            ("1.6.3.9", "v1.6.3.10", true),
            ("1.6.4", "v1.6.3.10", false),
        ] {
            let result = parse_release(&release(tag), current, Some(MAC)).unwrap();
            assert_eq!(result.is_some(), newer);
            if let Some(update) = result {
                assert_eq!(update.version, &tag[1..]);
                assert!(update.installable);
            }
        }
        for tag in [
            "v1.6.3.",
            "v1.6.3.01",
            "v1.6.3.2.1",
            "v1.6.3.x",
            "v1.6.3.1/path",
        ] {
            assert!(parse_release(&release(tag), "1.6.3", None).is_err());
        }
    }

    #[test]
    fn notes_belong_to_the_offered_release_even_without_an_installer() {
        let mut data = release("v1.6.3");
        let body = "## 中文\n修复积分显示\n\n## English\nFix credit reporting";
        data["body"] = json!(body);
        for suffix in [Some(MAC), Some(WINDOWS), None] {
            let update = parse_release(&data, "1.6.2", suffix).unwrap().unwrap();
            assert_eq!(
                json!(update),
                json!({"version":"1.6.3", "installable":suffix.is_some(), "notes":body})
            );
        }
        for empty in [Value::Null, json!("  "), json!({})] {
            data["body"] = empty;
            let update = parse_release(&data, "1.6.2", Some(MAC)).unwrap().unwrap();
            assert!(update.notes.is_none() && update.installable);
        }
    }

    #[test]
    fn no_automatic_install_without_matching_platform_url_and_digest() {
        let data = release("v1.4.0");
        assert!(
            !parse_release(&data, "1.3.1", None)
                .unwrap()
                .unwrap()
                .installable
        );
        for (field, value) in [
            ("name", json!("other.dmg")),
            ("state", json!("pending")),
            (
                "browser_download_url",
                json!("https://github.com/another/repo"),
            ),
            ("size", json!(0)),
            ("size", json!(MAX_SIZE + 1)),
            ("digest", json!(null)),
            ("digest", json!(format!("sha256:{}", "g".repeat(64)))),
        ] {
            let mut data = data.clone();
            data["assets"][0][field] = value;
            let update = parse_release(&data, "1.3.1", Some(MAC)).unwrap().unwrap();
            assert!(!update.installable && update.asset.is_none());
        }
        for url in [
            "http://github.com/",
            "https://github.com:8443/",
            "https://github.com.evil.local/",
            "https://example.net@github.com/",
        ] {
            assert!(!github_url(&Url::parse(url).unwrap()));
        }
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn rejects_modified_files_and_removes_incomplete_downloads() {
        let stage = Staging::new().unwrap();
        let file = stage.0.join("Test File.dmg");
        std::fs::write(&file, b"abc").unwrap();
        let expected = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
        verify(&file, expected).unwrap();
        std::fs::write(&file, b"changed").unwrap();
        assert_eq!(verify(&file, expected), Err("verify"));
        drop(stage);
        assert!(!file.exists());
    }

    // Exercise the same GitHub metadata request as the startup and About checks.
    // This smoke test never downloads or launches installers.
    #[tokio::test]
    #[ignore = "requires network and a published GitHub release"]
    async fn live_release_check() {
        let client = client().unwrap();
        let release = latest(&client, "1.3.0").await.unwrap().unwrap();
        println!(
            "v1.3.0 → v{} (installable: {})",
            release.version, release.installable
        );
        if platform().is_some() {
            assert!(release.installable);
        }
        assert!(latest(&client, &release.version).await.unwrap().is_none());
    }

    // Opt-in smoke test downloads public installers to a disposable folder.
    // It never invokes either installer or replaces the running app.
    #[cfg(target_os = "macos")]
    #[tokio::test]
    #[ignore = "requires network and a published GitHub release"]
    async fn live_release_downloads() {
        let client = client().unwrap();
        let release = latest(&client, "0.0.0").await.unwrap().unwrap();
        let data: Value = client
            .get(LATEST)
            .send()
            .await
            .unwrap()
            .json()
            .await
            .unwrap();
        assert!(parse_release(&data, &release.version, platform())
            .unwrap()
            .is_none());
        for suffix in [MAC, WINDOWS] {
            let asset = asset_for(&data, &release.version, suffix).unwrap();
            let stage = Staging::new().unwrap();
            let file = stage.0.join(&asset.name);
            let last = std::sync::atomic::AtomicU8::new(0);
            download(&client, &asset, &file, |pct| {
                assert!(last.swap(pct, std::sync::atomic::Ordering::Relaxed) < pct);
            })
            .await
            .unwrap();
            assert_eq!(last.into_inner(), 100);
            verify(&file, &asset.sha256).unwrap();
            println!("Verified {} ({} bytes)", asset.name, asset.size);
        }
    }
}
