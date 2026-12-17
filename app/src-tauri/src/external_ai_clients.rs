//! 设置 → AI →「外部 AI」：把 LabWeave 接进用户自己装的 Claude Code、Codex、Claude Desktop。
//!
//! 只做这几件固定的事，都在用户点了按钮以后（安全底线，2026-12-14 用户定）：
//! - 运行 claude、codex 自己的 `mcp add / remove` 命令。名字固定是 labweave，登记的命令是安装包里的接入组件，
//!   由这里自己拼，不接受界面传来的命令；
//! - 改 Claude Desktop 配置文件里 `mcpServers.labweave` 这一项，别的不动，改前备份；
//! - 往 Claude Code 的技能目录里放一个 labweave 技能，教它怎么用白板工具。
//!
//! 看状态时只读：Claude Code 直接读它的配置文件（它自己的 list 命令要逐个连一遍，慢），
//! Codex 用 `codex mcp get --json`，Claude Desktop 读它的配置文件。

use crate::cmd::research::{external_ai_mcp_launch, ExternalAiMcpLaunch};
use crate::local_agent::LocalAgentManager;
use serde::Serialize;
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, Runtime};

pub(crate) const SERVER_NAME: &str = "labweave";
const SKILL: &str = include_str!("labweave_skill.md");
/// 我们装的技能里都有这句；没有这句的同名技能是用户自己的，不碰
const SKILL_MARK: &str = "由 LabWeave 在「设置 → AI → 外部 AI」里接入 Claude Code 时装上";
const COMMAND_TIMEOUT: Duration = Duration::from_secs(30);

#[derive(Serialize, Debug, PartialEq, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub enum ClientState {
    /// 这个系统上没有这个软件（Linux 上的 Claude Desktop）
    Unsupported,
    NotInstalled,
    NotConnected,
    Connected,
    /// 接过，但登记的位置不是现在的 LabWeave（挪过位置、升级过），或者技能不是这一版的
    Outdated,
    /// 读不了它的配置；problem 说是哪种
    Error,
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ExternalAiClient {
    id: &'static str,
    state: ClientState,
    problem: Option<&'static str>,
    detail: Option<String>,
}

/// 给界面的错误：code 由界面翻译成中英文，detail 是命令的输出等原文
#[derive(Serialize, Debug, PartialEq)]
pub struct ClientError {
    code: &'static str,
    detail: Option<String>,
}

impl ClientError {
    fn new(code: &'static str) -> Self {
        Self { code, detail: None }
    }
    fn with(code: &'static str, detail: impl Into<String>) -> Self {
        let detail = detail.into();
        Self {
            code,
            detail: (!detail.trim().is_empty()).then(|| tail(&detail)),
        }
    }
}

/// 命令输出只留最后几行，够看出错在哪
fn tail(text: &str) -> String {
    let lines: Vec<&str> = text.trim().lines().collect();
    lines[lines.len().saturating_sub(6)..].join("\n")
}

/// 要登记进去的启动命令
#[derive(Clone, Debug, PartialEq)]
struct Wanted {
    command: String,
    args: Vec<String>,
}

impl Wanted {
    fn from_launch(launch: &ExternalAiMcpLaunch) -> Result<Self, ClientError> {
        let (command, args) = launch
            .command()
            .ok_or_else(|| ClientError::new("componentMissing"))?;
        Ok(Self { command, args })
    }

    /// 配置里的这一项是不是正好指向现在的 LabWeave（只看程序和参数，别的字段不管）
    fn matches(&self, entry: &Value) -> bool {
        entry.get("command").and_then(Value::as_str) == Some(self.command.as_str())
            && entry
                .get("args")
                .and_then(Value::as_array)
                .is_some_and(|args| {
                    args.len() == self.args.len()
                        && args
                            .iter()
                            .zip(&self.args)
                            .all(|(have, want)| have.as_str() == Some(want.as_str()))
                })
    }

    fn command_line(&self) -> Vec<String> {
        std::iter::once(self.command.clone())
            .chain(self.args.iter().cloned())
            .collect()
    }
}

/// 各软件的配置放在哪。测试时换成临时文件夹
struct Places {
    /// Claude Code 的 ~/.claude.json
    claude_code_config: PathBuf,
    /// Claude Code 的 ~/.claude/skills
    claude_code_skills: PathBuf,
    /// Claude Desktop 的配置文件；这个系统上没有 Claude Desktop 时为空
    claude_desktop_config: Option<PathBuf>,
    /// 这台电脑上装没装 Claude Desktop
    claude_desktop_installed: bool,
}

impl Places {
    fn current() -> Result<Self, ClientError> {
        let home = dirs::home_dir().ok_or_else(|| ClientError::new("homeMissing"))?;
        // Claude Code 允许用 CLAUDE_CONFIG_DIR 换配置目录，这时 .claude.json 和 skills 都在那里
        let claude_dir = std::env::var_os("CLAUDE_CONFIG_DIR")
            .filter(|dir| !dir.is_empty())
            .map(PathBuf::from);
        let claude_code_config = claude_dir
            .clone()
            .unwrap_or_else(|| home.clone())
            .join(".claude.json");
        let claude_code_skills = claude_dir
            .unwrap_or_else(|| home.join(".claude"))
            .join("skills");
        let desktop_dir = if cfg!(target_os = "macos") {
            Some(
                home.join("Library")
                    .join("Application Support")
                    .join("Claude"),
            )
        } else if cfg!(windows) {
            dirs::config_dir().map(|dir| dir.join("Claude"))
        } else {
            None
        };
        let desktop_app = if cfg!(target_os = "macos") {
            [
                PathBuf::from("/Applications/Claude.app"),
                home.join("Applications").join("Claude.app"),
            ]
            .iter()
            .any(|app| app.exists())
        } else if cfg!(windows) {
            dirs::data_local_dir().is_some_and(|dir| dir.join("AnthropicClaude").exists())
        } else {
            false
        };
        Ok(Self {
            claude_code_config,
            claude_code_skills,
            claude_desktop_installed: desktop_app
                || desktop_dir.as_ref().is_some_and(|dir| dir.is_dir()),
            claude_desktop_config: desktop_dir.map(|dir| dir.join("claude_desktop_config.json")),
        })
    }
}

fn client(id: &'static str, state: ClientState) -> ExternalAiClient {
    ExternalAiClient {
        id,
        state,
        problem: None,
        detail: None,
    }
}

fn failed(id: &'static str, error: ClientError) -> ExternalAiClient {
    ExternalAiClient {
        id,
        state: ClientState::Error,
        problem: Some(error.code),
        detail: error.detail,
    }
}

/// 读一个 JSON 配置文件：没有这个文件时是 None，读不了、不是对象时报 configInvalid
fn read_json_object(path: &Path) -> Result<Option<Map<String, Value>>, ClientError> {
    let text = match std::fs::read_to_string(path) {
        Ok(text) => text,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(error) => return Err(ClientError::with("configInvalid", error.to_string())),
    };
    if text.trim().is_empty() {
        return Ok(Some(Map::new()));
    }
    match serde_json::from_str::<Value>(&text) {
        Ok(Value::Object(object)) => Ok(Some(object)),
        Ok(_) => Err(ClientError::with("configInvalid", path.to_string_lossy())),
        Err(error) => Err(ClientError::with(
            "configInvalid",
            format!("{}：{error}", path.to_string_lossy()),
        )),
    }
}

fn our_entry(config: &Map<String, Value>) -> Option<&Value> {
    config.get("mcpServers")?.get(SERVER_NAME)
}

fn entry_state(entry: Option<&Value>, wanted: &Wanted) -> ClientState {
    match entry {
        None => ClientState::NotConnected,
        Some(entry) if wanted.matches(entry) => ClientState::Connected,
        Some(_) => ClientState::Outdated,
    }
}

// ---------- 技能 ----------

fn skill_file(skills: &Path) -> PathBuf {
    skills.join(SERVER_NAME).join("SKILL.md")
}

/// 技能是不是这一版的。用户自己放了个同名技能的，当作不归我们管
fn skill_is_current(skills: &Path) -> bool {
    match std::fs::read_to_string(skill_file(skills)) {
        Ok(text) => text == SKILL || !text.contains(SKILL_MARK),
        Err(_) => false,
    }
}

fn install_skill(skills: &Path) -> Result<(), ClientError> {
    let file = skill_file(skills);
    if let Ok(text) = std::fs::read_to_string(&file) {
        if !text.contains(SKILL_MARK) {
            return Ok(());
        }
    }
    let write = || -> std::io::Result<()> {
        std::fs::create_dir_all(file.parent().expect("skill file has a folder"))?;
        std::fs::write(&file, SKILL)
    };
    write().map_err(|error| ClientError::with("writeFailed", error.to_string()))
}

fn remove_skill(skills: &Path) -> Result<(), ClientError> {
    let file = skill_file(skills);
    match std::fs::read_to_string(&file) {
        Ok(text) if text.contains(SKILL_MARK) => {
            std::fs::remove_file(&file)
                .map_err(|error| ClientError::with("writeFailed", error.to_string()))?;
            // 文件夹里没别的东西了才删
            let _ = std::fs::remove_dir(file.parent().expect("skill file has a folder"));
            Ok(())
        }
        _ => Ok(()),
    }
}

// ---------- 运行 claude、codex ----------

/// 跑一条命令，最多等 COMMAND_TIMEOUT；超时就结束它
fn run(mut command: Command) -> Result<Output, ClientError> {
    command
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = command
        .spawn()
        .map_err(|error| ClientError::with("commandFailed", error.to_string()))?;
    let mut stdout = child.stdout.take().expect("stdout is piped");
    let mut stderr = child.stderr.take().expect("stderr is piped");
    let out = thread::spawn(move || {
        let mut buffer = Vec::new();
        let _ = stdout.read_to_end(&mut buffer);
        buffer
    });
    let err = thread::spawn(move || {
        let mut buffer = Vec::new();
        let _ = stderr.read_to_end(&mut buffer);
        buffer
    });
    let started = Instant::now();
    let status = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if started.elapsed() < COMMAND_TIMEOUT => {
                thread::sleep(Duration::from_millis(50))
            }
            Ok(None) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(ClientError::new("commandTimeout"));
            }
            Err(error) => return Err(ClientError::with("commandFailed", error.to_string())),
        }
    };
    Ok(Output {
        status,
        stdout: out.join().unwrap_or_default(),
        stderr: err.join().unwrap_or_default(),
    })
}

fn output_text(output: &Output) -> String {
    format!(
        "{}\n{}",
        String::from_utf8_lossy(&output.stdout),
        String::from_utf8_lossy(&output.stderr)
    )
}

/// 跑 claude 或 codex，成功就返回输出；`tolerated` 里的话出现在输出里也算成功（比如删的时候本来就没有）
fn run_host(mut command: Command, args: &[String], tolerated: &str) -> Result<String, ClientError> {
    command.args(args);
    if let Some(home) = dirs::home_dir() {
        command.current_dir(home);
    }
    let output = run(command)?;
    let text = output_text(&output);
    if output.status.success() || (!tolerated.is_empty() && text.contains(tolerated)) {
        Ok(text)
    } else {
        Err(ClientError::with("commandFailed", text))
    }
}

fn strings(parts: &[&str]) -> Vec<String> {
    parts.iter().map(|part| (*part).to_owned()).collect()
}

/// 先确认接入组件本身跑得起来（安装包里的 Node 被系统拦下之类），免得登记了一个用不了的命令
fn check_component(wanted: &Wanted) -> Result<(), ClientError> {
    let mut command = Command::new(&wanted.command);
    command.arg(&wanted.args[0]).arg("--version");
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000);
    }
    let output = run(command)?;
    if output.status.success() {
        Ok(())
    } else {
        Err(ClientError::with("componentBroken", output_text(&output)))
    }
}

struct Hosts<'a> {
    manager: &'a LocalAgentManager,
    overrides: &'a HashMap<String, String>,
}

impl Hosts<'_> {
    fn program(&self, name: &str) -> Option<PathBuf> {
        self.manager
            .host_program(name, self.overrides.get(name).map(Path::new))
    }

    fn command(&self, name: &str) -> Result<Command, ClientError> {
        let program = self
            .program(name)
            .ok_or_else(|| ClientError::new("programMissing"))?;
        Ok(self.manager.host_command(&program))
    }
}

// ---------- 三个软件 ----------

fn claude_code_status(places: &Places, wanted: &Wanted, installed: bool) -> ExternalAiClient {
    if !installed {
        return client("claudeCode", ClientState::NotInstalled);
    }
    match read_json_object(&places.claude_code_config) {
        Err(error) => failed("claudeCode", error),
        Ok(config) => {
            let state = entry_state(config.as_ref().and_then(our_entry), wanted);
            let state = if state == ClientState::Connected
                && !skill_is_current(&places.claude_code_skills)
            {
                ClientState::Outdated
            } else {
                state
            };
            client("claudeCode", state)
        }
    }
}

fn claude_code_add_args(wanted: &Wanted) -> Vec<String> {
    let mut args = strings(&["mcp", "add", "--scope", "user", SERVER_NAME, "--"]);
    args.extend(wanted.command_line());
    args
}

fn claude_code_remove_args() -> Vec<String> {
    strings(&["mcp", "remove", "--scope", "user", SERVER_NAME])
}

fn connect_claude_code(hosts: &Hosts, places: &Places, wanted: &Wanted) -> Result<(), ClientError> {
    // 已经有这一项时 add 会报错，先删掉再加：挪过位置、升级以后也是这样更新
    let _ = run_host(hosts.command("claude")?, &claude_code_remove_args(), "");
    run_host(hosts.command("claude")?, &claude_code_add_args(wanted), "")?;
    install_skill(&places.claude_code_skills)
}

fn disconnect_claude_code(hosts: &Hosts, places: &Places) -> Result<(), ClientError> {
    run_host(
        hosts.command("claude")?,
        &claude_code_remove_args(),
        "No MCP server named",
    )?;
    remove_skill(&places.claude_code_skills)
}

/// `codex mcp get labweave --json` 的结果
fn codex_state(
    output: Result<String, ClientError>,
    wanted: &Wanted,
) -> Result<ClientState, ClientError> {
    match output {
        Ok(text) => {
            let value: Value = serde_json::from_str(text.trim())
                .map_err(|_| ClientError::with("commandFailed", text.clone()))?;
            Ok(entry_state(value.get("transport"), wanted))
        }
        Err(ClientError {
            code: "commandFailed",
            detail: Some(detail),
        }) if detail.contains("No MCP server named") => Ok(ClientState::NotConnected),
        Err(error) => Err(error),
    }
}

fn codex_status(hosts: &Hosts, wanted: &Wanted) -> ExternalAiClient {
    let Ok(command) = hosts.command("codex") else {
        return client("codex", ClientState::NotInstalled);
    };
    let output = run(command_with(
        command,
        &strings(&["mcp", "get", SERVER_NAME, "--json"]),
    ))
    .and_then(|output| {
        let text = String::from_utf8_lossy(&output.stdout).into_owned();
        if output.status.success() {
            Ok(text)
        } else {
            Err(ClientError::with("commandFailed", output_text(&output)))
        }
    });
    match codex_state(output, wanted) {
        Ok(state) => client("codex", state),
        Err(error) => failed("codex", error),
    }
}

fn command_with(mut command: Command, args: &[String]) -> Command {
    command.args(args);
    if let Some(home) = dirs::home_dir() {
        command.current_dir(home);
    }
    command
}

fn codex_add_args(wanted: &Wanted) -> Vec<String> {
    let mut args = strings(&["mcp", "add", SERVER_NAME, "--"]);
    args.extend(wanted.command_line());
    args
}

fn connect_codex(hosts: &Hosts, wanted: &Wanted) -> Result<(), ClientError> {
    // codex 的 add 会覆盖同名的那一项，不用先删
    run_host(hosts.command("codex")?, &codex_add_args(wanted), "").map(|_| ())
}

fn disconnect_codex(hosts: &Hosts) -> Result<(), ClientError> {
    run_host(
        hosts.command("codex")?,
        &strings(&["mcp", "remove", SERVER_NAME]),
        "",
    )
    .map(|_| ())
}

fn claude_desktop_status(places: &Places, wanted: &Wanted) -> ExternalAiClient {
    let Some(path) = &places.claude_desktop_config else {
        return client("claudeDesktop", ClientState::Unsupported);
    };
    if !places.claude_desktop_installed {
        return client("claudeDesktop", ClientState::NotInstalled);
    }
    match read_json_object(path) {
        Ok(config) => client(
            "claudeDesktop",
            entry_state(config.as_ref().and_then(our_entry), wanted),
        ),
        Err(error) => failed("claudeDesktop", error),
    }
}

/// 改 Claude Desktop 的配置：只动 mcpServers.labweave 这一项。
/// 原来的文件先另存一份 .labweave.bak；写的时候先写临时文件再换上，写到一半出错不会留下半截文件
fn update_claude_desktop(path: &Path, entry: Option<Value>) -> Result<(), ClientError> {
    let original = std::fs::read_to_string(path).ok();
    let mut config = read_json_object(path)?.unwrap_or_default();
    let servers = config
        .entry("mcpServers")
        .or_insert_with(|| Value::Object(Map::new()));
    let Value::Object(servers) = servers else {
        return Err(ClientError::with("configInvalid", "mcpServers"));
    };
    match entry {
        Some(entry) => {
            servers.insert(SERVER_NAME.to_owned(), entry);
        }
        None => {
            if servers.remove(SERVER_NAME).is_none() {
                return Ok(());
            }
        }
    }
    let write = || -> std::io::Result<()> {
        if let Some(folder) = path.parent() {
            std::fs::create_dir_all(folder)?;
        }
        if let Some(original) = &original {
            std::fs::write(sibling(path, ".labweave.bak"), original)?;
        }
        let temporary = sibling(path, ".labweave.tmp");
        let text =
            serde_json::to_string_pretty(&Value::Object(config)).expect("JSON always serializes");
        std::fs::write(&temporary, format!("{text}\n"))?;
        std::fs::rename(&temporary, path)
    };
    write().map_err(|error| ClientError::with("writeFailed", error.to_string()))
}

fn sibling(path: &Path, suffix: &str) -> PathBuf {
    let mut name = path.file_name().unwrap_or_default().to_owned();
    name.push(suffix);
    path.with_file_name(name)
}

fn desktop_path(places: &Places) -> Result<&Path, ClientError> {
    places
        .claude_desktop_config
        .as_deref()
        .ok_or_else(|| ClientError::new("unsupported"))
}

// ---------- 给界面的命令 ----------

fn wanted_for<R: Runtime>(app: &AppHandle<R>) -> Result<Wanted, ClientError> {
    Wanted::from_launch(&external_ai_mcp_launch(app.clone()))
}

/// overrides：设置里「本机 AI 程序」手动指定过的位置（键是 codex、claude），名字对得上才用
#[tauri::command]
pub async fn external_ai_clients<R: Runtime>(
    app: AppHandle<R>,
    overrides: HashMap<String, String>,
) -> Result<Vec<ExternalAiClient>, ClientError> {
    let wanted = wanted_for(&app)?;
    let manager = app.state::<LocalAgentManager>().inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let places = Places::current()?;
        let hosts = Hosts {
            manager: &manager,
            overrides: &overrides,
        };
        Ok(vec![
            claude_code_status(&places, &wanted, hosts.program("claude").is_some()),
            codex_status(&hosts, &wanted),
            claude_desktop_status(&places, &wanted),
        ])
    })
    .await
    .map_err(|error| ClientError::with("commandFailed", error.to_string()))?
}

#[tauri::command]
pub async fn external_ai_client_connect<R: Runtime>(
    app: AppHandle<R>,
    client_id: String,
    overrides: HashMap<String, String>,
) -> Result<(), ClientError> {
    let wanted = wanted_for(&app)?;
    let manager = app.state::<LocalAgentManager>().inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let places = Places::current()?;
        let hosts = Hosts {
            manager: &manager,
            overrides: &overrides,
        };
        check_component(&wanted)?;
        match client_id.as_str() {
            "claudeCode" => connect_claude_code(&hosts, &places, &wanted),
            "codex" => connect_codex(&hosts, &wanted),
            "claudeDesktop" => update_claude_desktop(
                desktop_path(&places)?,
                Some(json!({ "command": wanted.command, "args": wanted.args })),
            ),
            _ => Err(ClientError::new("unknownClient")),
        }
    })
    .await
    .map_err(|error| ClientError::with("commandFailed", error.to_string()))?
}

#[tauri::command]
pub async fn external_ai_client_disconnect<R: Runtime>(
    app: AppHandle<R>,
    client_id: String,
    overrides: HashMap<String, String>,
) -> Result<(), ClientError> {
    let manager = app.state::<LocalAgentManager>().inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let places = Places::current()?;
        let hosts = Hosts {
            manager: &manager,
            overrides: &overrides,
        };
        match client_id.as_str() {
            "claudeCode" => disconnect_claude_code(&hosts, &places),
            "codex" => disconnect_codex(&hosts),
            "claudeDesktop" => update_claude_desktop(desktop_path(&places)?, None),
            _ => Err(ClientError::new("unknownClient")),
        }
    })
    .await
    .map_err(|error| ClientError::with("commandFailed", error.to_string()))?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir =
            std::env::temp_dir().join(format!("labweave-clients-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn wanted() -> Wanted {
        Wanted {
            command: "/Applications/LabWeave.app/Contents/Resources/agents/node".into(),
            args: strings(&[
                "/Applications/LabWeave.app/cli.mjs",
                "mcp",
                "--app-home",
                "/Users/me",
            ]),
        }
    }

    fn places(dir: &Path) -> Places {
        Places {
            claude_code_config: dir.join(".claude.json"),
            claude_code_skills: dir.join(".claude").join("skills"),
            claude_desktop_config: Some(dir.join("Claude").join("claude_desktop_config.json")),
            claude_desktop_installed: true,
        }
    }

    #[test]
    fn launch_becomes_the_registered_command() {
        let launch: ExternalAiMcpLaunch = serde_json::from_value(json!({
            "node": "/n", "script": "/cli.mjs", "appHome": "/h", "ownershipHelper": "/helper"
        }))
        .unwrap();
        assert_eq!(
            Wanted::from_launch(&launch).unwrap(),
            Wanted {
                command: "/n".into(),
                args: strings(&[
                    "/cli.mjs",
                    "mcp",
                    "--app-home",
                    "/h",
                    "--ownership-helper",
                    "/helper"
                ]),
            }
        );
        let bare: ExternalAiMcpLaunch = serde_json::from_value(json!({
            "node": null, "script": "/cli.mjs", "appHome": null, "ownershipHelper": null
        }))
        .unwrap();
        assert_eq!(Wanted::from_launch(&bare).unwrap().command, "node");
        let missing: ExternalAiMcpLaunch = serde_json::from_value(json!({
            "node": "/n", "script": null, "appHome": "/h", "ownershipHelper": null
        }))
        .unwrap();
        assert_eq!(
            Wanted::from_launch(&missing),
            Err(ClientError::new("componentMissing"))
        );
    }

    #[test]
    fn claude_desktop_config_keeps_everything_but_our_entry() {
        let dir = temp_dir("desktop");
        let places = places(&dir);
        let path = places.claude_desktop_config.clone().unwrap();
        assert_eq!(
            claude_desktop_status(&places, &wanted()).state,
            ClientState::NotConnected
        );

        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        let original = r#"{
  "preferences": { "sidebarMode": "chat" },
  "mcpServers": { "other": { "command": "npx", "args": ["other"], "env": { "KEY": "secret" } } }
}"#;
        std::fs::write(&path, original).unwrap();
        let entry = json!({ "command": wanted().command, "args": wanted().args });
        update_claude_desktop(&path, Some(entry)).unwrap();

        let saved: Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!(saved["preferences"], json!({ "sidebarMode": "chat" }));
        assert_eq!(saved["mcpServers"]["other"]["env"]["KEY"], "secret");
        assert_eq!(
            saved["mcpServers"]["labweave"]["command"],
            wanted().command.as_str()
        );
        // 改之前的原样留了一份
        assert_eq!(
            std::fs::read_to_string(sibling(&path, ".labweave.bak")).unwrap(),
            original
        );
        assert!(!sibling(&path, ".labweave.tmp").exists());
        assert_eq!(
            claude_desktop_status(&places, &wanted()).state,
            ClientState::Connected
        );

        // LabWeave 挪了位置：显示要更新
        let mut moved = wanted();
        moved.command = "/Users/me/Applications/LabWeave.app/node".into();
        assert_eq!(
            claude_desktop_status(&places, &moved).state,
            ClientState::Outdated
        );

        update_claude_desktop(&path, None).unwrap();
        let saved: Value = serde_json::from_str(&std::fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!(
            saved["mcpServers"],
            json!({ "other": { "command": "npx", "args": ["other"], "env": { "KEY": "secret" } } })
        );
        assert_eq!(saved["preferences"], json!({ "sidebarMode": "chat" }));
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn claude_desktop_config_it_cannot_read_is_left_alone() {
        let dir = temp_dir("desktop-broken");
        let places = places(&dir);
        let path = places.claude_desktop_config.clone().unwrap();
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(&path, "{ \"mcpServers\": { ").unwrap();
        let status = claude_desktop_status(&places, &wanted());
        assert_eq!(
            (status.state, status.problem),
            (ClientState::Error, Some("configInvalid"))
        );
        let entry = json!({ "command": "x", "args": [] });
        assert_eq!(
            update_claude_desktop(&path, Some(entry)).unwrap_err().code,
            "configInvalid"
        );
        assert_eq!(
            std::fs::read_to_string(&path).unwrap(),
            "{ \"mcpServers\": { "
        );
        // mcpServers 不是对象也不动
        std::fs::write(&path, r#"{ "mcpServers": [] }"#).unwrap();
        assert_eq!(
            update_claude_desktop(&path, Some(json!({})))
                .unwrap_err()
                .code,
            "configInvalid"
        );
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn claude_desktop_status_depends_on_the_system_and_install() {
        let dir = temp_dir("desktop-missing");
        let mut places = places(&dir);
        places.claude_desktop_installed = false;
        assert_eq!(
            claude_desktop_status(&places, &wanted()).state,
            ClientState::NotInstalled
        );
        places.claude_desktop_config = None;
        assert_eq!(
            claude_desktop_status(&places, &wanted()).state,
            ClientState::Unsupported
        );
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn claude_code_needs_both_the_entry_and_this_version_of_the_skill() {
        let dir = temp_dir("claude-code");
        let places = places(&dir);
        assert_eq!(
            claude_code_status(&places, &wanted(), false).state,
            ClientState::NotInstalled
        );
        assert_eq!(
            claude_code_status(&places, &wanted(), true).state,
            ClientState::NotConnected
        );

        // claude mcp add --scope user 写出来的样子
        let config = json!({
            "numStartups": 3,
            "mcpServers": { "labweave": { "type": "stdio", "command": wanted().command, "args": wanted().args, "env": {} } }
        });
        std::fs::write(&places.claude_code_config, config.to_string()).unwrap();
        assert_eq!(
            claude_code_status(&places, &wanted(), true).state,
            ClientState::Outdated
        );
        install_skill(&places.claude_code_skills).unwrap();
        assert_eq!(
            claude_code_status(&places, &wanted(), true).state,
            ClientState::Connected
        );

        // 技能是旧版的：要更新
        let file = skill_file(&places.claude_code_skills);
        std::fs::write(&file, format!("{SKILL}\n旧版多出来的一行")).unwrap();
        assert_eq!(
            claude_code_status(&places, &wanted(), true).state,
            ClientState::Outdated
        );
        install_skill(&places.claude_code_skills).unwrap();
        assert_eq!(std::fs::read_to_string(&file).unwrap(), SKILL);

        remove_skill(&places.claude_code_skills).unwrap();
        assert!(!file.exists() && !file.parent().unwrap().exists());

        std::fs::write(&places.claude_code_config, "not json").unwrap();
        assert_eq!(
            claude_code_status(&places, &wanted(), true).problem,
            Some("configInvalid")
        );
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_skill_the_user_wrote_under_the_same_name_is_never_touched() {
        let dir = temp_dir("skill-user");
        let skills = dir.join("skills");
        let file = skill_file(&skills);
        std::fs::create_dir_all(file.parent().unwrap()).unwrap();
        std::fs::write(&file, "---\nname: labweave\n---\n我自己写的").unwrap();
        assert!(skill_is_current(&skills));
        install_skill(&skills).unwrap();
        remove_skill(&skills).unwrap();
        assert_eq!(
            std::fs::read_to_string(&file).unwrap(),
            "---\nname: labweave\n---\n我自己写的"
        );
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn skill_starts_with_its_name_and_carries_the_mark() {
        assert!(SKILL.starts_with("---\nname: labweave\ndescription: "));
        assert!(SKILL.contains(SKILL_MARK));
        assert!(SKILL.contains("read_skill"));
        assert!(SKILL.contains("stage-report"));
        assert!(SKILL.contains("meeting-slides"));
    }

    #[test]
    fn command_lines_for_claude_and_codex() {
        let line = wanted().command_line();
        assert_eq!(
            claude_code_add_args(&wanted()),
            [
                strings(&["mcp", "add", "--scope", "user", "labweave", "--"]),
                line.clone()
            ]
            .concat()
        );
        assert_eq!(
            claude_code_remove_args(),
            strings(&["mcp", "remove", "--scope", "user", "labweave"])
        );
        assert_eq!(
            codex_add_args(&wanted()),
            [strings(&["mcp", "add", "labweave", "--"]), line].concat()
        );
    }

    #[test]
    fn codex_state_comes_from_its_get_command() {
        // codex mcp get labweave --json 的输出（只留用得到的字段）
        let found = json!({
            "name": "labweave", "enabled": true,
            "transport": { "type": "stdio", "command": wanted().command, "args": wanted().args, "env": null }
        })
        .to_string();
        assert_eq!(
            codex_state(Ok(found), &wanted()),
            Ok(ClientState::Connected)
        );
        let other = json!({ "transport": { "type": "stdio", "command": "/old/node", "args": wanted().args } }).to_string();
        assert_eq!(codex_state(Ok(other), &wanted()), Ok(ClientState::Outdated));
        let missing = Err(ClientError::with(
            "commandFailed",
            "Error: No MCP server named 'labweave' found.",
        ));
        assert_eq!(
            codex_state(missing, &wanted()),
            Ok(ClientState::NotConnected)
        );
        assert_eq!(
            codex_state(Ok("not json".into()), &wanted())
                .unwrap_err()
                .code,
            "commandFailed"
        );
    }

    #[cfg(unix)]
    #[test]
    fn commands_run_with_a_time_limit_and_report_their_output() {
        let ok = run_host(Command::new("/bin/sh"), &strings(&["-c", "echo done"]), "").unwrap();
        assert!(ok.contains("done"));
        let failure = run_host(
            Command::new("/bin/sh"),
            &strings(&["-c", "echo broken >&2; exit 3"]),
            "",
        )
        .unwrap_err();
        assert_eq!(
            (failure.code, failure.detail.as_deref()),
            ("commandFailed", Some("broken"))
        );
        // 删的时候本来就没有：claude 会报错，但算成功
        let tolerated = run_host(
            Command::new("/bin/sh"),
            &strings(&[
                "-c",
                "echo 'No MCP server named \"labweave\" in user scope' >&2; exit 1",
            ]),
            "No MCP server named",
        );
        assert!(tolerated.is_ok());
    }
}
