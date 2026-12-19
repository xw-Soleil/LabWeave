// 部分改写自 Agentero(MIT,Copyright (c) 2026 poco-ai):crates/agentero-core/src/process/discover.rs
// 部分改写自 Agentero(MIT,Copyright (c) 2026 poco-ai):src-tauri/src/features/agent/commands/doctor.rs

#[cfg(windows)]
use crate::cmd::research::strip_windows_verbatim_prefix;
use crate::cmd::research::ResearchRoot;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, VecDeque};
use std::ffi::{OsStr, OsString};
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Arc, Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant};
use tauri::{ipc::Channel, State};

#[cfg(unix)]
const LOGIN_SHELL_TIMEOUT: Duration = Duration::from_secs(5);
#[cfg(unix)]
const STOP_TIMEOUT: Duration = Duration::from_secs(2);
const STDERR_TAIL_LINES: usize = 200;
const STDERR_FLUSH_INTERVAL: Duration = Duration::from_millis(100);
#[cfg(unix)]
const LOGIN_SHELL_ARGS: &[&str] = &[
    "-ilc",
    "printf '__RWB_PATH_BEGIN__%s__RWB_PATH_END__' \"$PATH\"",
];
#[cfg(not(windows))]
const COMMON_BIN_DIRECTORIES: &[&str] = &[
    "~/.local/bin",
    "/opt/homebrew/bin",
    "/usr/local/bin",
    "~/.npm-global/bin",
    "~/.volta/bin",
    "~/.bun/bin",
];
// CREATE_NO_WINDOW：不给命令行程序开黑窗口。它启动的子进程接着用这个看不见的控制台，也不会弹窗
#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Clone, Copy, Debug)]
struct LocalAgentDefinition {
    id: &'static str,
    name: &'static str,
    command: &'static str,
    args: &'static [&'static str],
    /// 安装包自带的转接器在 agents/manifest.json 里的名字。有它就不用用户自己装 command
    bundled: Option<&'static str>,
    host_command: &'static str,
    host_env: Option<&'static str>,
    login_command: Option<&'static str>,
    homepage: &'static str,
    tested: bool,
}

// Codex、Claude Code 要经过转接器才说 ACP。转接器随安装包自带（app/scripts/prepare-agents.js），
// 用的本体是用户自己装的 codex、claude，位置通过 host_env 告诉转接器。
// 其余程序自己就有 ACP 模式，直接启动用户装的那个。
const LOCAL_AGENT_CATALOG: &[LocalAgentDefinition] = &[
    LocalAgentDefinition {
        id: "codex",
        name: "Codex",
        command: "codex-acp",
        args: &[],
        bundled: Some("codex"),
        host_command: "codex",
        host_env: Some("CODEX_PATH"),
        login_command: Some("codex login"),
        homepage: "https://github.com/openai/codex",
        tested: true,
    },
    LocalAgentDefinition {
        id: "claude",
        name: "Claude Code",
        command: "claude-agent-acp",
        args: &[],
        bundled: Some("claude"),
        host_command: "claude",
        host_env: Some("CLAUDE_CODE_EXECUTABLE"),
        login_command: Some("claude auth login"),
        homepage: "https://code.claude.com/docs/",
        tested: true,
    },
    LocalAgentDefinition {
        id: "antigravity",
        name: "Antigravity",
        command: "agy",
        // 和官方 ACP 程序目录里登记的启动参数一致
        args: &["acp", "--process-per-session"],
        bundled: None,
        host_command: "agy",
        host_env: None,
        login_command: Some("agy login"),
        homepage: "https://antigravity.google/",
        tested: true,
    },
    LocalAgentDefinition {
        id: "gemini",
        name: "Gemini CLI",
        command: "gemini",
        args: &["--acp"],
        host_command: "gemini",
        host_env: None,
        login_command: None,
        bundled: None,
        homepage: "https://geminicli.com/",
        tested: false,
    },
    LocalAgentDefinition {
        id: "kimi",
        name: "Kimi Code",
        command: "kimi",
        args: &["acp"],
        host_command: "kimi",
        host_env: None,
        login_command: None,
        bundled: None,
        homepage: "https://www.kimi.com/code",
        tested: false,
    },
    LocalAgentDefinition {
        id: "cursor",
        name: "Cursor",
        command: "cursor-agent",
        args: &["acp"],
        host_command: "cursor-agent",
        host_env: None,
        login_command: Some("cursor-agent login"),
        bundled: None,
        homepage: "https://cursor.com/cli",
        tested: false,
    },
    LocalAgentDefinition {
        id: "opencode",
        name: "OpenCode",
        command: "opencode",
        args: &["acp"],
        host_command: "opencode",
        host_env: None,
        login_command: None,
        bundled: None,
        homepage: "https://opencode.ai/",
        tested: false,
    },
    LocalAgentDefinition {
        id: "qodercn",
        name: "Qoder CN",
        command: "qodercn",
        args: &["--acp"],
        host_command: "qodercn",
        host_env: None,
        login_command: Some("qodercn login"),
        bundled: None,
        homepage: "https://qoder.com.cn/cli",
        tested: false,
    },
];

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalAgentInfo {
    pub id: String,
    pub name: String,
    /// 现在就能启动时，用户装的那个程序在哪；启动不了是 None
    pub resolved_path: Option<String>,
    pub host_found: bool,
    /// 本体和自带的转接器都在，只差一个够新的 Node（安装包没带 Node 时才会出现）
    pub needs_node: bool,
    pub login_command: Option<String>,
    pub homepage: String,
    pub tested: bool,
}

#[derive(Clone, Debug, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum LocalAgentEvent {
    Stdout { line: String },
    Stderr { line: String },
    Exited { code: Option<i32> },
}

/// agents/manifest.json，由 app/scripts/prepare-agents.js 生成
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BundleManifest {
    node: Option<String>,
    node_major: u32,
    adapters: HashMap<String, BundledAdapter>,
}

#[derive(Deserialize)]
struct BundledAdapter {
    entry: String,
}

/// 安装包自带的转接器。开发时没生成过就是空的，这时只用得上用户自己装的转接器
#[derive(Debug, Default)]
struct AgentBundle {
    /// 自带的 Node；没带的话在电脑上找一个不低于 node_major 的
    node: Option<PathBuf>,
    node_major: u32,
    entries: HashMap<String, PathBuf>,
}

/// 一个程序用什么启动
#[derive(Debug, PartialEq)]
enum Adapter {
    /// 自带的转接器，用 Node 跑。里面没有本体，要有用户自己装的才用得了
    Bundled { node: PathBuf, entry: PathBuf },
    /// 用户自己装的程序
    Installed(PathBuf),
}

#[derive(Debug, PartialEq)]
enum AdapterMissing {
    Program,
    Node,
}

#[derive(Clone, Default)]
pub struct LocalAgentManager {
    registry: Arc<Mutex<ProcessRegistry>>,
    login_shell_path: Arc<OnceLock<OsString>>,
    bundle: Arc<OnceLock<AgentBundle>>,
    node_majors: Arc<Mutex<HashMap<PathBuf, Option<u32>>>>,
}

#[derive(Default)]
struct ProcessRegistry {
    processes: HashMap<u32, Arc<LocalAgentProcess>>,
    next_handle: u32,
    shutting_down: bool,
}

struct LocalAgentProcess {
    process_group: u32,
    #[cfg(unix)]
    guard: Mutex<Option<AgentGroupGuard>>,
    stdin: Mutex<Option<ChildStdin>>,
    exited: AtomicBool,
    stopped: Mutex<bool>,
}

#[derive(Clone, Copy)]
enum ProcessOutput {
    Stdout,
    Stderr,
}

impl LocalAgentManager {
    /// 程序启动时读一次：安装包里自带了哪些转接器
    pub fn load_bundle(&self, root: &Path) {
        let _ = self.bundle.set(read_bundle(root).unwrap_or_default());
    }

    /// 外部 AI 接入用：找到用户装的 claude、codex，和启动转接器时找本体的办法一样。
    /// 设置里手动指定过本体位置、并且名字对得上的，先用那个
    pub(crate) fn host_program(&self, name: &str, path_override: Option<&Path>) -> Option<PathBuf> {
        if let Some(path) = path_override.and_then(|path| validate_path_override(path, name).ok()) {
            return Some(path);
        }
        let home = account_home_dir().ok()?;
        find_executable(name, &self.search_path(&home).ok()?)
    }

    /// 运行 claude、codex 的命令行。Windows 上 npm 装的 claude 是 claude.cmd，换成它背后的
    /// claude.exe，或者用 Node 跑 cli.js；都不行时照原样交给系统
    pub(crate) fn host_command(&self, program: &Path) -> Command {
        let entry = if program_matches(program, "claude") {
            claude_entry(program)
        } else {
            None
        };
        let mut command = match entry {
            Some(script)
                if script
                    .extension()
                    .is_some_and(|extension| extension == "js") =>
            {
                let node = self
                    .bundle
                    .get()
                    .and_then(|bundle| bundle.node.clone())
                    .unwrap_or_else(|| PathBuf::from("node"));
                let mut command = Command::new(node);
                command.arg(script);
                command
            }
            Some(executable) => Command::new(executable),
            None => Command::new(program),
        };
        hide_console(&mut command);
        command
    }

    /// 跑自带转接器用的 Node：安装包里带了就用那个，没带就在电脑上找一个够新的
    fn node(&self, bundle: &AgentBundle, search_path: &OsStr) -> Option<PathBuf> {
        if let Some(node) = &bundle.node {
            return Some(node.clone());
        }
        let node = find_executable("node", search_path)?;
        let major = *self
            .node_majors
            .lock()
            .ok()?
            .entry(node.clone())
            .or_insert_with(|| node_major(&node));
        (major? >= bundle.node_major).then_some(node)
    }

    fn adapter(
        &self,
        agent: &LocalAgentDefinition,
        host: Option<&Path>,
        search_path: &OsStr,
    ) -> Result<Adapter, AdapterMissing> {
        let mut missing = AdapterMissing::Program;
        if let (Some(bundle), Some(name), Some(_)) = (self.bundle.get(), agent.bundled, host) {
            if let Some(entry) = bundle.entries.get(name) {
                match self.node(bundle, search_path) {
                    Some(node) => {
                        return Ok(Adapter::Bundled {
                            node,
                            entry: entry.clone(),
                        })
                    }
                    None => missing = AdapterMissing::Node,
                }
            }
        }
        find_executable(agent.command, search_path)
            .map(Adapter::Installed)
            .ok_or(missing)
    }

    fn catalog(&self, search_path: &OsStr) -> Vec<LocalAgentInfo> {
        LOCAL_AGENT_CATALOG
            .iter()
            .map(|agent| {
                let host = find_executable(agent.host_command, search_path);
                let adapter = self.adapter(agent, host.as_deref(), search_path);
                let resolved = match &adapter {
                    Ok(Adapter::Bundled { .. }) => host.clone(),
                    Ok(Adapter::Installed(path)) => Some(path.clone()),
                    Err(_) => None,
                };
                LocalAgentInfo {
                    id: agent.id.into(),
                    name: agent.name.into(),
                    resolved_path: resolved.map(|path| path.to_string_lossy().into_owned()),
                    host_found: host.is_some(),
                    needs_node: adapter == Err(AdapterMissing::Node),
                    login_command: agent.login_command.map(String::from),
                    homepage: agent.homepage.into(),
                    tested: agent.tested,
                }
            })
            .collect()
    }

    pub(crate) fn search_path(&self, home: &Path) -> Result<OsString, String> {
        let shell = std::env::var_os("SHELL").unwrap_or_else(|| "/bin/sh".into());
        let login_path = self.cached_login_shell_path(Path::new(&shell), home);
        let common = common_bin_directories(home);
        merge_search_paths(
            &login_path,
            &std::env::var_os("PATH").unwrap_or_default(),
            &common,
        )
    }

    fn cached_login_shell_path(&self, shell: &Path, home: &Path) -> OsString {
        self.login_shell_path
            .get_or_init(|| match login_shell_path(shell, home) {
                Ok(path) => path,
                Err(error) => {
                    eprintln!("[local-agent] {error}，继续使用当前 PATH 和常见目录");
                    OsString::new()
                }
            })
            .clone()
    }

    fn start(
        &self,
        agent_id: &str,
        path_override: Option<&Path>,
        cwd: &Path,
        emit: impl Fn(LocalAgentEvent) -> Result<(), String> + Send + Sync + 'static,
    ) -> Result<u32, String> {
        let agent = agent_definition(agent_id)?;
        let home = account_home_dir()?;
        let search_path = self.search_path(&home)?;
        // 手动指定的位置：转接器自带的程序指的是本体（配自带的转接器用），
        // 也认用户自己装的转接器；其余程序指的就是它自己
        let chosen = path_override
            .map(|path| {
                let adapter = agent.bundled.is_none() || program_matches(path, agent.command);
                let name = if adapter {
                    agent.command
                } else {
                    agent.host_command
                };
                validate_path_override(path, name).map(|path| (path, adapter))
            })
            .transpose()?;
        let host = match &chosen {
            Some((path, false)) => Some(path.clone()),
            _ => find_executable(agent.host_command, &search_path),
        };
        let (command, mut args) = match chosen {
            Some((path, true)) => (path, Vec::new()),
            _ => match self.adapter(agent, host.as_deref(), &search_path) {
                Ok(Adapter::Bundled { node, entry }) => (node, vec![entry.into_os_string()]),
                Ok(Adapter::Installed(path)) => (path, Vec::new()),
                Err(AdapterMissing::Node) => {
                    let major = self.bundle.get().map_or(0, |bundle| bundle.node_major);
                    return Err(format!("需要 Node.js {major} 或更新的版本"));
                }
                Err(AdapterMissing::Program) => {
                    let missing = if host.is_some() {
                        agent.command
                    } else {
                        agent.host_command
                    };
                    return Err(format!("找不到程序: {missing}"));
                }
            },
        };
        args.extend(agent.args.iter().map(OsString::from));
        let host = match agent.host_env {
            Some("CLAUDE_CODE_EXECUTABLE") => host.as_deref().and_then(claude_entry),
            _ => host,
        };
        let environment = process_environment(
            std::env::vars_os(),
            &home,
            &search_path,
            agent.host_env.zip(host.as_deref()),
        );
        let mut registry = self.registry.lock().map_err(|e| e.to_string())?;
        if registry.shutting_down {
            return Err("程序正在退出，无法启动本机 AI".into());
        }
        let handle = registry.next_handle;
        registry.next_handle = handle.checked_add(1).ok_or("本机 AI 句柄已用尽")?;
        let shared_registry = Arc::clone(&self.registry);
        let process = spawn_process(&command, &args, cwd, &environment, move |event| {
            if matches!(event, LocalAgentEvent::Exited { .. }) {
                shared_registry
                    .lock()
                    .map_err(|e| e.to_string())?
                    .processes
                    .remove(&handle);
            }
            emit(event)
        })?;
        registry.processes.insert(handle, process);
        Ok(handle)
    }

    fn write(&self, handle: u32, line: &str) -> Result<(), String> {
        let process = self
            .registry
            .lock()
            .map_err(|e| e.to_string())?
            .processes
            .get(&handle)
            .cloned()
            .ok_or_else(|| format!("本机 AI 句柄不存在或已退出: {handle}"))?;
        write_process_line(&process, line)
    }

    fn stop(&self, handle: u32) -> Result<(), String> {
        let process = self
            .registry
            .lock()
            .map_err(|e| e.to_string())?
            .processes
            .get(&handle)
            .cloned();
        if let Some(process) = process {
            stop_process_group(&process)?;
        }
        Ok(())
    }

    pub fn stop_all(&self) -> Result<(), String> {
        let processes: Vec<_> = {
            let mut registry = self.registry.lock().map_err(|e| e.to_string())?;
            registry.shutting_down = true;
            registry.processes.values().cloned().collect()
        };
        let errors: Vec<_> = processes
            .iter()
            .filter_map(|process| stop_process_group(process).err())
            .collect();
        if errors.is_empty() {
            Ok(())
        } else {
            Err(errors.join("\n"))
        }
    }
}

fn agent_definition(agent_id: &str) -> Result<&'static LocalAgentDefinition, String> {
    LOCAL_AGENT_CATALOG
        .iter()
        .find(|agent| agent.id == agent_id)
        .ok_or_else(|| format!("不支持的本机 AI 程序: {agent_id}"))
}

pub(crate) fn account_home_dir() -> Result<PathBuf, String> {
    #[cfg(unix)]
    {
        use std::ffi::CStr;
        use std::os::unix::ffi::OsStrExt;

        let mut buffer = vec![0 as libc::c_char; 1024];
        loop {
            let mut entry = std::mem::MaybeUninit::<libc::passwd>::uninit();
            let mut result = std::ptr::null_mut();
            let error = unsafe {
                libc::getpwuid_r(
                    libc::getuid(),
                    entry.as_mut_ptr(),
                    buffer.as_mut_ptr(),
                    buffer.len(),
                    &mut result,
                )
            };
            if error == libc::ERANGE {
                let size = buffer.len().checked_mul(2).ok_or("账户信息过长")?;
                buffer.resize(size, 0);
                continue;
            }
            if error != 0 {
                return Err(format!(
                    "无法读取账户主目录: {}",
                    std::io::Error::from_raw_os_error(error)
                ));
            }
            if result.is_null() {
                return Err("找不到当前账户的主目录".into());
            }
            let entry = unsafe { entry.assume_init() };
            if entry.pw_dir.is_null() {
                return Err("当前账户没有主目录".into());
            }
            let home = unsafe { CStr::from_ptr(entry.pw_dir) };
            let home = PathBuf::from(OsStr::from_bytes(home.to_bytes()));
            if !home.is_absolute() {
                return Err("账户主目录不是绝对路径".into());
            }
            return Ok(home);
        }
    }
    #[cfg(not(unix))]
    {
        dirs::home_dir().ok_or_else(|| "找不到当前账户的主目录".into())
    }
}

fn process_environment(
    inherited: impl IntoIterator<Item = (OsString, OsString)>,
    home: &Path,
    search_path: &OsStr,
    host: Option<(&str, &Path)>,
) -> Vec<(OsString, OsString)> {
    let mut environment: Vec<_> = inherited.into_iter().collect();
    environment.push(("HOME".into(), home.as_os_str().to_owned()));
    environment.push(("PATH".into(), search_path.to_owned()));
    if let Some((name, path)) = host {
        environment.push((name.into(), path.as_os_str().to_owned()));
    }
    environment
}

fn login_shell_path(shell: &Path, home: &Path) -> Result<OsString, String> {
    #[cfg(not(unix))]
    {
        let _ = (shell, home);
        Ok(std::env::var_os("PATH").unwrap_or_default())
    }
    #[cfg(unix)]
    {
        use std::os::unix::{ffi::OsStringExt, process::CommandExt};
        let mut child = Command::new(shell)
            .args(LOGIN_SHELL_ARGS)
            .env("HOME", home)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .process_group(0)
            .spawn()
            .map_err(|e| format!("无法探测登录 shell 的 PATH: {e}"))?;
        let result = (|| {
            let stdout = child.stdout.take().ok_or("无法读取登录 shell 输出")?;
            let reader = thread::Builder::new()
                .name("local-agent-shell".into())
                .spawn(move || {
                    let mut output = Vec::new();
                    stdout.take(1024 * 1024).read_to_end(&mut output)?;
                    Ok::<_, std::io::Error>(output)
                })
                .map_err(|e| e.to_string())?;
            let deadline = Instant::now() + LOGIN_SHELL_TIMEOUT;
            loop {
                if child.try_wait().map_err(|e| e.to_string())?.is_some() {
                    break;
                }
                if Instant::now() >= deadline {
                    return Err("登录 shell 的 PATH 探测超过 5 秒".into());
                }
                thread::sleep(Duration::from_millis(10));
            }
            // shell 退出后，后台子进程仍可能持有 stdout，必须先关闭整组再收集输出。
            signal_process_group(child.id(), libc::SIGKILL)?;
            let output = reader
                .join()
                .map_err(|_| "读取登录 shell 的线程异常退出".to_string())?
                .map_err(|e| e.to_string())?;
            let begin = b"__RWB_PATH_BEGIN__";
            let end = b"__RWB_PATH_END__";
            let start = output
                .windows(begin.len())
                .position(|bytes| bytes == begin)
                .ok_or("登录 shell 输出缺少 PATH 开始标记")?
                + begin.len();
            let path = &output[start..];
            let end = path
                .windows(end.len())
                .position(|bytes| bytes == end)
                .ok_or("登录 shell 输出缺少 PATH 结束标记")?;
            Ok(OsString::from_vec(path[..end].to_vec()))
        })();
        if result.is_err() {
            signal_process_group(child.id(), libc::SIGKILL)?;
            child.wait().map_err(|e| e.to_string())?;
        }
        result
    }
}

fn read_bundle(root: &Path) -> Option<AgentBundle> {
    let root = plain_path(root);
    let manifest: BundleManifest =
        serde_json::from_slice(&std::fs::read(root.join("manifest.json")).ok()?).ok()?;
    // 清单里的路径用 / 分隔，逐段拼成本机的写法
    let locate = |relative: &str| {
        relative
            .split('/')
            .fold(root.clone(), |path, part| path.join(part))
    };
    Some(AgentBundle {
        node: manifest
            .node
            .map(|name| locate(&name))
            .filter(|node| is_executable(node)),
        node_major: manifest.node_major,
        entries: manifest
            .adapters
            .into_iter()
            .map(|(name, adapter)| (name, locate(&adapter.entry)))
            .filter(|(_, entry)| entry.is_file())
            .collect(),
    })
}

/// Windows 上规范化过的路径带 \\?\ 前缀，Node 按这种路径找模块会出错，去掉它
pub(crate) fn plain_path(path: &Path) -> PathBuf {
    #[cfg(windows)]
    if let Some(rest) = path.to_str().and_then(|text| text.strip_prefix(r"\\?\")) {
        if !rest.starts_with(r"UNC\") {
            return PathBuf::from(rest);
        }
    }
    path.to_owned()
}

fn node_major(node: &Path) -> Option<u32> {
    let mut command = Command::new(node);
    command
        .arg("--version")
        .stdin(Stdio::null())
        .stderr(Stdio::null());
    hide_console(&mut command);
    let output = command.output().ok()?;
    if !output.status.success() {
        return None;
    }
    String::from_utf8(output.stdout)
        .ok()?
        .trim()
        .strip_prefix('v')?
        .split('.')
        .next()?
        .parse()
        .ok()
}

/// Claude 的转接器直接启动 CLAUDE_CODE_EXECUTABLE 指的文件，启动不了 npm 在 Windows 上生成的 claude.cmd，
/// 换成它背后的 claude.exe 或 cli.js。都找不到就不告诉转接器，由它报自己的错
fn claude_entry(host: &Path) -> Option<PathBuf> {
    let extension = host.extension().and_then(OsStr::to_str).unwrap_or_default();
    if !["cmd", "bat", "ps1"]
        .iter()
        .any(|shim| extension.eq_ignore_ascii_case(shim))
    {
        return Some(host.to_owned());
    }
    let package = host
        .parent()?
        .join("node_modules")
        .join("@anthropic-ai")
        .join("claude-code");
    [
        package.join("bin").join("claude.exe"),
        package.join("cli.js"),
    ]
    .into_iter()
    .find(|entry| entry.is_file())
}

pub(crate) fn hide_console(command: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    #[cfg(not(windows))]
    let _ = command;
}

#[cfg(not(windows))]
fn common_bin_directories(home: &Path) -> Vec<PathBuf> {
    let mut paths: Vec<_> = COMMON_BIN_DIRECTORIES
        .iter()
        .map(|directory| match directory.strip_prefix("~/") {
            Some(relative) => home.join(relative),
            None => PathBuf::from(directory),
        })
        .collect();
    if let Ok(versions) = std::fs::read_dir(home.join(".nvm/versions/node")) {
        let mut bins: Vec<_> = versions
            .filter_map(Result::ok)
            .map(|entry| entry.path().join("bin"))
            .filter(|path| path.is_dir())
            .collect();
        bins.sort();
        paths.extend(bins);
    }
    paths
}

// 刚装完的程序，要等重新登录 Windows 后才进已打开的程序的 PATH，所以常见的安装位置自己再找一遍
#[cfg(windows)]
fn common_bin_directories(home: &Path) -> Vec<PathBuf> {
    let app_data = |variable: &str, fallback: &str| {
        std::env::var_os(variable)
            .map(PathBuf::from)
            .unwrap_or_else(|| home.join("AppData").join(fallback))
    };
    let roaming = app_data("APPDATA", "Roaming");
    let local = app_data("LOCALAPPDATA", "Local");
    vec![
        // Claude Code、Antigravity 的官方安装脚本
        home.join(".local").join("bin"),
        roaming.join("npm"),
        // 旧版安装指令在 Windows 上直接将转接器放到了 ~/.local。
        home.join(".local"),
        local.join("pnpm"),
        local.join("Microsoft").join("WinGet").join("Links"),
        home.join(".volta").join("bin"),
        home.join(".bun").join("bin"),
        home.join("scoop").join("shims"),
    ]
}

fn merge_search_paths(
    login_path: &OsStr,
    process_path: &OsStr,
    common_directories: &[PathBuf],
) -> Result<OsString, String> {
    let mut paths = Vec::new();
    for path in std::env::split_paths(login_path)
        .chain(std::env::split_paths(process_path))
        .chain(common_directories.iter().cloned())
    {
        if !path.as_os_str().is_empty() && !paths.contains(&path) {
            paths.push(path);
        }
    }
    std::env::join_paths(paths).map_err(|e| format!("无法合并 PATH: {e}"))
}

fn is_executable(path: &Path) -> bool {
    let Ok(metadata) = path.metadata() else {
        return false;
    };
    if !metadata.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        metadata.permissions().mode() & 0o111 != 0
    }
    #[cfg(not(unix))]
    {
        true
    }
}

fn find_executable(command: &str, search_path: &OsStr) -> Option<PathBuf> {
    #[cfg(windows)]
    let names = [format!("{command}.exe"), format!("{command}.cmd")];
    #[cfg(not(windows))]
    let names = [command.to_string()];
    std::env::split_paths(search_path)
        .filter(|directory| !directory.as_os_str().is_empty())
        .flat_map(|directory| names.iter().map(move |name| directory.join(name)))
        .filter(|path| is_executable(path))
        // 保留 npm 的符号链接文件名；规范化到 JS 源文件会改变 Node 的启动方式。
        .find_map(|path| std::path::absolute(path).ok())
}

fn program_matches(path: &Path, command: &str) -> bool {
    let name = path.file_name().and_then(OsStr::to_str).unwrap_or_default();
    executable_name_matches(name, command)
}

fn validate_path_override(path: &Path, command: &str) -> Result<PathBuf, String> {
    let name = path.file_name().and_then(OsStr::to_str).unwrap_or_default();
    if !executable_name_matches(name, command) || !is_executable(path) {
        return Err(format!("指定位置必须是名为 {command} 的可执行文件"));
    }
    std::path::absolute(path).map_err(|e| format!("无法解析程序路径: {e}"))
}

#[cfg(not(windows))]
fn executable_name_matches(name: &str, command: &str) -> bool {
    name.strip_suffix(".exe")
        .or_else(|| name.strip_suffix(".cmd"))
        .unwrap_or(name)
        == command
}

// npm 在 .cmd 旁边还放一个给 Git Bash 用的无扩展名脚本，Windows 启动不了它，资源管理器又默认不显示扩展名，容易选错
#[cfg(windows)]
fn executable_name_matches(name: &str, command: &str) -> bool {
    let name = name.to_ascii_lowercase();
    [".exe", ".cmd"]
        .iter()
        .any(|extension| name.strip_suffix(extension) == Some(command))
}

fn validate_json_line(line: &str) -> Result<(), String> {
    if line.contains(['\n', '\r']) {
        return Err("只能写入不含换行的单行 JSON 对象".into());
    }
    let value: serde_json::Value =
        serde_json::from_str(line).map_err(|e| format!("无效 JSON: {e}"))?;
    if !value.is_object() {
        return Err("只能写入 JSON 对象".into());
    }
    Ok(())
}

// 宿主异常退出时，Tauri 的退出回调和等待线程都不会再运行。用一个独立的组长
// 阻塞等待宿主持有的管道关闭。它与适配器是兄弟进程，ACP 的三个管道保持不变。
#[cfg(unix)]
struct AgentGroupGuard(Child);

#[cfg(unix)]
impl AgentGroupGuard {
    fn start() -> Result<Self, String> {
        use std::os::unix::process::CommandExt;
        // 脚本固定且不读取用户环境。组长只在收到宿主验证的本进程号后才启用保护。
        // 只向自身所在的独立组发信号，绝不把输入当作命令或目标进程号。
        const WATCH: &str = r#"
            IFS= read -r owner || exit 1
            [ "$$" -gt 1 ] && [ "$owner" = "$$" ] || exit 1
            IFS= read -r closed || kill -KILL "-$$"
        "#;
        let mut guard = Self(
            Command::new("/bin/sh")
                .args(["-c", WATCH])
                .env_clear()
                .current_dir("/")
                .process_group(0)
                .stdin(Stdio::piped())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .map_err(|e| format!("无法启动本机 AI 进程组守护: {e}"))?,
        );
        let group = i32::try_from(guard.0.id())
            .ok()
            .filter(|&pid| pid > 1 && unsafe { libc::getpgid(pid) } == pid)
            .ok_or("无法确认本机 AI 的独立进程组")?;
        let pipe = guard.0.stdin.as_mut().ok_or("本机 AI 守护管道未打开")?;
        writeln!(pipe, "{group}").map_err(|e| format!("无法启用本机 AI 进程组守护: {e}"))?;
        Ok(guard)
    }
}

#[cfg(unix)]
impl Drop for AgentGroupGuard {
    fn drop(&mut self) {
        // wait 会先关闭写端。适配器启动失败时也要回收组长。
        let _ = self.0.wait();
    }
}

fn spawn_process(
    command: &Path,
    args: &[impl AsRef<OsStr>],
    cwd: &Path,
    environment: &[(OsString, OsString)],
    emit: impl Fn(LocalAgentEvent) -> Result<(), String> + Send + Sync + 'static,
) -> Result<Arc<LocalAgentProcess>, String> {
    #[cfg(windows)]
    let cwd = strip_windows_verbatim_prefix(cwd);
    let mut builder = Command::new(command);
    builder
        .args(args)
        .current_dir(cwd)
        .env_clear()
        .envs(environment.iter().map(|(name, value)| (name, value)))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    hide_console(&mut builder);
    #[cfg(unix)]
    let guard = {
        use std::os::unix::process::CommandExt;
        let guard = AgentGroupGuard::start()?;
        builder.process_group(guard.0.id() as i32);
        guard
    };
    let mut child = builder
        .spawn()
        .map_err(|e| format!("无法启动 {}: {e}", command.display()))?;
    let process = Arc::new(LocalAgentProcess {
        #[cfg(unix)]
        process_group: guard.0.id(),
        #[cfg(unix)]
        guard: Mutex::new(Some(guard)),
        #[cfg(not(unix))]
        process_group: child.id(),
        stdin: Mutex::new(child.stdin.take()),
        exited: AtomicBool::new(false),
        stopped: Mutex::new(false),
    });
    let worker_process = Arc::clone(&process);
    let (sender, receiver) = mpsc::sync_channel(1);
    // 等待线程创建成功以后再移交 Child，线程创建失败也能在这里回收进程。
    if let Err(error) = thread::Builder::new()
        .name("local-agent-wait".into())
        .spawn(move || {
            if let Ok(child) = receiver.recv() {
                supervise_process(child, worker_process, Arc::new(emit));
            }
        })
    {
        kill_process_group(process.process_group)?;
        child.wait().map_err(|e| e.to_string())?;
        return Err(format!("无法创建进程等待线程: {error}"));
    }
    if let Err(mut error) = sender.send(child) {
        kill_process_group(process.process_group)?;
        error.0.wait().map_err(|e| e.to_string())?;
        return Err("进程等待线程已关闭".into());
    }
    Ok(process)
}

type EventEmitter = dyn Fn(LocalAgentEvent) -> Result<(), String> + Send + Sync;

fn supervise_process(mut child: Child, process: Arc<LocalAgentProcess>, emit: Arc<EventEmitter>) {
    let stderr_tail = Arc::new(Mutex::new(VecDeque::new()));
    let mut readers = Vec::new();
    let pipes: [(Option<Box<dyn Read + Send>>, ProcessOutput); 2] = [
        (
            child
                .stdout
                .take()
                .map(|pipe| Box::new(pipe) as Box<dyn Read + Send>),
            ProcessOutput::Stdout,
        ),
        (
            child
                .stderr
                .take()
                .map(|pipe| Box::new(pipe) as Box<dyn Read + Send>),
            ProcessOutput::Stderr,
        ),
    ];
    for (pipe, output) in pipes {
        let Some(pipe) = pipe else {
            report_process_error(&*emit, "无法读取本机 AI 的输出管道".into());
            if let Err(error) = kill_process_group(process.process_group) {
                report_process_error(&*emit, error);
            }
            continue;
        };
        let reader_emit = Arc::clone(&emit);
        let reader_process = Arc::clone(&process);
        let tail = Arc::clone(&stderr_tail);
        match thread::Builder::new()
            .name("local-agent-output".into())
            .spawn(move || {
                let result = read_process_lines(BufReader::new(pipe), output, &|event| {
                    if let LocalAgentEvent::Stderr { line } = event {
                        let mut tail = tail.lock().map_err(|e| e.to_string())?;
                        push_stderr_line(&mut tail, line);
                        Ok(())
                    } else {
                        reader_emit(event)
                    }
                });
                if let Err(error) = result {
                    report_process_error(&*reader_emit, error);
                    if let Err(error) = stop_process_group(&reader_process) {
                        report_process_error(&*reader_emit, error);
                    }
                }
            }) {
            Ok(reader) => readers.push(reader),
            Err(error) => {
                report_process_error(&*emit, format!("无法创建输出读取线程: {error}"));
                if let Err(error) = kill_process_group(process.process_group) {
                    report_process_error(&*emit, error);
                }
            }
        }
    }
    let mut last_flush = Instant::now();
    let code = loop {
        match child.try_wait() {
            Ok(Some(status)) => break status.code(),
            Ok(None) => {}
            Err(error) => {
                report_process_error(&*emit, format!("无法等待本机 AI 退出: {error}"));
                if let Err(error) = kill_process_group(process.process_group) {
                    report_process_error(&*emit, error);
                }
                break match child.wait() {
                    Ok(status) => status.code(),
                    Err(error) => {
                        report_process_error(&*emit, error.to_string());
                        None
                    }
                };
            }
        }
        if last_flush.elapsed() >= STDERR_FLUSH_INTERVAL {
            if let Err(error) = flush_stderr(&stderr_tail, &*emit) {
                eprintln!("[local-agent] {error}");
                if let Err(error) = stop_process_group(&process) {
                    report_process_error(&*emit, error);
                }
            }
            last_flush = Instant::now();
        }
        thread::sleep(STDERR_FLUSH_INTERVAL);
    };
    process.exited.store(true, Ordering::Release);
    // 主进程退出并不代表子进程退出；先清理剩余成员，读管道的线程才能收到 EOF。
    if let Err(error) = stop_process_group(&process) {
        report_process_error(&*emit, error);
    }
    for reader in readers {
        if reader.join().is_err() {
            report_process_error(&*emit, "本机 AI 输出线程异常退出".into());
        }
    }
    if let Err(error) = flush_stderr(&stderr_tail, &*emit) {
        eprintln!("[local-agent] {error}");
    }
    process
        .stdin
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .take();
    if let Err(error) = emit(LocalAgentEvent::Exited { code }) {
        eprintln!("[local-agent] 无法发送退出事件: {error}");
    }
}

fn report_process_error(emit: &EventEmitter, line: String) {
    if let Err(error) = emit(LocalAgentEvent::Stderr { line }) {
        eprintln!("[local-agent] 无法发送进程错误: {error}");
    }
}

fn push_stderr_line(tail: &mut VecDeque<String>, line: String) {
    if tail.len() == STDERR_TAIL_LINES {
        tail.pop_front();
    }
    tail.push_back(line);
}

fn flush_stderr(tail: &Mutex<VecDeque<String>>, emit: &EventEmitter) -> Result<(), String> {
    let lines = std::mem::take(&mut *tail.lock().map_err(|e| e.to_string())?);
    for line in lines {
        emit(LocalAgentEvent::Stderr { line })?;
    }
    Ok(())
}

fn read_process_lines(
    reader: impl BufRead,
    output: ProcessOutput,
    emit: &dyn Fn(LocalAgentEvent) -> Result<(), String>,
) -> Result<(), String> {
    for line in reader.lines() {
        let line = line.map_err(|e| format!("无法读取本机 AI 输出: {e}"))?;
        emit(match output {
            ProcessOutput::Stdout => LocalAgentEvent::Stdout { line },
            ProcessOutput::Stderr => LocalAgentEvent::Stderr { line },
        })?;
    }
    Ok(())
}

fn write_process_line(process: &LocalAgentProcess, line: &str) -> Result<(), String> {
    validate_json_line(line)?;
    if process.exited.load(Ordering::Acquire) {
        return Err("本机 AI 已退出".into());
    }
    let mut stdin = process.stdin.lock().map_err(|e| e.to_string())?;
    let stdin = stdin.as_mut().ok_or("本机 AI 输入管道已关闭")?;
    stdin
        .write_all(format!("{line}\n").as_bytes())
        .and_then(|_| stdin.flush())
        .map_err(|e| format!("无法写入本机 AI: {e}"))
}

fn stop_process_group(process: &LocalAgentProcess) -> Result<(), String> {
    let mut stopped = process.stopped.lock().map_err(|e| e.to_string())?;
    if *stopped {
        return Ok(());
    }
    #[cfg(unix)]
    {
        signal_process_group(process.process_group, libc::SIGTERM)?;
        let deadline = Instant::now() + STOP_TIMEOUT;
        let mut guard = process.guard.lock().map_err(|e| e.to_string())?;
        loop {
            // 组长在正常关闭时也会收到 TERM。及时回收，避免僵尸进程拖到超时。
            if let Some(guard) = guard.as_mut() {
                guard.0.try_wait().map_err(|e| e.to_string())?;
            }
            if !signal_process_group(process.process_group, 0)? {
                break;
            }
            if Instant::now() >= deadline {
                kill_process_group(process.process_group)?;
                break;
            }
            thread::sleep(Duration::from_millis(10));
        }
        drop(guard.take());
    }
    #[cfg(not(unix))]
    if !process.exited.load(Ordering::Acquire) {
        kill_process_group(process.process_group)?;
    }
    *stopped = true;
    Ok(())
}

#[cfg(unix)]
fn signal_process_group(process_group: u32, signal: i32) -> Result<bool, String> {
    let group = i32::try_from(process_group)
        .ok()
        .filter(|group| *group > 1)
        .ok_or("无效的本机 AI 进程组号")?;
    // process_group 是 Command::process_group(0) 创建的独立进程组，负号表示整组。
    if unsafe { libc::kill(-group, signal) } == 0 {
        return Ok(true);
    }
    let error = std::io::Error::last_os_error();
    // macOS 上进程组只剩未回收的僵尸进程时会返回 EPERM，此时已没有活进程。
    if matches!(error.raw_os_error(), Some(libc::ESRCH | libc::EPERM)) {
        Ok(false)
    } else {
        Err(format!("无法向进程组 {group} 发送信号 {signal}: {error}"))
    }
}

fn kill_process_group(process_group: u32) -> Result<(), String> {
    #[cfg(unix)]
    {
        signal_process_group(process_group, libc::SIGKILL).map(|_| ())
    }
    #[cfg(not(unix))]
    {
        let mut command = Command::new("taskkill");
        command.args(["/PID", &process_group.to_string(), "/T", "/F"]);
        hide_console(&mut command);
        let output = command
            .output()
            .map_err(|e| format!("无法结束本机 AI: {e}"))?;
        if output.status.success() {
            Ok(())
        } else {
            Err(String::from_utf8_lossy(&output.stderr).into_owned())
        }
    }
}

/// 在终端里登录用的命令行：程序写成找到的完整路径，终端里的 PATH 不一定和我们找程序时的一样
fn terminal_command(agent: &LocalAgentDefinition, search_path: &OsStr) -> Result<String, String> {
    let command = agent
        .login_command
        .ok_or_else(|| format!("{} 没有登录命令", agent.name))?;
    let (executable, arguments) = command.split_once(' ').unwrap_or((command, ""));
    let path = find_executable(executable, search_path)
        .ok_or_else(|| format!("找不到程序: {executable}"))?;
    let path = path.to_str().ok_or("程序路径不是有效的 UTF-8")?;
    #[cfg(windows)]
    {
        // 文件名里不会有双引号；% 在 cmd 的双引号里仍会被当成变量展开
        if path.contains(['%', '"']) {
            return Err(format!("程序路径里有 %，没法在终端中打开: {path}"));
        }
        Ok(format!("\"{path}\" {arguments}"))
    }
    #[cfg(not(windows))]
    {
        Ok(format!("'{}' {arguments}", path.replace('\'', "'\\''")))
    }
}

/// /s 让 cmd 只去掉整条命令最外面那对引号；/v:off 防止注册表里打开了延迟展开时 ! 被当成变量
#[cfg(windows)]
fn cmd_terminal_arguments(command: &str) -> String {
    format!("/d /s /v:off /k \"{command}\"")
}

fn open_terminal(command: &str) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let output = Command::new("/usr/bin/osascript")
            .args([
                "-e",
                "on run argv",
                "-e",
                "tell application \"Terminal\"",
                "-e",
                "activate",
                "-e",
                "do script (item 1 of argv)",
                "-e",
                "end tell",
                "-e",
                "end run",
                "--",
                command,
            ])
            .output()
            .map_err(|e| format!("无法打开终端: {e}"))?;
        if output.status.success() {
            Ok(())
        } else {
            Err(format!(
                "无法打开终端: {}",
                String::from_utf8_lossy(&output.stderr)
            ))
        }
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NEW_CONSOLE: u32 = 0x0000_0010;
        // 安装版没有控制台，标准句柄为空，Rust 不会把它们交给子进程，新窗口用自己的输入输出
        Command::new("cmd.exe")
            .raw_arg(cmd_terminal_arguments(command))
            .creation_flags(CREATE_NEW_CONSOLE)
            .spawn()
            .map(drop)
            .map_err(|e| format!("无法打开终端: {e}"))
    }
    #[cfg(not(any(target_os = "macos", windows)))]
    {
        Err(format!("请在终端里运行：{command}"))
    }
}

#[tauri::command]
pub async fn local_agent_catalog(
    state: State<'_, LocalAgentManager>,
) -> Result<Vec<LocalAgentInfo>, String> {
    let manager = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let search_path = manager.search_path(&account_home_dir()?)?;
        Ok(manager.catalog(&search_path))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn local_agent_start(
    state: State<'_, LocalAgentManager>,
    research_root: State<'_, ResearchRoot>,
    agent_id: String,
    path_override: Option<String>,
    on_event: Channel<LocalAgentEvent>,
) -> Result<u32, String> {
    let cwd = research_root.canonical_path()?;
    let manager = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        manager.start(
            &agent_id,
            path_override.as_deref().map(Path::new),
            &cwd,
            move |event| on_event.send(event).map_err(|e| e.to_string()),
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn local_agent_write(
    state: State<'_, LocalAgentManager>,
    handle: u32,
    line: String,
) -> Result<(), String> {
    let manager = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || manager.write(handle, &line))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn local_agent_stop(
    state: State<'_, LocalAgentManager>,
    handle: u32,
) -> Result<(), String> {
    let manager = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || manager.stop(handle))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn local_agent_open_terminal(
    state: State<'_, LocalAgentManager>,
    agent_id: String,
) -> Result<(), String> {
    let manager = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let agent = agent_definition(&agent_id)?;
        open_terminal(&terminal_command(
            agent,
            &manager.search_path(&account_home_dir()?)?,
        )?)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;
    use std::fs;
    use std::sync::atomic::AtomicU32;
    use std::time::{SystemTime, UNIX_EPOCH};

    struct TestDirectory(PathBuf);

    impl TestDirectory {
        fn new() -> Self {
            static NEXT: AtomicU32 = AtomicU32::new(0);
            let path = std::env::temp_dir().join(format!(
                "local-agent-tests-{}-{}-{}",
                std::process::id(),
                SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .unwrap()
                    .as_nanos(),
                NEXT.fetch_add(1, Ordering::Relaxed)
            ));
            fs::create_dir_all(&path).unwrap();
            Self(path.canonicalize().unwrap())
        }

        fn executable(&self, relative: &str, contents: &str) -> PathBuf {
            let path = self.0.join(relative);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            #[cfg(not(unix))]
            fs::write(&path, contents).unwrap();
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                // 测试在多个线程里并行跑：本进程写这个文件的那一刻，别的测试刚 fork 出来、还没 exec 的子进程
                // 会带着一份写入句柄，接着运行这个脚本，Linux 就报「文件正忙」(ETXTBSY)。
                // 所以最终的文件交给 cp 进程去写，本进程从不为它打开写入句柄，cp 退出后也就没人开着了
                let mut source = path.clone().into_os_string();
                source.push(".source");
                fs::write(&source, contents).unwrap();
                assert!(Command::new("/bin/cp")
                    .arg(&source)
                    .arg(&path)
                    .status()
                    .unwrap()
                    .success());
                fs::remove_file(&source).unwrap();
                fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).unwrap();
            }
            path
        }
    }

    impl Drop for TestDirectory {
        fn drop(&mut self) {
            fs::remove_dir_all(&self.0).unwrap();
        }
    }

    fn manager_with_path(path: &OsStr) -> LocalAgentManager {
        let manager = LocalAgentManager::default();
        manager.login_shell_path.set(path.to_owned()).unwrap();
        manager
    }

    #[cfg(unix)]
    struct TestProcess {
        process: Arc<LocalAgentProcess>,
        events: mpsc::Receiver<LocalAgentEvent>,
    }

    #[cfg(unix)]
    impl TestProcess {
        fn spawn(command: &str, args: &[&str], cwd: &Path, path: &OsStr) -> Self {
            let (sender, events) = mpsc::channel();
            let environment = process_environment(
                std::env::vars_os(),
                &account_home_dir().unwrap(),
                path,
                None,
            );
            let process =
                spawn_process(Path::new(command), args, cwd, &environment, move |event| {
                    sender.send(event).map_err(|e| e.to_string())
                })
                .unwrap();
            Self { process, events }
        }

        fn next(&self) -> LocalAgentEvent {
            self.events.recv_timeout(Duration::from_secs(5)).unwrap()
        }

        fn stdout(&self) -> String {
            match self.next() {
                LocalAgentEvent::Stdout { line } => line,
                event => panic!("expected stdout, got {event:?}"),
            }
        }

        fn exited(&self) -> (Option<i32>, Vec<String>) {
            let mut stderr = Vec::new();
            loop {
                match self.next() {
                    LocalAgentEvent::Stderr { line } => stderr.push(line),
                    LocalAgentEvent::Exited { code } => {
                        assert!(self.events.recv_timeout(Duration::from_millis(50)).is_err());
                        return (code, stderr);
                    }
                    event => panic!("unexpected event: {event:?}"),
                }
            }
        }
    }

    #[cfg(unix)]
    impl Drop for TestProcess {
        fn drop(&mut self) {
            if let Err(error) = stop_process_group(&self.process) {
                eprintln!("test process cleanup failed: {error}");
            }
        }
    }

    #[test]
    fn catalog_matches_fixed_commands_and_tested_flags() {
        let expected: [(&str, &str, &[&str], &str, Option<&str>, Option<&str>, bool); 8] = [
            (
                "codex",
                "codex-acp",
                &[],
                "codex",
                Some("codex login"),
                Some("codex"),
                true,
            ),
            (
                "claude",
                "claude-agent-acp",
                &[],
                "claude",
                Some("claude auth login"),
                Some("claude"),
                true,
            ),
            (
                "antigravity",
                "agy",
                &["acp", "--process-per-session"],
                "agy",
                Some("agy login"),
                None,
                true,
            ),
            ("gemini", "gemini", &["--acp"], "gemini", None, None, false),
            ("kimi", "kimi", &["acp"], "kimi", None, None, false),
            (
                "cursor",
                "cursor-agent",
                &["acp"],
                "cursor-agent",
                Some("cursor-agent login"),
                None,
                false,
            ),
            (
                "opencode",
                "opencode",
                &["acp"],
                "opencode",
                None,
                None,
                false,
            ),
            (
                "qodercn",
                "qodercn",
                &["--acp"],
                "qodercn",
                Some("qodercn login"),
                None,
                false,
            ),
        ];
        assert_eq!(LOCAL_AGENT_CATALOG.len(), expected.len());
        let mut ids = HashSet::new();
        for (agent, (id, command, args, host, login, bundled, tested)) in
            LOCAL_AGENT_CATALOG.iter().zip(expected)
        {
            assert!(ids.insert(agent.id));
            assert_eq!(
                (
                    agent.id,
                    agent.command,
                    agent.args,
                    agent.host_command,
                    agent.login_command,
                    agent.bundled,
                    agent.tested
                ),
                (id, command, args, host, login, bundled, tested)
            );
            assert!(!agent.name.is_empty());
            assert!(agent.homepage.starts_with("https://"));
            assert_eq!(
                agent.host_env,
                match agent.id {
                    "codex" => Some("CODEX_PATH"),
                    "claude" => Some("CLAUDE_CODE_EXECUTABLE"),
                    _ => None,
                }
            );
        }
    }

    #[test]
    fn ipc_serialization_matches_frontend_types() {
        let info = LocalAgentManager::default().catalog(OsStr::new(""));
        assert_eq!(
            serde_json::to_value(&info[0]).unwrap(),
            serde_json::json!({
                "id": "codex", "name": "Codex", "resolvedPath": null, "hostFound": false,
                "needsNode": false,
                "loginCommand": "codex login",
                "homepage": "https://github.com/openai/codex", "tested": true
            })
        );
        for (event, expected) in [
            (
                LocalAgentEvent::Stdout { line: "{}".into() },
                serde_json::json!({"kind":"stdout","line":"{}"}),
            ),
            (
                LocalAgentEvent::Stderr {
                    line: "error".into(),
                },
                serde_json::json!({"kind":"stderr","line":"error"}),
            ),
            (
                LocalAgentEvent::Exited { code: Some(1) },
                serde_json::json!({"kind":"exited","code":1}),
            ),
            (
                LocalAgentEvent::Exited { code: None },
                serde_json::json!({"kind":"exited","code":null}),
            ),
        ] {
            assert_eq!(serde_json::to_value(event).unwrap(), expected);
        }
    }

    #[test]
    #[cfg(unix)]
    fn executable_discovery_respects_path_order() {
        let dir = TestDirectory::new();
        let files: Vec<_> = ["login", "current", "common"]
            .iter()
            .map(|name| dir.executable(&format!("{name}/codex-acp"), ""))
            .collect();
        let dirs: Vec<_> = files
            .iter()
            .map(|file| file.parent().unwrap().to_path_buf())
            .collect();
        let path = merge_search_paths(
            dirs[0].as_os_str(),
            dirs[1].as_os_str(),
            &[dirs[2].clone(), dirs[0].clone()],
        )
        .unwrap();
        assert_eq!(std::env::split_paths(&path).collect::<Vec<_>>(), dirs);
        for file in files {
            assert_eq!(find_executable("codex-acp", &path), Some(file.clone()));
            fs::remove_file(file).unwrap();
        }
        assert_eq!(find_executable("codex-acp", &path), None);
        assert!(
            merge_search_paths(OsStr::new(""), OsStr::new(""), &[PathBuf::from("bad:path")])
                .is_err()
        );
    }

    #[test]
    #[cfg(not(windows))]
    fn discovery_includes_home_and_nvm_directories() {
        let dir = TestDirectory::new();
        for version in ["v20.0.0", "v22.0.0"] {
            fs::create_dir_all(dir.0.join(format!(".nvm/versions/node/{version}/bin"))).unwrap();
        }
        fs::write(dir.0.join(".nvm/versions/node/not-a-version"), "").unwrap();
        let paths = common_bin_directories(&dir.0);
        assert_eq!(
            paths,
            vec![
                dir.0.join(".local/bin"),
                PathBuf::from("/opt/homebrew/bin"),
                PathBuf::from("/usr/local/bin"),
                dir.0.join(".npm-global/bin"),
                dir.0.join(".volta/bin"),
                dir.0.join(".bun/bin"),
                dir.0.join(".nvm/versions/node/v20.0.0/bin"),
                dir.0.join(".nvm/versions/node/v22.0.0/bin")
            ]
        );
    }

    #[test]
    #[cfg(windows)]
    fn discovery_includes_windows_install_directories() {
        let home = Path::new(r"C:\Users\someone");
        let paths = common_bin_directories(home);
        assert_eq!(paths[0], home.join(".local").join("bin"));
        assert!(paths.contains(&home.join(".local")));
        assert!(paths.iter().any(|path| path.ends_with("npm")));
        assert!(paths.iter().all(|path| path.is_absolute()));
    }

    #[test]
    #[cfg(unix)]
    fn login_shell_path_is_cached_including_errors() {
        let dir = TestDirectory::new();
        let shell = dir.executable(
            "shell",
            "#!/bin/sh\n[ \"$1\" = '-ilc' ] || exit 9\nprintf '__RWB_PATH_BEGIN__/first/bin__RWB_PATH_END__'\n",
        );
        let manager = LocalAgentManager::default();
        assert_eq!(
            manager.cached_login_shell_path(&shell, &dir.0),
            OsString::from("/first/bin")
        );
        dir.executable(
            "shell",
            "#!/bin/sh\nprintf '__RWB_PATH_BEGIN__/changed/bin__RWB_PATH_END__'\n",
        );
        assert_eq!(
            manager.clone().cached_login_shell_path(&shell, &dir.0),
            OsString::from("/first/bin")
        );
        let failed_manager = LocalAgentManager::default();
        let missing = dir.0.join("missing");
        assert!(failed_manager
            .cached_login_shell_path(&missing, &dir.0)
            .is_empty());
        dir.executable(
            "missing",
            "#!/bin/sh\nprintf '__RWB_PATH_BEGIN__/now/exists__RWB_PATH_END__'\n",
        );
        assert!(failed_manager
            .clone()
            .cached_login_shell_path(&missing, &dir.0)
            .is_empty());
        assert!(!failed_manager.search_path(&dir.0).unwrap().is_empty());
    }

    #[test]
    #[cfg(unix)]
    fn login_shell_path_ignores_noise_and_exit_status_and_sets_home() {
        let dir = TestDirectory::new();
        for status in [0, 7] {
            let shell = dir.executable(
                "shell",
                &format!("#!/bin/sh\nprintf 'startup noise\\n'\nPATH=\"$HOME/bin:/shell/bin\"\neval \"$2\"\nprintf '\\nshutdown noise\\n'\nexit {status}\n"),
            );
            assert_eq!(
                login_shell_path(&shell, &dir.0).unwrap(),
                std::env::join_paths([dir.0.join("bin"), PathBuf::from("/shell/bin")]).unwrap()
            );
        }
    }

    #[test]
    #[cfg(unix)]
    fn login_shell_missing_markers_falls_back_and_is_cached() {
        let dir = TestDirectory::new();
        for output in [
            "noise only",
            "__RWB_PATH_BEGIN__/incomplete",
            "__RWB_PATH_END__",
        ] {
            let shell = dir.executable("shell", &format!("#!/bin/sh\nprintf '{output}'\n"));
            assert!(login_shell_path(&shell, &dir.0)
                .unwrap_err()
                .contains("标记"));
            let manager = LocalAgentManager::default();
            assert!(manager.cached_login_shell_path(&shell, &dir.0).is_empty());
            fs::remove_file(&shell).unwrap();
            let fallback = manager.search_path(&dir.0).unwrap();
            assert_eq!(
                fallback,
                merge_search_paths(
                    OsStr::new(""),
                    &std::env::var_os("PATH").unwrap_or_default(),
                    &common_bin_directories(&dir.0),
                )
                .unwrap()
            );
            assert!(std::env::split_paths(&fallback).any(|path| path == dir.0.join(".local/bin")));
        }
    }

    #[test]
    #[cfg(unix)]
    fn login_shell_timeout_is_bounded() {
        let dir = TestDirectory::new();
        let shell = dir.executable("shell", "#!/bin/sh\nexec /bin/sleep 30\n");
        let start = Instant::now();
        let manager = LocalAgentManager::default();
        assert!(manager.cached_login_shell_path(&shell, &dir.0).is_empty());
        assert!(start.elapsed() >= LOGIN_SHELL_TIMEOUT);
        assert!(start.elapsed() < LOGIN_SHELL_TIMEOUT + Duration::from_secs(2));
        let start = Instant::now();
        assert!(manager
            .clone()
            .cached_login_shell_path(&shell, &dir.0)
            .is_empty());
        assert!(!manager.search_path(&dir.0).unwrap().is_empty());
        assert!(start.elapsed() < Duration::from_secs(1));
    }

    #[test]
    #[cfg(unix)]
    fn discovery_distinguishes_host_from_adapter() {
        let dir = TestDirectory::new();
        let manager = LocalAgentManager::default();
        let host = dir.executable("codex", "");
        let host_only = manager.catalog(dir.0.as_os_str());
        assert!(host_only[0].host_found);
        assert!(host_only[0].resolved_path.is_none());
        assert!(!host_only[0].needs_node);
        let adapter = dir.executable("codex-acp", "");
        let both = manager.catalog(dir.0.as_os_str());
        assert!(both[0].host_found);
        assert_eq!(both[0].resolved_path.as_deref(), adapter.to_str());
        fs::remove_file(host).unwrap();
        assert!(!manager.catalog(dir.0.as_os_str())[0].host_found);
    }

    /// 假的安装包目录：manifest.json 加上两个转接器的入口。node 给了内容就再放一个假的 Node
    #[cfg(unix)]
    fn bundle(dir: &TestDirectory, node: Option<&str>) -> PathBuf {
        let root = dir.0.join("agents");
        for name in ["codex", "claude"] {
            let entry = root.join(format!("node_modules/{name}/dist/index.js"));
            fs::create_dir_all(entry.parent().unwrap()).unwrap();
            fs::write(entry, "").unwrap();
        }
        if let Some(contents) = node {
            dir.executable("agents/node", contents);
        }
        fs::write(
            root.join("manifest.json"),
            serde_json::json!({
                "node": node.map(|_| "node"),
                "nodeMajor": 22,
                "adapters": {
                    "codex": { "entry": "node_modules/codex/dist/index.js" },
                    "claude": { "entry": "node_modules/claude/dist/index.js" },
                    "gone": { "entry": "node_modules/gone/dist/index.js" }
                }
            })
            .to_string(),
        )
        .unwrap();
        root
    }

    #[test]
    #[cfg(unix)]
    fn bundle_lists_only_what_is_really_there() {
        let dir = TestDirectory::new();
        assert!(read_bundle(&dir.0).is_none());
        let root = bundle(&dir, None);
        let bundle = read_bundle(&root).unwrap();
        assert_eq!(bundle.node, None);
        assert_eq!(bundle.node_major, 22);
        let mut names: Vec<_> = bundle.entries.keys().map(String::as_str).collect();
        names.sort();
        assert_eq!(names, ["claude", "codex"]);
        assert_eq!(
            bundle.entries["codex"],
            root.join("node_modules/codex/dist/index.js")
        );
        // 清单写了带 Node，文件却不能执行，就当没带
        fs::write(root.join("node"), "").unwrap();
        fs::write(
            root.join("manifest.json"),
            r#"{"node":"node","nodeMajor":22,"adapters":{}}"#,
        )
        .unwrap();
        assert_eq!(read_bundle(&root).unwrap().node, None);
        fs::write(root.join("manifest.json"), "not json").unwrap();
        assert!(read_bundle(&root).is_none());
    }

    #[test]
    #[cfg(unix)]
    fn bundled_adapter_runs_on_bundled_node_with_the_installed_host() {
        let dir = TestDirectory::new();
        let root = bundle(
            &dir,
            Some("#!/bin/sh\nprintf '%s\\n' \"$1\" \"$CODEX_PATH\" \"$#\"\n"),
        );
        let bin = dir.0.join("bin");
        let manager = manager_with_path(bin.as_os_str());
        manager.load_bundle(&root);
        let codex = agent_definition("codex").unwrap();

        // 自带的转接器里没有本体：用户没装就用不了，也不算「缺 Node」
        let without_host = manager.catalog(bin.as_os_str());
        assert!(without_host[0].resolved_path.is_none());
        assert!(!without_host[0].needs_node);
        assert_eq!(
            manager.adapter(codex, None, bin.as_os_str()),
            Err(AdapterMissing::Program)
        );

        let host = dir.executable("bin/codex", "#!/bin/sh\nexit 0\n");
        // 用户以前自己装过转接器也不用它，用自带的
        dir.executable("bin/codex-acp", "#!/bin/sh\nexit 9\n");
        let found = manager.catalog(bin.as_os_str());
        assert_eq!(found[0].resolved_path.as_deref(), host.to_str());
        assert!(found[0].host_found);

        let (sender, events) = mpsc::channel();
        manager
            .start("codex", None, &dir.0, move |event| {
                sender.send(event).map_err(|e| e.to_string())
            })
            .unwrap();
        let entry = root.join("node_modules/codex/dist/index.js");
        for expected in [entry.to_str().unwrap(), host.to_str().unwrap(), "1"] {
            let event = events.recv_timeout(Duration::from_secs(5)).unwrap();
            assert!(matches!(event, LocalAgentEvent::Stdout { line } if line == expected));
        }
        assert!(matches!(
            events.recv_timeout(Duration::from_secs(5)).unwrap(),
            LocalAgentEvent::Exited { code: Some(0) }
        ));
    }

    #[test]
    #[cfg(unix)]
    fn chosen_location_of_a_bundled_agent_is_the_host_or_an_installed_adapter() {
        let dir = TestDirectory::new();
        let root = bundle(
            &dir,
            Some("#!/bin/sh\nprintf '%s\\n' \"$1\" \"$CODEX_PATH\"\n"),
        );
        let manager = manager_with_path(dir.0.join("empty").as_os_str());
        manager.load_bundle(&root);
        let lines = |path: &Path| {
            let (sender, events) = mpsc::channel();
            manager
                .start("codex", Some(path), &dir.0, move |event| {
                    sender.send(event).map_err(|e| e.to_string())
                })
                .unwrap();
            let mut lines = Vec::new();
            while let LocalAgentEvent::Stdout { line } =
                events.recv_timeout(Duration::from_secs(5)).unwrap()
            {
                lines.push(line);
            }
            lines
        };

        let host = dir.executable("elsewhere/codex", "#!/bin/sh\nexit 0\n");
        let entry = root.join("node_modules/codex/dist/index.js");
        assert_eq!(
            lines(&host),
            [entry.to_str().unwrap(), host.to_str().unwrap()]
        );

        let adapter = dir.executable("elsewhere/codex-acp", "#!/bin/sh\necho own adapter\n");
        assert_eq!(lines(&adapter), ["own adapter"]);

        let other = dir.executable("elsewhere/claude", "");
        assert_eq!(
            manager
                .start("codex", Some(&other), &dir.0, |_| Ok(()))
                .unwrap_err(),
            "指定位置必须是名为 codex 的可执行文件"
        );
    }

    #[test]
    #[cfg(unix)]
    fn bundle_without_node_needs_a_new_enough_node_on_this_computer() {
        for (version, usable) in [("v20.19.0", false), ("v22.0.0", true), ("garbage", false)] {
            let dir = TestDirectory::new();
            let root = bundle(&dir, None);
            let bin = dir.0.join("bin");
            let host = dir.executable("bin/claude", "#!/bin/sh\nexit 0\n");
            let manager = manager_with_path(bin.as_os_str());
            manager.load_bundle(&root);
            let claude = agent_definition("claude").unwrap();

            // 电脑上没有 Node
            let info = &manager.catalog(bin.as_os_str())[1];
            assert!(info.needs_node && info.host_found && info.resolved_path.is_none());

            dir.executable("bin/node", &format!("#!/bin/sh\necho {version}\n"));
            let info = &manager.catalog(bin.as_os_str())[1];
            assert_eq!(info.needs_node, !usable);
            assert_eq!(info.resolved_path.is_some(), usable);
            if usable {
                assert_eq!(info.resolved_path.as_deref(), host.to_str());
            } else {
                assert_eq!(
                    manager.adapter(claude, Some(&host), bin.as_os_str()),
                    Err(AdapterMissing::Node)
                );
                // 没有能用的 Node 时，用户自己装的转接器照样能用
                let adapter = dir.executable("bin/claude-agent-acp", "#!/bin/sh\nexit 0\n");
                let info = &manager.catalog(bin.as_os_str())[1];
                assert_eq!(info.resolved_path.as_deref(), adapter.to_str());
                assert!(!info.needs_node);
            }
        }
    }

    #[test]
    fn claude_host_skips_npm_shims_it_cannot_start() {
        let dir = TestDirectory::new();
        let native = dir.0.join("claude.exe");
        assert_eq!(claude_entry(&native), Some(native));
        let plain = dir.0.join("claude");
        assert_eq!(claude_entry(&plain), Some(plain));

        let shim = dir.0.join("claude.CMD");
        assert_eq!(claude_entry(&shim), None);
        let package = dir.0.join("node_modules/@anthropic-ai/claude-code");
        fs::create_dir_all(package.join("bin")).unwrap();
        fs::write(package.join("cli.js"), "").unwrap();
        assert_eq!(claude_entry(&shim), Some(package.join("cli.js")));
        fs::write(package.join("bin/claude.exe"), "").unwrap();
        assert_eq!(claude_entry(&shim), Some(package.join("bin/claude.exe")));
    }

    #[test]
    #[cfg(windows)]
    fn verbatim_prefix_is_removed_from_drive_paths_only() {
        assert_eq!(
            plain_path(Path::new(r"\\?\C:\Program Files\LabWeave\agents")),
            Path::new(r"C:\Program Files\LabWeave\agents")
        );
        let share = Path::new(r"\\?\UNC\server\share\agents");
        assert_eq!(plain_path(share), share);
    }

    #[test]
    fn path_override_accepts_matching_executables() {
        let dir = TestDirectory::new();
        #[cfg(not(windows))]
        let names = ["codex-acp", "codex-acp.exe", "codex-acp.cmd"];
        #[cfg(windows)]
        let names = ["codex-acp.exe", "codex-acp.cmd", "Codex-ACP.CMD"];
        for name in names {
            let file = dir.executable(name, "");
            assert_eq!(validate_path_override(&file, "codex-acp").unwrap(), file);
        }
        #[cfg(unix)]
        {
            let target = dir.executable("actual.js", "");
            let link = dir.0.join("linked/codex-acp");
            fs::create_dir_all(link.parent().unwrap()).unwrap();
            std::os::unix::fs::symlink(target, &link).unwrap();
            assert_eq!(validate_path_override(&link, "codex-acp").unwrap(), link);
        }
    }

    #[test]
    fn path_override_rejects_invalid_files_and_start_revalidates() {
        let dir = TestDirectory::new();
        let manager = manager_with_path(dir.0.as_os_str());
        let mut paths = vec![
            dir.executable("other", ""),
            dir.executable("codex-acp.bat", ""),
            dir.0.join("missing/codex-acp"),
        ];
        #[cfg(windows)]
        paths.push(dir.executable("codex-acp", ""));
        let directory = dir.0.join("folder/codex-acp");
        fs::create_dir_all(&directory).unwrap();
        paths.push(directory);
        #[cfg(unix)]
        {
            let file = dir.0.join("codex-acp");
            fs::write(&file, "").unwrap();
            paths.push(file);
        }
        for path in paths {
            assert!(
                validate_path_override(&path, "codex-acp").is_err(),
                "{path:?}"
            );
            assert!(
                manager
                    .start("codex", Some(&path), &dir.0, |_| Ok(()))
                    .is_err(),
                "{path:?}"
            );
        }
    }

    #[test]
    fn commands_reject_unknown_agent_ids() {
        for id in ["", "sh", "codex; echo injected", "../codex"] {
            assert!(agent_definition(id).is_err());
            assert!(LocalAgentManager::default()
                .start(id, None, Path::new("/"), |_| Ok(()))
                .is_err());
        }
    }

    #[test]
    fn start_requires_registered_research_root() {
        assert_eq!(
            ResearchRoot::default().canonical_path().unwrap_err(),
            "请先设置研究文件夹"
        );
    }

    #[test]
    fn environment_replaces_home_and_path_preserving_other_values() {
        let inherited = [
            (OsString::from("HOME"), OsString::from("/app-home")),
            (OsString::from("PATH"), OsString::from("/old/bin")),
            (OsString::from("KEEP_ME"), OsString::from("unchanged")),
        ];
        let environment: HashMap<_, _> = process_environment(
            inherited,
            Path::new("/account-home"),
            OsStr::new("/merged/bin"),
            None,
        )
        .into_iter()
        .collect();
        assert_eq!(environment.len(), 3);
        assert_eq!(environment[OsStr::new("HOME")], "/account-home");
        assert_eq!(environment[OsStr::new("PATH")], "/merged/bin");
        assert_eq!(environment[OsStr::new("KEEP_ME")], "unchanged");
    }

    #[test]
    fn environment_sets_host_only_when_resolved() {
        let dir = TestDirectory::new();
        for (id, variable) in [
            ("codex", "CODEX_PATH"),
            ("claude", "CLAUDE_CODE_EXECUTABLE"),
        ] {
            let agent = agent_definition(id).unwrap();
            let host = dir.executable(&format!("{}.exe", agent.host_command), "");
            let environment: HashMap<_, _> = process_environment(
                [(OsString::from(variable), OsString::from("/stale/host"))],
                &dir.0,
                dir.0.as_os_str(),
                agent.host_env.zip(Some(host.as_path())),
            )
            .into_iter()
            .collect();
            assert!(host.is_absolute());
            assert_eq!(environment[OsStr::new(variable)], host.as_os_str());
            let environment =
                process_environment([], &dir.0, dir.0.as_os_str(), agent.host_env.zip(None));
            assert!(!environment.iter().any(|(name, _)| name == variable));
        }
    }

    #[test]
    #[cfg(unix)]
    fn start_passes_account_home_and_resolved_host() {
        let dir = TestDirectory::new();
        for (id, variable) in [
            ("codex", "CODEX_PATH"),
            ("claude", "CLAUDE_CODE_EXECUTABLE"),
        ] {
            let agent = agent_definition(id).unwrap();
            let host = dir.executable(agent.host_command, "#!/bin/sh\nexit 0\n");
            dir.executable(
                agent.command,
                &format!("#!/bin/sh\nprintf '%s\\n' \"$HOME\" \"${variable}\"\n"),
            );
            let manager = manager_with_path(dir.0.as_os_str());
            let (sender, events) = mpsc::channel();
            manager
                .start(id, None, &dir.0, move |event| {
                    sender.send(event).map_err(|e| e.to_string())
                })
                .unwrap();
            for expected in [account_home_dir().unwrap(), host] {
                let event = events.recv_timeout(Duration::from_secs(5)).unwrap();
                assert!(
                    matches!(event, LocalAgentEvent::Stdout { line } if line == expected.to_str().unwrap())
                );
            }
            assert!(matches!(
                events.recv_timeout(Duration::from_secs(5)).unwrap(),
                LocalAgentEvent::Exited { code: Some(0) }
            ));
        }
    }

    #[test]
    #[cfg(unix)]
    fn start_replaces_home_and_path_and_sets_working_directory() {
        let dir = TestDirectory::new();
        let script = dir.executable(
            "environment.sh",
            "printf '%s\\n' \"$HOME\" \"$PATH\"\n/bin/pwd -P\n",
        );
        let child = TestProcess::spawn(
            "/bin/sh",
            &[script.to_str().unwrap()],
            &dir.0,
            OsStr::new("/merged/bin"),
        );
        assert_eq!(
            child.stdout(),
            account_home_dir().unwrap().to_str().unwrap()
        );
        assert_eq!(child.stdout(), "/merged/bin");
        assert_eq!(child.stdout(), dir.0.to_str().unwrap());
        assert_eq!(child.exited(), (Some(0), vec![]));
    }

    #[test]
    fn write_validates_single_line_json_objects() {
        for valid in [
            "{}",
            " {\"message\":\"hello\\nworld\"} ",
            "{\"items\":[1,null]}",
        ] {
            assert!(validate_json_line(valid).is_ok(), "{valid:?}");
        }
        for invalid in [
            "", " ", "{", "{}\n", "{}\r", "{\n}", "{} {}", "[]", "null", "true", "1", "\"text\"",
        ] {
            assert!(validate_json_line(invalid).is_err(), "{invalid:?}");
        }
    }

    #[test]
    #[cfg(unix)]
    fn commands_handle_unknown_and_exited_processes() {
        let dir = TestDirectory::new();
        let adapter = dir.executable("codex-acp", "#!/bin/sh\nexit 0\n");
        let manager = manager_with_path(dir.0.as_os_str());
        assert!(manager.write(999, "{}").is_err());
        manager.stop(999).unwrap();
        let (sender, receiver) = mpsc::channel();
        let handle = manager
            .start("codex", Some(&adapter), &dir.0, move |event| {
                sender.send(event).map_err(|e| e.to_string())
            })
            .unwrap();
        assert!(matches!(
            receiver.recv_timeout(Duration::from_secs(5)).unwrap(),
            LocalAgentEvent::Exited { code: Some(0) }
        ));
        assert!(manager.write(handle, "{}").is_err());
        manager.stop(handle).unwrap();
        manager.stop(handle).unwrap();
        assert!(manager.registry.lock().unwrap().processes.is_empty());
    }

    #[test]
    #[cfg(unix)]
    fn cat_round_trip_preserves_json_lines() {
        let dir = TestDirectory::new();
        let child = TestProcess::spawn("/bin/cat", &[], &dir.0, OsStr::new("/bin"));
        for line in ["{}", "{\"id\":1}", "{\"text\":\"line\\nbreak\"}"] {
            write_process_line(&child.process, line).unwrap();
            assert_eq!(child.stdout(), line);
        }
        assert!(write_process_line(&child.process, "{}\n{}").is_err());
        child.process.stdin.lock().unwrap().take();
        assert_eq!(child.exited(), (Some(0), vec![]));
        assert!(write_process_line(&child.process, "{}").is_err());
    }

    #[test]
    #[cfg(unix)]
    fn output_delivery_failure_stops_the_process() {
        let dir = TestDirectory::new();
        let (sender, events) = mpsc::channel();
        let environment = process_environment(
            std::env::vars_os(),
            &account_home_dir().unwrap(),
            OsStr::new("/bin"),
            None,
        );
        let process = spawn_process(
            Path::new("/bin/cat"),
            &[] as &[&str],
            &dir.0,
            &environment,
            move |event| {
                if matches!(event, LocalAgentEvent::Stdout { .. }) {
                    return Err("接收端已关闭".into());
                }
                sender.send(event).map_err(|e| e.to_string())
            },
        )
        .unwrap();
        let child = TestProcess { process, events };
        write_process_line(&child.process, "{}").unwrap();
        assert_eq!(child.exited(), (None, vec!["接收端已关闭".to_string()]));
        assert!(!signal_process_group(child.process.process_group, 0).unwrap());
    }

    #[test]
    fn stderr_tail_keeps_last_two_hundred_lines() {
        let input = (0..350).map(|i| format!("line {i}\n")).collect::<String>();
        let tail = Mutex::new(VecDeque::new());
        read_process_lines(input.as_bytes(), ProcessOutput::Stderr, &|event| {
            let LocalAgentEvent::Stderr { line } = event else {
                panic!("wrong output stream")
            };
            push_stderr_line(&mut tail.lock().unwrap(), line);
            Ok(())
        })
        .unwrap();
        let tail = tail.into_inner().unwrap();
        assert_eq!(tail.len(), STDERR_TAIL_LINES);
        assert_eq!(tail.front().unwrap(), "line 150");
        assert_eq!(tail.back().unwrap(), "line 349");
    }

    #[test]
    #[cfg(unix)]
    fn cat_stderr_is_separate_and_exit_code_is_reported_once() {
        let dir = TestDirectory::new();
        let paths: Vec<_> = (0..350).map(|i| format!("missing-{i}")).collect();
        let args: Vec<_> = paths.iter().map(String::as_str).collect();
        let child = TestProcess::spawn("/bin/cat", &args, &dir.0, OsStr::new("/bin"));
        let (code, stderr) = child.exited();
        assert_eq!(code, Some(1));
        assert!(!stderr.is_empty());
        assert!(stderr.last().unwrap().contains("missing-349"));
        assert!(stderr.iter().all(|line| line.contains("missing-")));
    }

    #[test]
    #[cfg(unix)]
    fn stop_terminates_cat_process_group() {
        let dir = TestDirectory::new();
        let child = TestProcess::spawn("/bin/cat", &[], &dir.0, OsStr::new("/bin"));
        write_process_line(&child.process, "{}").unwrap();
        assert_eq!(child.stdout(), "{}");
        let start = Instant::now();
        stop_process_group(&child.process).unwrap();
        assert!(start.elapsed() < STOP_TIMEOUT);
        assert_eq!(child.exited(), (None, vec![]));
        assert!(!signal_process_group(child.process.process_group, 0).unwrap());
        stop_process_group(&child.process).unwrap();
    }

    #[cfg(unix)]
    fn assert_process_terminated(pid: u32) {
        let deadline = Instant::now() + Duration::from_secs(3);
        loop {
            let output = Command::new("/bin/ps")
                .args(["-o", "stat=", "-p", &pid.to_string()])
                .output()
                .unwrap();
            let status = String::from_utf8_lossy(&output.stdout);
            if status.trim().is_empty() || status.trim().starts_with('Z') {
                return;
            }
            assert!(
                Instant::now() < deadline,
                "process {pid} remains alive: {status}"
            );
            thread::sleep(Duration::from_millis(10));
        }
    }

    #[test]
    #[cfg(unix)]
    fn losing_the_host_pipe_reclaims_only_its_own_agent_and_descendants() {
        let dir = TestDirectory::new();
        let other = TestProcess::spawn("/bin/cat", &[], &dir.0, OsStr::new("/bin"));
        let child = TestProcess::spawn(
            "/bin/sh",
            &[
                "-c",
                r#"trap '' TERM
                   exec 3<&0
                   /bin/cat <&3 >/dev/null &
                   child=$!
                   printf '%s\n%s\n' "$$" "$child"
                   wait "$child""#,
            ],
            &dir.0,
            OsStr::new("/bin"),
        );
        let adapter: u32 = child.stdout().parse().unwrap();
        let descendant: u32 = child.stdout().parse().unwrap();
        let group = child.process.process_group;
        assert_ne!(group, other.process.process_group);
        assert_ne!(group as i32, unsafe { libc::getpgrp() });
        for pid in [group, adapter, descendant] {
            assert_eq!(unsafe { libc::getpgid(pid as i32) }, group as i32);
        }
        // 只关闭测试宿主的守护管道，模拟崩溃。适配器 stdin 仍保持打开，不调用 stop。
        {
            let mut watch = child.process.guard.lock().unwrap();
            let guard = watch.as_mut().unwrap();
            assert_eq!(guard.0.id(), group);
            drop(guard.0.stdin.take().unwrap());
        }
        assert_eq!(child.exited().0, None);
        for pid in [group, adapter, descendant] {
            assert_process_terminated(pid);
        }
        write_process_line(&other.process, "{}").unwrap();
        assert_eq!(other.stdout(), "{}");
    }

    #[test]
    #[cfg(unix)]
    fn stop_terminates_descendants_and_escalates_to_sigkill() {
        for ignore_term in [false, true] {
            let dir = TestDirectory::new();
            let trap = if ignore_term {
                "trap '' TERM"
            } else {
                "trap 'wait \"$child\"; exit 0' TERM"
            };
            let script = dir.executable("group.sh", &format!("{trap}\nexec 3<&0\n/bin/cat <&3 &\nchild=$!\nprintf '%s\\n' \"$child\"\nwait \"$child\"\n"));
            let child = TestProcess::spawn(
                "/bin/sh",
                &[script.to_str().unwrap()],
                &dir.0,
                OsStr::new("/bin"),
            );
            let descendant: u32 = child.stdout().parse().unwrap();
            assert_eq!(
                unsafe { libc::getpgid(descendant as i32) },
                child.process.process_group as i32
            );
            write_process_line(&child.process, "{\"ready\":true}").unwrap();
            assert_eq!(child.stdout(), "{\"ready\":true}");
            let start = Instant::now();
            stop_process_group(&child.process).unwrap();
            let elapsed = start.elapsed();
            let (code, _) = child.exited();
            if ignore_term {
                assert!(elapsed >= STOP_TIMEOUT);
                assert!(elapsed < STOP_TIMEOUT + Duration::from_secs(2));
            } else {
                assert!(elapsed < STOP_TIMEOUT);
            }
            assert_eq!(code, if ignore_term { None } else { Some(0) });
            assert_process_terminated(descendant);
            assert_process_terminated(child.process.process_group);
        }
    }

    #[test]
    #[cfg(unix)]
    fn natural_exit_cleans_up_remaining_descendants() {
        let dir = TestDirectory::new();
        let script = dir.executable(
            "orphan.sh",
            "exec 3<&0\n/bin/cat <&3 >/dev/null &\nprintf '%s\\n' \"$!\"\nexit 7\n",
        );
        let child = TestProcess::spawn(
            "/bin/sh",
            &[script.to_str().unwrap()],
            &dir.0,
            OsStr::new("/bin"),
        );
        let descendant: u32 = child.stdout().parse().unwrap();
        assert_eq!(child.exited().0, Some(7));
        assert_process_terminated(descendant);
    }

    #[test]
    #[cfg(unix)]
    fn application_exit_stops_all_agents_even_after_an_error() {
        let dir = TestDirectory::new();
        let manager = manager_with_path(dir.0.as_os_str());
        let children: Vec<_> = (0..2)
            .map(|_| TestProcess::spawn("/bin/cat", &[], &dir.0, OsStr::new("/bin")))
            .collect();
        {
            let mut registry = manager.registry.lock().unwrap();
            registry.processes.insert(
                0,
                Arc::new(LocalAgentProcess {
                    process_group: 0,
                    guard: Mutex::new(None),
                    stdin: Mutex::new(None),
                    exited: AtomicBool::new(false),
                    stopped: Mutex::new(false),
                }),
            );
            for (i, child) in children.iter().enumerate() {
                registry
                    .processes
                    .insert(i as u32 + 1, Arc::clone(&child.process));
            }
        }
        assert!(manager.stop_all().unwrap_err().contains("进程组号"));
        for child in &children {
            assert_eq!(child.exited(), (None, vec![]));
        }
        let adapter = dir.executable("codex-acp", "#!/bin/sh\nexit 0\n");
        assert!(manager
            .start("codex", Some(&adapter), &dir.0, |_| Ok(()))
            .unwrap_err()
            .contains("正在退出"));
        manager.registry.lock().unwrap().processes.remove(&0);
        manager.stop_all().unwrap();
    }

    #[test]
    fn terminal_command_needs_the_program_on_this_computer() {
        for agent in LOCAL_AGENT_CATALOG {
            assert!(terminal_command(agent, OsStr::new("")).is_err());
        }
    }

    #[test]
    #[cfg(unix)]
    fn terminal_command_uses_escaped_absolute_executable() {
        let dir = TestDirectory::new();
        let path = dir
            .0
            .join("spaces 'quotes' \"double\" $dollar `ticks` \\slash");
        fs::create_dir_all(&path).unwrap();
        for executable in ["codex", "claude", "agy", "cursor-agent", "qodercn"] {
            dir.executable(
                &format!(
                    "{}/{executable}",
                    path.file_name().unwrap().to_str().unwrap()
                ),
                "",
            );
        }
        for agent in LOCAL_AGENT_CATALOG {
            let result = terminal_command(agent, path.as_os_str());
            let Some(login) = agent.login_command else {
                assert!(result.is_err());
                continue;
            };
            let (name, args) = login.split_once(' ').unwrap();
            let output = Command::new("/bin/sh")
                .args([
                    "-c",
                    &format!("set -- {}; printf '%s\\n' \"$@\"", result.unwrap()),
                ])
                .output()
                .unwrap();
            assert!(output.status.success());
            assert!(output.stderr.is_empty());
            let output = String::from_utf8(output.stdout).unwrap();
            let parsed: Vec<_> = output.lines().collect();
            assert_eq!(parsed[0], path.join(name).to_str().unwrap());
            assert_eq!(&parsed[1..], args.split_whitespace().collect::<Vec<_>>());
        }
    }

    #[test]
    #[cfg(windows)]
    fn terminal_command_survives_cmd_parsing() {
        use std::os::windows::process::CommandExt;
        let dir = TestDirectory::new();
        let folder = PathBuf::from(strip_windows_verbatim_prefix(&dir.0))
            .join("spaces (x86) & ^caret !bang 'quote'");
        fs::create_dir_all(&folder).unwrap();
        for executable in ["codex", "claude", "agy", "cursor-agent", "qodercn"] {
            fs::write(folder.join(format!("{executable}.cmd")), "@echo %*\r\n").unwrap();
        }
        for agent in LOCAL_AGENT_CATALOG {
            let Some(fixed) = agent.login_command else {
                assert!(terminal_command(agent, folder.as_os_str()).is_err());
                continue;
            };
            let command = terminal_command(agent, folder.as_os_str()).unwrap();
            let (name, args) = fixed.split_once(' ').unwrap();
            assert_eq!(
                command,
                format!(
                    "\"{}\" {args}",
                    folder.join(format!("{name}.cmd")).display()
                )
            );
            // /c 和 /k 解析命令的方式一样，换成 /c 才不会停在提示符上
            let arguments = cmd_terminal_arguments(&command).replacen(" /k ", " /c ", 1);
            let output = Command::new("cmd.exe").raw_arg(arguments).output().unwrap();
            assert!(output.status.success(), "{output:?}");
            assert!(output.stderr.is_empty(), "{output:?}");
            let stdout = String::from_utf8(output.stdout).unwrap();
            assert_eq!(stdout.trim_end(), args);
        }
        let percent = PathBuf::from(strip_windows_verbatim_prefix(&dir.0)).join("100%PATH%");
        fs::create_dir_all(&percent).unwrap();
        fs::write(percent.join("codex.cmd"), "").unwrap();
        assert!(terminal_command(&LOCAL_AGENT_CATALOG[0], percent.as_os_str()).is_err());
    }

    #[test]
    #[cfg(windows)]
    fn cmd_entry_runs_in_the_research_folder_without_unc_warnings() {
        let dir = TestDirectory::new();
        assert!(dir.0.to_str().unwrap().starts_with(r"\\?\"));
        let script = PathBuf::from(strip_windows_verbatim_prefix(
            &dir.executable("codex-acp.cmd", "@echo %CD%\r\n"),
        ));
        let (sender, events) = mpsc::channel();
        let environment = process_environment(
            std::env::vars_os(),
            &account_home_dir().unwrap(),
            &std::env::var_os("PATH").unwrap_or_default(),
            None,
        );
        spawn_process(
            &script,
            &[] as &[OsString],
            &dir.0,
            &environment,
            move |event| sender.send(event).map_err(|e| e.to_string()),
        )
        .unwrap();
        let mut stdout = Vec::new();
        let mut stderr = Vec::new();
        loop {
            match events.recv_timeout(Duration::from_secs(10)).unwrap() {
                LocalAgentEvent::Stdout { line } => stdout.push(line),
                LocalAgentEvent::Stderr { line } => stderr.push(line),
                LocalAgentEvent::Exited { code } => {
                    assert_eq!(code, Some(0));
                    break;
                }
            }
        }
        assert!(stderr.is_empty(), "{stderr:?}");
        assert_eq!(stdout, [strip_windows_verbatim_prefix(&dir.0)]);
    }

    #[test]
    #[cfg(not(any(target_os = "macos", windows)))]
    fn terminal_shows_the_command_where_it_cannot_open_one() {
        assert_eq!(
            open_terminal("never execute this").unwrap_err(),
            "请在终端里运行：never execute this"
        );
    }
}
