//! Explicit, single-flight report generation. UI input is stdin only, never a
//! command, a model name, a filename, or a provider endpoint.
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    env, fs,
    path::{Path, PathBuf},
    process::Stdio,
    sync::Mutex,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tokio::{
    io::{AsyncRead, AsyncReadExt, AsyncWriteExt},
    process::Command,
    sync::oneshot,
};

type Outcome<T> = Result<T, &'static str>;

#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Agent {
    Codex,
    Claude,
}

#[derive(Serialize)]
pub struct Availability {
    id: Agent,
    version: String,
    supported: bool,
}

#[derive(Deserialize, Serialize, Debug)]
#[serde(deny_unknown_fields)]
pub struct Report {
    summary: String,
    findings: Vec<Finding>,
    recommendations: Vec<String>,
    limitations: Vec<String>,
}

#[derive(Deserialize, Serialize, Debug)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Finding {
    title: String,
    analysis: String,
    evidence_ids: Vec<String>,
}

fn schema() -> String {
    let string_list = json!({"type":"array","items":{"type":"string"}});
    json!({
      "type":"object","additionalProperties":false,
      "required":["summary","findings","recommendations","limitations"],
      "properties":{
        "summary":{"type":"string"},
        "findings":{"type":"array","items":{
          "type":"object","additionalProperties":false,
          "required":["title","analysis","evidenceIds"],
          "properties":{"title":{"type":"string"},"analysis":{"type":"string"},"evidenceIds":string_list}
        }},
        "recommendations":string_list,"limitations":string_list
      }
    }).to_string()
}

struct Workspace(PathBuf);
impl Workspace {
    fn new() -> Outcome<Self> {
        let stamp = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| "failed")?
            .as_nanos();
        let dir = env::temp_dir().join(format!("tokentier-report-{}-{stamp}", std::process::id()));
        let mut create = fs::DirBuilder::new();
        #[cfg(unix)]
        {
            use std::os::unix::fs::DirBuilderExt;
            create.mode(0o700);
        }
        create.create(&dir).map_err(|_| "failed")?;
        Ok(Self(dir))
    }
}
impl Drop for Workspace {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn local_path(p: &Path) -> bool {
    p.is_absolute()
        && !p.to_string_lossy().starts_with(r"\\")
        && !p.to_string_lossy().starts_with("//")
}

// The report process may use a separate profile. The collector must keep
// reading the user's original Claude history, even during a report run.
fn report_profile(report: Option<PathBuf>, user: Option<PathBuf>) -> Outcome<Option<PathBuf>> {
    let specified = |path: &PathBuf| !path.as_os_str().is_empty();
    let override_dir = report.filter(specified);
    if let Some(dir) = &override_dir {
        if !local_path(dir) || !dir.join("settings.json").is_file() {
            return Err("claude_config");
        }
    }
    let dir = override_dir.or_else(|| user.filter(specified));
    if dir.as_deref().is_some_and(|p| !local_path(p)) {
        return Err("claude_config");
    }
    Ok(dir)
}

// A stale relay domain can turn into an HTML landing page. Check before
// starting the authenticated CLI. Never follow redirects or send its key.
async fn check_claude_endpoint(path: &Path) -> Outcome<()> {
    if !path.try_exists().map_err(|_| "claude_config")? {
        return Ok(());
    }
    let (endpoint, _) = crate::local_channels::read_config(path, |raw| {
        let settings: Value = serde_json::from_str(raw).ok()?;
        match &settings["env"]["ANTHROPIC_BASE_URL"] {
            Value::Null => Some(None),
            Value::String(url) => Some(Some(url.clone())),
            _ => None,
        }
    })
    .ok_or("claude_config")?;
    let Some(endpoint) = endpoint else {
        return Ok(());
    };
    let root = crate::relay_quota::root(&endpoint).map_err(|_| "claude_config")?;
    let response = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(8))
        .build()
        .map_err(|_| "claude_network")?
        .get(format!("{root}/v1/models"))
        .send()
        .await
        .map_err(|_| "claude_network")?;
    // An unauthenticated 401 or an unsupported listing does not imply
    // that a provider cannot handle authenticated Messages requests.
    if response.status().is_redirection()
        || (response.status().is_success()
            && response
                .headers()
                .get(reqwest::header::CONTENT_TYPE)
                .and_then(|v| v.to_str().ok())
                .is_some_and(|s| s.to_ascii_lowercase().starts_with("text/html")))
    {
        return Err("claude_endpoint");
    }
    Ok(())
}

fn paths() -> Vec<PathBuf> {
    let mut paths = crate::island_quota::command_paths();
    #[cfg(target_os = "macos")]
    paths.push("/Applications/Codex.app/Contents/Resources".into());
    #[cfg(windows)]
    if let Some(base) = env::var_os("APPDATA") {
        paths.push(PathBuf::from(base).join("npm"));
    }
    paths.retain(|p| local_path(p));
    paths
}

impl Agent {
    fn binary(self) -> Outcome<PathBuf> {
        let name = match self {
            Self::Codex => "codex",
            Self::Claude => "claude",
        };
        for root in paths() {
            let file = root.join(format!("{name}{}", env::consts::EXE_SUFFIX));
            if file.is_file() {
                return Ok(file);
            }
            // npm's Windows .cmd shim requires a shell. Prefer its packaged
            // native executable and never execute a batch file.
            #[cfg(windows)]
            if matches!(self, Self::Codex) {
                let arch = env::consts::ARCH;
                let suffix = if arch == "aarch64" { "arm64" } else { "x64" };
                let module = root.join("node_modules/@openai/codex");
                let packaged = module.join(format!("node_modules/@openai/codex-win32-{suffix}"));
                for base in [module, packaged] {
                    let exe = base.join(format!("vendor/{arch}-pc-windows-msvc/codex/codex.exe"));
                    if exe.is_file() {
                        return Ok(exe);
                    }
                }
            }
        }
        Err("missing")
    }

    // Conservative lower bounds for the isolation switches used here.
    fn supported(self, version: &str) -> bool {
        let nums = version
            .split('.')
            .map(str::parse::<u32>)
            .collect::<Result<Vec<_>, _>>();
        match nums.as_deref() {
            Ok([a, b, c]) => match self {
                Self::Codex => *a == 0 && *b >= 162,
                Self::Claude => *a == 2 && (*b, *c) >= (1, 87),
            },
            _ => false,
        }
    }

    async fn inspect(self, bin: &Path, dir: &Path) -> Availability {
        let mut probe = command(bin, dir);
        probe.arg("--version");
        let version = tokio::time::timeout(Duration::from_secs(8), execute(probe, "", None))
            .await
            .ok()
            .and_then(Result::ok)
            .and_then(|s| {
                s.split_whitespace()
                    .find(|word| {
                        word.len() <= 24 && word.chars().all(|c| c.is_ascii_digit() || c == '.')
                    })
                    .map(str::to_string)
            })
            .unwrap_or_default();
        Availability {
            id: self,
            supported: self.supported(&version),
            version,
        }
    }

    fn generate(self, bin: &Path, dir: &Path, claude_user_settings: bool) -> Outcome<Command> {
        let mut cmd = command(bin, dir);
        match self {
            Self::Codex => {
                // --ignore-user-config leaves the CLI's own authentication intact.
                fs::write(dir.join("schema.json"), schema()).map_err(|_| "failed")?;
                cmd.args([
                    "exec",
                    "--ephemeral",
                    "--skip-git-repo-check",
                    "--sandbox",
                    "read-only",
                    "--ignore-user-config",
                    "--ignore-rules",
                    "--output-schema",
                    "schema.json",
                    "-c",
                    "project_doc_max_bytes=0",
                    "-c",
                    "web_search=\"disabled\"",
                    "-c",
                    "features.shell_tool=false",
                    "-c",
                    "features.view_image=false",
                    "-c",
                    "features.apps=false",
                    "-c",
                    "features.plugins=false",
                    "-c",
                    "features.multi_agent=false",
                    "-c",
                    "features.hooks=false",
                    "-c",
                    "features.skip_host_skill_discovery=true",
                    "-c",
                    "features.memories=false",
                    "--json",
                    "-",
                ]);
            }
            Self::Claude => {
                // --bare also disables subscription/keychain login. Keep that
                // login available while explicitly disabling tools and hooks.
                let settings = json!({
                    "disableAllHooks": true,
                    "autoMemoryEnabled": false,
                    "claudeMdExcludes": ["**"]
                });
                // Claude Code otherwise retries a disconnected endpoint up to ten
                // times, hiding the transport error behind our three-minute limit.
                cmd.env("CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", "1")
                    .env("CLAUDE_CODE_MAX_RETRIES", "1");
                if claude_user_settings {
                    if let Some(profile) = report_profile(
                        env::var_os("TOKENTIER_REPORT_CLAUDE_CONFIG_DIR").map(PathBuf::from),
                        env::var_os("CLAUDE_CONFIG_DIR").map(PathBuf::from),
                    )? {
                        cmd.env("CLAUDE_CONFIG_DIR", profile);
                    }
                }
                cmd.args([
                    "--system-prompt",
                    "Analyze only the supplied TokenTier aggregates. Return the requested JSON. Do not use tools.",
                    "--print",
                    "--output-format",
                    "json",
                    "--tools",
                    "",
                    "--strict-mcp-config",
                    "--disable-slash-commands",
                    // Only the user may opt into a configured provider. Never load
                    // project or local settings from the launch directory.
                    "--setting-sources",
                    if claude_user_settings { "user" } else { "" },
                    "--settings",
                ])
                .arg(settings.to_string())
                .args(["--no-session-persistence", "--json-schema"])
                .arg(schema());
            }
        }
        Ok(cmd)
    }

    fn parse(self, raw: &str) -> Outcome<Report> {
        let value = match self {
            Self::Codex => {
                let mut last = None;
                for line in raw.lines().filter(|s| !s.trim().is_empty()) {
                    let row: Value = serde_json::from_str(line).map_err(|_| "invalid")?;
                    match row["type"].as_str() {
                        Some("turn.failed") => return Err(classify(line)),
                        Some("item.completed") if row["item"]["type"] == "agent_message" => {
                            last = row["item"]["text"].as_str().map(str::to_owned);
                        }
                        _ => {}
                    }
                }
                serde_json::from_str(&last.ok_or("invalid")?).map_err(|_| "invalid")?
            }
            Self::Claude => {
                let mut row: Value = serde_json::from_str(raw).map_err(|_| "invalid")?;
                if row["is_error"] == true {
                    return Err(classify(raw));
                }
                if row["structured_output"].is_object() {
                    row["structured_output"].take()
                } else {
                    serde_json::from_str(row["result"].as_str().ok_or("invalid")?)
                        .map_err(|_| "invalid")?
                }
            }
        };
        let report: Report = serde_json::from_value(value).map_err(|_| "invalid")?;
        if report.summary.trim().is_empty()
            || report.findings.iter().any(|f| f.evidence_ids.is_empty())
        {
            return Err("invalid");
        }
        Ok(report)
    }
}

fn command(bin: &Path, dir: &Path) -> Command {
    let mut cmd = Command::new(bin);
    cmd.current_dir(dir)
        .env_clear()
        .kill_on_drop(true)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    // Allow only normal home/keychain login, not ambient API keys, model
    // overrides, alternate base URLs, node preload scripts or startup hooks.
    for key in [
        "HOME",
        "USER",
        "LOGNAME",
        "LANG",
        "SystemRoot",
        "USERPROFILE",
        "LOCALAPPDATA",
        "APPDATA",
        "USERNAME",
        "ProgramData",
    ] {
        if let Some(v) = env::var_os(key) {
            cmd.env(key, v);
        }
    }
    if let Ok(path) = env::join_paths(paths()) {
        cmd.env("PATH", path);
    }
    for k in ["TMP", "TEMP", "TMPDIR"] {
        cmd.env(k, dir);
    }
    #[cfg(unix)]
    cmd.process_group(0);
    #[cfg(windows)]
    cmd.creation_flags(0x08000000);
    cmd
}

fn classify(text: &str) -> &'static str {
    let text = text.to_ascii_lowercase();
    if text.contains("request entity too large")
        || text.contains("payload too large")
        || text.contains("request too large")
    {
        "provider_limit"
    } else if [
        "certificate verify failed",
        "unable_to_get_issuer_cert",
        "unable to get local issuer",
        "certificate has expired",
    ]
    .iter()
    .any(|s| text.contains(s))
    {
        "tls"
    } else if [
        "connection error",
        "unable to connect to api",
        "und_err_socket",
        "econnreset",
        "econnrefused",
        "enotfound",
    ]
    .iter()
    .any(|s| text.contains(s))
    {
        "network"
    } else if [
        "quota",
        "usage limit",
        "credit balance",
        "rate limit",
        "429 too many",
    ]
    .iter()
    .any(|s| text.contains(s))
    {
        "quota"
    } else if [
        "401",
        "unauthorized",
        "authentication",
        "login",
        "log in",
        "not logged",
        "api key",
        "api_key",
    ]
    .iter()
    .any(|s| text.contains(s))
    {
        "auth"
    } else if [
        "unknown option",
        "unexpected argument",
        "unrecognized option",
    ]
    .iter()
    .any(|s| text.contains(s))
    {
        "unsupported"
    } else {
        "failed"
    }
}

async fn read_limited(input: impl AsyncRead + Unpin, cap: u64) -> Outcome<Vec<u8>> {
    let mut bytes = Vec::new();
    input
        .take(cap + 1)
        .read_to_end(&mut bytes)
        .await
        .map_err(|_| "failed")?;
    if bytes.len() as u64 > cap {
        Err("too_large")
    } else {
        Ok(bytes)
    }
}

fn kill_tree(pid: u32) {
    #[cfg(unix)]
    {
        extern "C" {
            fn kill(pid: i32, sig: i32) -> i32;
        }
        // Child is the leader of its own process group.
        unsafe {
            kill(-(pid as i32), 9);
        }
    }
    #[cfg(windows)]
    if let Some(root) = env::var_os("SystemRoot") {
        use std::os::windows::process::CommandExt;
        let _ = std::process::Command::new(PathBuf::from(root).join("System32/taskkill.exe"))
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .creation_flags(0x08000000)
            .output();
    }
}

struct ProcessGroup(u32);
impl Drop for ProcessGroup {
    fn drop(&mut self) {
        if self.0 != 0 {
            kill_tree(self.0);
        }
    }
}

async fn execute(mut cmd: Command, prompt: &str, task: Option<&str>) -> Outcome<String> {
    let mut child = cmd.spawn().map_err(|_| "failed")?;
    let mut group = ProcessGroup(child.id().ok_or("failed")?);
    if let Some(task) = task {
        if let Some(active) = ACTIVE.lock().unwrap().as_mut().filter(|a| a.id == task) {
            active.pid = Some(group.0);
        }
    }
    let mut input = child.stdin.take().ok_or("failed")?;
    let stdout = child.stdout.take().ok_or("failed")?;
    let stderr = child.stderr.take().ok_or("failed")?;
    let send = async move {
        let sent = input.write_all(prompt.as_bytes()).await.is_ok();
        drop(input);
        Ok(sent)
    };
    let (sent, out, err) = tokio::try_join!(
        send,
        read_limited(stdout, 1024 * 1024),
        read_limited(stderr, 128 * 1024)
    )?;
    let status = child.wait().await.map_err(|_| "failed")?;
    if task.is_some() {
        if let Some(active) = ACTIVE
            .lock()
            .unwrap()
            .as_mut()
            .filter(|a| a.pid == Some(group.0))
        {
            active.pid = None;
        }
    }
    group.0 = 0;
    let out = String::from_utf8_lossy(&out);
    if !status.success() || !sent {
        return Err(classify(&format!(
            "{out}\n{}",
            String::from_utf8_lossy(&err)
        )));
    }
    Ok(out.into_owned())
}

struct Active {
    id: String,
    cancel: Option<oneshot::Sender<()>>,
    pid: Option<u32>,
}
static ACTIVE: Mutex<Option<Active>> = Mutex::new(None);

pub fn shutdown() {
    if let Some(pid) = ACTIVE.lock().unwrap().as_ref().and_then(|a| a.pid) {
        kill_tree(pid);
    }
}

#[tauri::command]
pub fn cancel_report_cli(task_id: String) -> bool {
    ACTIVE
        .lock()
        .unwrap()
        .as_mut()
        .filter(|a| a.id == task_id)
        .and_then(|a| a.cancel.take())
        .is_some_and(|c| c.send(()).is_ok())
}

#[tauri::command]
pub async fn report_clis() -> Vec<Availability> {
    async fn probe(agent: Agent) -> Option<Availability> {
        let dir = Workspace::new().ok()?;
        let bin = agent.binary().ok()?;
        Some(agent.inspect(&bin, &dir.0).await)
    }
    let (a, b) = tokio::join!(probe(Agent::Codex), probe(Agent::Claude));
    a.into_iter().chain(b).collect()
}

#[tauri::command]
pub async fn run_report_cli(
    id: Agent,
    task_id: String,
    prompt: String,
    claude_user_settings: Option<bool>,
) -> Outcome<Report> {
    if task_id.is_empty() || task_id.len() > 128 || prompt.trim().is_empty() {
        return Err("invalid");
    }
    if prompt.len() > 256 * 1024 {
        return Err("too_large");
    }
    let (send, cancel) = oneshot::channel();
    {
        let mut slot = ACTIVE.lock().unwrap();
        if slot.is_some() {
            return Err("busy");
        }
        *slot = Some(Active {
            id: task_id.clone(),
            cancel: Some(send),
            pid: None,
        });
    }
    struct Reset;
    impl Drop for Reset {
        fn drop(&mut self) {
            *ACTIVE.lock().unwrap() = None;
        }
    }
    let _reset = Reset;
    let job = async {
        let dir = Workspace::new()?;
        let bin = id.binary()?;
        if !id.inspect(&bin, &dir.0).await.supported {
            return Err("unsupported");
        }
        let configured = claude_user_settings.unwrap_or(false);
        let cmd = id.generate(&bin, &dir.0, configured)?;
        if matches!(id, Agent::Claude) && configured {
            let profile = cmd
                .as_std()
                .get_envs()
                .find(|(key, _)| *key == "CLAUDE_CONFIG_DIR")
                .and_then(|(_, value)| value.map(PathBuf::from));
            let dir = match profile {
                Some(dir) => dir,
                None => crate::home_dir_path()
                    .map_err(|_| "claude_config")?
                    .join(".claude"),
            };
            check_claude_endpoint(&dir.join("settings.json")).await?;
        }
        execute(cmd, &prompt, Some(&task_id))
            .await
            .and_then(|raw| id.parse(&raw))
            .map_err(|error| match (id, configured, error) {
                (Agent::Claude, false, "auth") => "claude_login",
                (Agent::Claude, true, "auth") => "claude_auth",
                (Agent::Claude, true, "network") => "claude_network",
                _ => error,
            })
    };
    tokio::select! {
        biased;
        _=cancel=>Err("cancelled"),
        _=tokio::time::sleep(Duration::from_secs(180))=>Err("timeout"),
        result=job=>result,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> Value {
        json!({
            "summary":"Test",
            "findings":[{"title":"Activity","analysis":"Higher","evidenceIds":["E1"]}],
            "recommendations":["Inspect"], "limitations":[]
        })
    }

    #[test]
    fn supported_versions_and_only_known_agents() {
        assert!(Agent::Codex.supported("0.162.1"));
        assert!(Agent::Claude.supported("2.1.87"));
        assert!(!Agent::Codex.supported("0.110.1"));
        assert!(!Agent::Claude.supported("unknown"));
        for name in ["/bin/sh", "claude --help", "codex; echo", ""] {
            assert!(serde_json::from_value::<Agent>(json!(name)).is_err());
        }
    }

    #[test]
    fn report_profile_is_separate_and_never_falls_back_if_missing() {
        let dir = Workspace::new().unwrap();
        let history = dir.0.join("history");
        let resolve = |path| report_profile(path, Some(history.clone()));
        assert_eq!(resolve(None), Ok(Some(history.clone())));
        assert_eq!(resolve(Some(dir.0.clone())), Err("claude_config"));
        fs::write(dir.0.join("settings.json"), "{}").unwrap();
        assert_eq!(resolve(Some(dir.0.clone())), Ok(Some(dir.0.clone())));
        assert_eq!(resolve(Some("relative".into())), Err("claude_config"));
        assert_eq!(report_profile(None, None), Ok(None));
    }

    #[test]
    fn claude_user_settings_are_explicit_and_do_not_enable_project_tools() {
        let dir = Workspace::new().unwrap();
        for enabled in [false, true] {
            let cmd = Agent::Claude
                .generate(Path::new("claude"), &dir.0, enabled)
                .unwrap();
            let args: Vec<_> = cmd
                .as_std()
                .get_args()
                .map(|s| s.to_str().unwrap())
                .collect();
            assert!(args
                .windows(2)
                .any(|a| a == ["--setting-sources", if enabled { "user" } else { "" }]));
            assert!(args.windows(2).any(|a| a == ["--tools", ""]));
            assert!(args.contains(&"--strict-mcp-config"));
            let env: std::collections::HashMap<_, _> = cmd.as_std().get_envs().collect();
            assert_eq!(
                env[std::ffi::OsStr::new("CLAUDE_CODE_MAX_RETRIES")],
                Some(std::ffi::OsStr::new("1"))
            );
            if !enabled {
                assert!(!env.contains_key(std::ffi::OsStr::new("CLAUDE_CONFIG_DIR")));
            }
            assert!(args.iter().any(|a| a.contains(r#""disableAllHooks":true"#)));
        }
    }

    #[tokio::test]
    async fn both_adapters_handle_fixture_pipes() {
        // A synthetic executable verifies the data crosses stdin verbatim.
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let dir = Workspace::new().unwrap();
            let exe = dir.0.join("fixture");
            fs::write(&exe, "#!/bin/sh\n/bin/cat > received\n/bin/cat response\n").unwrap();
            fs::set_permissions(&exe, fs::Permissions::from_mode(0o700)).unwrap();
            for agent in [Agent::Codex, Agent::Claude] {
                let response = match agent {
                    Agent::Claude => json!({"structured_output":sample(),"is_error":false}),
                    Agent::Codex => {
                        json!({"type":"item.completed","item":{"type":"agent_message","text":sample().to_string()}})
                    }
                };
                fs::write(dir.0.join("response"), response.to_string()).unwrap();
                let cmd = agent.generate(&exe, &dir.0, false).unwrap();
                let prompt = "fixture\n\" && echo \n 中文";
                let args = cmd
                    .as_std()
                    .get_args()
                    .map(|arg| arg.to_str().unwrap())
                    .collect::<Vec<_>>();
                assert!(!args.contains(&prompt));
                match agent {
                    Agent::Codex => assert!(
                        args.contains(&"features.shell_tool=false")
                            && args.contains(&"--ignore-user-config")
                    ),
                    Agent::Claude => assert!(
                        args.windows(2).any(|pair| pair == ["--tools", ""])
                            && args.contains(&"--strict-mcp-config")
                    ),
                }
                let raw = execute(cmd, prompt, None).await.unwrap();
                assert_eq!(fs::read_to_string(dir.0.join("received")).unwrap(), prompt);
                let result = agent.parse(&raw).unwrap();
                assert_eq!(serde_json::to_value(result).unwrap(), sample());
            }
        }
    }

    #[tokio::test]
    async fn checks_configured_service_without_credentials_before_running_claude() {
        use std::io::{Read, Write};
        let dir = Workspace::new().unwrap();
        let path = dir.0.join("settings.json");
        assert_eq!(check_claude_endpoint(&path).await, Ok(()));
        for (status, expected) in [
            ("200 OK", Err("claude_endpoint")),
            ("302 Found", Err("claude_endpoint")),
            ("401 Unauthorized", Ok(())),
        ] {
            let socket = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
            let url = format!("http://{}/claude", socket.local_addr().unwrap());
            fs::write(
                &path,
                json!({"env":{"ANTHROPIC_BASE_URL":url,"ANTHROPIC_AUTH_TOKEN":"secret-fixture"}})
                    .to_string(),
            )
            .unwrap();
            let server = std::thread::spawn(move || {
                let (mut client, _) = socket.accept().unwrap();
                let mut buf = [0u8; 4096];
                let n = client.read(&mut buf).unwrap();
                let request = String::from_utf8_lossy(&buf[..n]).to_lowercase();
                assert!(request.starts_with("get /claude/v1/models "));
                assert!(!request.contains("authorization") && !request.contains("secret-fixture"));
                write!(client,"HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: 0\r\n\r\n").unwrap();
            });
            assert_eq!(check_claude_endpoint(&path).await, expected);
            server.join().unwrap();
        }
    }

    #[test]
    fn distinguishes_transport_errors_from_credentials() {
        assert_eq!(
            classify("API error: 413 Request Entity Too Large"),
            "provider_limit"
        );
        assert_eq!(
            classify("Connection error: UNABLE_TO_GET_ISSUER_CERT_LOCALLY"),
            "tls"
        );
        assert_eq!(classify("API error: Connection error."), "network");
        assert_eq!(
            classify("API Error: Unable to connect to API (UND_ERR_SOCKET)"),
            "network"
        );
        assert_eq!(classify("Not logged in · Please run /login"), "auth");
    }

    #[tokio::test]
    async fn errors_and_limits_do_not_return_raw_output() {
        assert_eq!(read_limited(&b"1234"[..], 3).await, Err("too_large"));
        assert_eq!(
            Agent::Claude
                .parse(r#"{"is_error":true,"result":"quota exhausted, private data"}"#)
                .unwrap_err(),
            "quota"
        );
        assert_eq!(
            Agent::Codex
                .parse(r#"{"type":"turn.failed","message":"401 unauthorized"}"#)
                .unwrap_err(),
            "auth"
        );
        assert!(Agent::Codex.parse(r#"{"type":"thread.started"}"#).is_err());
        let mut extra = sample();
        extra["command"] = json!("open https://invalid.example");
        assert!(Agent::Claude
            .parse(&json!({"structured_output":extra}).to_string())
            .is_err());
        assert_eq!(
            run_report_cli(
                Agent::Codex,
                "test".into(),
                "a".repeat(256 * 1024 + 1),
                None
            )
            .await
            .unwrap_err(),
            "too_large"
        );
    }

    #[tokio::test]
    async fn cancellation_is_scoped_and_single_flight() {
        let (send, cancel) = oneshot::channel();
        *ACTIVE.lock().unwrap() = Some(Active {
            id: "test".into(),
            cancel: Some(send),
            pid: None,
        });
        assert!(!cancel_report_cli("another".into()));
        assert_eq!(
            run_report_cli(Agent::Claude, "another".into(), "fixture".into(), None)
                .await
                .unwrap_err(),
            "busy"
        );
        assert!(cancel_report_cli("test".into()));
        assert!(!cancel_report_cli("test".into()));
        cancel.await.unwrap();
        *ACTIVE.lock().unwrap() = None;
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn deadline_drops_sleeping_process_and_workspace() {
        let dir = Workspace::new().unwrap();
        let path = dir.0.clone();
        let mut cmd = command(Path::new("/bin/sleep"), &path);
        cmd.arg("60");
        assert!(
            tokio::time::timeout(Duration::from_millis(100), execute(cmd, "", None))
                .await
                .is_err()
        );
        drop(dir);
        assert!(!path.exists());
    }

    #[tokio::test]
    #[ignore = "manual, installed CLI versions and help only"]
    async fn check_local_adapters_without_sending_data() {
        let apps = report_clis().await;
        assert_eq!(apps.len(), 2);
        for app in apps {
            assert!(app.supported, "unexpected CLI version {}", app.version);
            let dir = Workspace::new().unwrap();
            let mut cmd = app
                .id
                .generate(&app.id.binary().unwrap(), &dir.0, false)
                .unwrap();
            cmd.arg("--help");
            let result = execute(cmd, "", None).await.unwrap();
            assert!(result.contains(match app.id {
                Agent::Codex => "--ignore-user-config",
                Agent::Claude => "--json-schema",
            }));
        }
    }
}
