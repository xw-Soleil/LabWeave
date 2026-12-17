use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Runtime, State};
use tauri_plugin_fs::FsExt;

/// The research folder chosen by the user, canonicalized. Re-set by the frontend on every startup.
#[derive(Default)]
pub struct ResearchRoot(Mutex<Option<PathBuf>>, Mutex<HashMap<String, PathBuf>>);

impl ResearchRoot {
    pub(crate) fn annotation_root(&self, key: &str) -> Result<PathBuf, String> {
        self.1
            .lock()
            .map_err(|_| "annotationBusy".to_string())?
            .iter()
            .find(|(display, _)| format!("{:x}", Sha256::digest(display.as_bytes())) == key)
            .map(|(_, path)| path.clone())
            .ok_or_else(|| "annotationLocation".to_string())
    }

    fn restore(&self, path: &str) -> Result<String, String> {
        let canonical = self
            .1
            .lock()
            .map_err(|error| error.to_string())?
            .get(path)
            .cloned();
        // An unavailable startup root may never have been registered; restore no backend root then.
        let display = canonical
            .as_ref()
            .map(|_| path.to_owned())
            .unwrap_or_default();
        *self.0.lock().map_err(|error| error.to_string())? = canonical;
        Ok(display)
    }

    pub(crate) fn canonical_path(&self) -> Result<PathBuf, String> {
        self.0
            .lock()
            .map_err(|e| format!("无法读取研究文件夹: {e}"))?
            .clone()
            .ok_or_else(|| "请先设置研究文件夹".to_string())
    }
}

#[tauri::command]
pub fn set_research_root<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, ResearchRoot>,
    path: String,
    restore: Option<bool>,
) -> Result<String, String> {
    if path.is_empty() {
        *state.0.lock().map_err(|error| error.to_string())? = None;
        return Ok(String::new());
    }
    if restore == Some(true) {
        return state.restore(&path);
    }
    let canonical = resolve_research_root(&path)?;
    let display = allow_research_directory(&app, &canonical, &path)?;
    state
        .1
        .lock()
        .map_err(|error| error.to_string())?
        .insert(display.clone(), canonical.clone());
    let mut guard = state
        .0
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    *guard = Some(canonical);
    Ok(display)
}

/// Only called for a project explicitly added to the user's workspace (including on restore).
#[tauri::command]
pub fn authorize_research_project<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, ResearchRoot>,
    path: String,
) -> Result<String, String> {
    let canonical = resolve_research_root(&path)?;
    let display = allow_research_directory(&app, &canonical, &path)?;
    state
        .1
        .lock()
        .map_err(|_| "annotationBusy".to_string())?
        .insert(display.clone(), canonical);
    Ok(display)
}

fn allow_research_directory<R: Runtime>(
    app: &AppHandle<R>,
    canonical: &Path,
    path: &str,
) -> Result<String, String> {
    let scope = app
        .try_fs_scope()
        .ok_or_else(|| "文件访问插件没有加载".to_string())?;
    let aliases = research_directory_aliases(canonical, path);
    for dir in &aliases {
        scope
            .allow_directory(&dir, true)
            .map_err(|e| format!("无法允许访问研究文件夹 {}: {e}", dir.display()))?;
    }
    let display = display_root(canonical, path);
    Ok(if aliases.contains(&PathBuf::from(&display)) {
        display
    } else {
        strip_windows_verbatim_prefix(canonical)
    })
}

fn research_directory_aliases(canonical: &Path, path: &str) -> Vec<PathBuf> {
    let stripped = strip_windows_verbatim_prefix(canonical);
    let display = display_root(canonical, path);
    // The scope check may see either the canonical form (\\?\C:\..., /private/var/...) or the
    // form the user picked, so allow all of them; they name the same directory.
    let mut allowed: Vec<PathBuf> = vec![canonical.to_path_buf()];
    for candidate in [
        PathBuf::from(&stripped),
        PathBuf::from(&display),
        PathBuf::from(path),
    ] {
        if candidate.is_absolute()
            && !allowed.contains(&candidate)
            && candidate
                .canonicalize()
                .is_ok_and(|resolved| resolved == canonical)
        {
            allowed.push(candidate);
        }
    }
    allowed
}

fn resolve_research_root(path: &str) -> Result<PathBuf, String> {
    if path.trim().is_empty() {
        return Err("研究文件夹路径为空".to_string());
    }
    if !Path::new(path).is_absolute() {
        return Err("projectPathNotAbsolute".to_string());
    }
    let canonical =
        std::fs::canonicalize(path).map_err(|e| format!("无法打开研究文件夹 {path}: {e}"))?;
    if !canonical.is_dir() {
        return Err(format!("这不是一个文件夹: {}", canonical.display()));
    }
    Ok(canonical)
}

pub(crate) fn strip_windows_verbatim_prefix(path: &Path) -> String {
    let path = path.to_string_lossy();
    if let Some(rest) = path.strip_prefix(r"\\?\UNC\") {
        return format!(r"\\{rest}");
    }
    if let Some(rest) = path.strip_prefix(r"\\?\") {
        return rest.to_string();
    }
    path.into_owned()
}

/// The root the frontend stores and builds every path from. canonicalize turns a mapped network
/// drive (Z:\papers) into \\?\UNC\server\share\papers; keep the drive letter the user picked, so
/// files dropped from Explorer as Z:\... still count as inside the folder.
fn display_root(canonical: &Path, picked: &str) -> String {
    let stripped = strip_windows_verbatim_prefix(canonical);
    if stripped.starts_with(r"\\") && is_drive_letter_path(picked) {
        return normalize_drive_path(picked);
    }
    stripped
}

fn is_drive_letter_path(path: &str) -> bool {
    let bytes = path.as_bytes();
    bytes.len() >= 3
        && bytes[0].is_ascii_alphabetic()
        && bytes[1] == b':'
        && matches!(bytes[2], b'\\' | b'/')
}

/// Z:/a/./b\..\c\ -> Z:\a\c
fn normalize_drive_path(path: &str) -> String {
    let (drive, rest) = path.split_at(2);
    let mut parts: Vec<&str> = Vec::new();
    for part in rest.split(|c| c == '\\' || c == '/') {
        match part {
            "" | "." => {}
            ".." => {
                parts.pop();
            }
            other => parts.push(other),
        }
    }
    format!(r"{}\{}", drive.to_ascii_uppercase(), parts.join(r"\"))
}

/// 在访达 / 资源管理器里复制的文件。剪贴板里没有文件时返回空列表。
/// 只读出路径，不碰文件本身：之后和拖进来的文件走同一套流程。
#[tauri::command]
pub fn read_clipboard_file_paths() -> Result<Vec<String>, String> {
    let mut clipboard = arboard::Clipboard::new().map_err(|error| error.to_string())?;
    match clipboard.get().file_list() {
        Ok(paths) => Ok(paths
            .into_iter()
            .map(|path| path.to_string_lossy().into_owned())
            .collect()),
        Err(arboard::Error::ContentNotAvailable) => Ok(Vec::new()),
        Err(error) => Err(error.to_string()),
    }
}

/// 外部 AI（Claude Code、Codex 等）接入 MCP 时要运行的命令：node、命令行入口、程序用的 HOME、归属助手。
/// 设置页据此拼出能直接复制的配置命令。
#[derive(serde::Serialize, Debug, PartialEq)]
#[cfg_attr(test, derive(serde::Deserialize))]
#[serde(rename_all = "camelCase")]
pub struct ExternalAiMcpLaunch {
    node: Option<String>,
    /// 安装包里没带上命令行时为空，界面上会说明
    script: Option<String>,
    app_home: Option<String>,
    /// 安装包里归属助手在程序旁边，命令行自己找不到，要在命令里指明。开发版的命令行自己会找，为空
    ownership_helper: Option<String>,
}

impl ExternalAiMcpLaunch {
    /// 外部 AI 启动 MCP 服务用的程序和参数；没有命令行入口时为空。
    /// 拼法和设置页的 externalAiMcpArguments（externalAiCommands.ts）一致
    pub(crate) fn command(&self) -> Option<(String, Vec<String>)> {
        let mut args = vec![self.script.clone()?, "mcp".to_owned()];
        if let Some(home) = &self.app_home {
            args.extend(["--app-home".to_owned(), home.clone()]);
        }
        if let Some(helper) = &self.ownership_helper {
            args.extend(["--ownership-helper".to_owned(), helper.clone()]);
        }
        Some((self.node.clone().unwrap_or_else(|| "node".to_owned()), args))
    }
}

#[tauri::command]
pub fn external_ai_mcp_launch<R: Runtime>(app: AppHandle<R>) -> ExternalAiMcpLaunch {
    use tauri::Manager;
    let app_home = std::env::var("HOME").ok().filter(|home| !home.is_empty());
    // 开发版直接跑仓库里的源码，改了马上生效
    if let Some(script) = development_cli_script() {
        return ExternalAiMcpLaunch {
            node: find_on_path("node"),
            script: Some(script),
            app_home,
            ownership_helper: None,
        };
    }
    let agents = app
        .path()
        .resource_dir()
        .ok()
        .map(|resources| resources.join("agents"));
    bundled_cli_launch(
        agents.as_deref(),
        std::env::current_exe().ok().as_deref(),
        app_home,
    )
}

/// 安装包里随包带的命令行（`agents/cli/`）、Node（`agents/node`）和程序旁边的归属助手。
/// 没带 Node 的包退回电脑上装的 Node；命令行不在就整个不可用。
fn bundled_cli_launch(
    agents: Option<&Path>,
    executable: Option<&Path>,
    app_home: Option<String>,
) -> ExternalAiMcpLaunch {
    let existing = |path: PathBuf| {
        let path = crate::local_agent::plain_path(&path);
        path.is_file().then(|| path.to_string_lossy().into_owned())
    };
    let suffix = if cfg!(windows) { ".exe" } else { "" };
    let script = agents.and_then(|agents| existing(agents.join("cli").join("project-graph.mjs")));
    let node = agents
        .and_then(|agents| existing(agents.join(format!("node{suffix}"))))
        .or_else(|| find_on_path("node"));
    let ownership_helper = executable.and_then(Path::parent).and_then(|folder| {
        existing(folder.join(format!("project-graph-ownership-helper{suffix}")))
    });
    ExternalAiMcpLaunch {
        node,
        script,
        app_home,
        ownership_helper,
    }
}

#[cfg(debug_assertions)]
fn development_cli_script() -> Option<String> {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../packages/project-graph-cli/src/cli.mjs")
        .canonicalize()
        .ok()
        .map(|script| script.to_string_lossy().into_owned())
}

#[cfg(not(debug_assertions))]
fn development_cli_script() -> Option<String> {
    None
}

/// GUI 程序（Claude Desktop 等）不一定有终端里的 PATH，所以配置里写 node 的绝对路径
fn find_on_path(name: &str) -> Option<String> {
    let names: Vec<String> = if cfg!(windows) {
        vec![format!("{name}.exe"), format!("{name}.cmd")]
    } else {
        vec![name.to_owned()]
    };
    let path = std::env::var_os("PATH")?;
    std::env::split_paths(&path)
        .flat_map(|directory| names.iter().map(move |name| directory.join(name)))
        .find(|candidate| candidate.is_file())
        .map(|candidate| candidate.to_string_lossy().into_owned())
}

#[cfg(test)]
mod tests {
    use super::{
        bundled_cli_launch, development_cli_script, display_root, research_directory_aliases,
        resolve_research_root, strip_windows_verbatim_prefix, ExternalAiMcpLaunch,
    };
    use std::path::Path;

    #[test]
    fn canonical_path_returns_registered_root_without_changing_it() {
        let path = std::env::temp_dir().canonicalize().unwrap();
        let root = super::ResearchRoot(
            std::sync::Mutex::new(Some(path.clone())),
            Default::default(),
        );
        assert_eq!(root.canonical_path().unwrap(), path);
        assert_eq!(root.canonical_path().unwrap(), path);
    }

    #[test]
    fn rollback_uses_only_previously_registered_roots_even_if_the_disk_is_gone() {
        let root = super::ResearchRoot::default();
        let path = std::env::temp_dir().join("disconnected-research-project");
        let display = path.to_string_lossy().into_owned();
        root.1.lock().unwrap().insert(display.clone(), path.clone());
        assert_eq!(root.restore(&display).unwrap(), display);
        assert_eq!(root.canonical_path().unwrap(), path);
        assert_eq!(root.restore("/not-registered").unwrap(), "");
        assert!(root.canonical_path().is_err());
    }

    #[test]
    fn resolves_only_existing_directories() {
        let base = std::env::temp_dir().join(format!(
            "research-workbench-root-tests-{}",
            std::process::id()
        ));
        let folder = base.join("论文 papers");
        std::fs::create_dir_all(&folder).unwrap();
        let file = folder.join("note.md");
        std::fs::write(&file, "x").unwrap();

        let resolved =
            resolve_research_root(&folder.join("..").join("论文 papers").to_string_lossy())
                .unwrap();
        assert_eq!(resolved, std::fs::canonicalize(&folder).unwrap());
        assert!(resolve_research_root("").is_err());
        assert!(resolve_research_root("   ").is_err());
        assert!(resolve_research_root(".").is_err());
        assert!(resolve_research_root(&file.to_string_lossy()).is_err());
        assert!(resolve_research_root(&base.join("missing").to_string_lossy()).is_err());

        std::fs::remove_dir_all(&base).unwrap();
    }

    #[test]
    fn grants_only_the_selected_directory_and_its_aliases_not_its_parent() {
        let picked = std::env::temp_dir().join(format!("selected-{}", std::process::id()));
        std::fs::create_dir_all(&picked).unwrap();
        let canonical = picked.canonicalize().unwrap();
        let aliases = research_directory_aliases(&canonical, &picked.to_string_lossy());
        assert!(aliases.contains(&canonical));
        assert!(aliases.contains(&picked));
        assert!(!aliases
            .iter()
            .any(|path| path == canonical.parent().unwrap()));
        let same = research_directory_aliases(&canonical, &canonical.to_string_lossy());
        #[cfg(not(windows))]
        assert_eq!(same, vec![canonical.clone()]);
        assert!(same
            .iter()
            .all(|path| path.file_name() == canonical.file_name()));
        let relative = research_directory_aliases(&canonical, "relative/selected");
        assert!(!relative.iter().any(|path| path.is_relative()));
        assert!(
            !research_directory_aliases(&canonical, &std::env::temp_dir().to_string_lossy())
                .contains(&std::env::temp_dir())
        );
        std::fs::remove_dir_all(picked).unwrap();
    }

    #[cfg(unix)]
    #[test]
    fn symlinks_and_parent_segments_only_grant_the_resolved_directory() {
        let base = std::env::temp_dir().join(format!("selected-link-{}", std::process::id()));
        std::fs::create_dir_all(base.join("real/child")).unwrap();
        std::os::unix::fs::symlink(base.join("real/child"), base.join("link")).unwrap();
        let picked = base.join("link/..");
        let canonical = resolve_research_root(&picked.to_string_lossy()).unwrap();
        assert_eq!(canonical, base.join("real").canonicalize().unwrap());
        for alias in research_directory_aliases(&canonical, &picked.to_string_lossy()) {
            assert_eq!(alias.canonicalize().unwrap(), canonical);
        }
        std::fs::remove_dir_all(base).unwrap();
    }

    #[test]
    fn strips_verbatim_prefixes() {
        assert_eq!(
            strip_windows_verbatim_prefix(Path::new(r"\\?\C:\Research")),
            r"C:\Research"
        );
        assert_eq!(
            strip_windows_verbatim_prefix(Path::new(r"\\?\UNC\server\share\papers")),
            r"\\server\share\papers"
        );
        assert_eq!(
            strip_windows_verbatim_prefix(Path::new("/Users/alice/Research")),
            "/Users/alice/Research"
        );
    }

    #[test]
    fn keeps_the_mapped_drive_the_user_picked() {
        let unc = Path::new(r"\\?\UNC\nas\share\papers");
        assert_eq!(display_root(unc, r"z:\papers\"), r"Z:\papers");
        assert_eq!(display_root(unc, r"Z:/lab/./x/../papers"), r"Z:\lab\papers");
        assert_eq!(
            display_root(unc, r"\\nas\share\papers"),
            r"\\nas\share\papers"
        );
        assert_eq!(
            display_root(Path::new(r"\\?\C:\Research"), r"c:\Research"),
            r"C:\Research"
        );
        assert_eq!(
            display_root(Path::new("/Users/alice/Research"), "/Users/alice/Research/"),
            "/Users/alice/Research"
        );
    }

    #[test]
    fn development_build_points_external_ai_at_the_repository_cli() {
        let script = development_cli_script().expect("the dev build knows the repository");
        assert!(script.ends_with("cli.mjs") && Path::new(&script).is_file());
    }

    #[test]
    fn installed_build_offers_the_bundled_cli_with_its_own_node_and_the_helper_beside_the_app() {
        let suffix = if cfg!(windows) { ".exe" } else { "" };
        let base = std::env::temp_dir().join(format!("bundled-cli-launch-{}", std::process::id()));
        std::fs::create_dir_all(&base).unwrap();
        let base = base.canonicalize().unwrap();
        let agents = base.join("resources").join("agents");
        let program = base.join("bin").join(format!("labweave{suffix}"));
        std::fs::create_dir_all(agents.join("cli")).unwrap();
        std::fs::create_dir_all(program.parent().unwrap()).unwrap();
        let text = |path: &Path| {
            crate::local_agent::plain_path(path)
                .to_string_lossy()
                .into_owned()
        };
        let home = Some("/home/me".to_owned());

        // 包里什么都没带：没有命令行入口，界面据此显示「不可用」
        let empty = bundled_cli_launch(Some(&agents), Some(&program), home.clone());
        assert_eq!(empty.script, None);
        assert_eq!(empty.ownership_helper, None);
        assert_eq!(empty.app_home, home);
        assert_eq!(bundled_cli_launch(None, None, None).script, None);

        let script = agents.join("cli").join("project-graph.mjs");
        let node = agents.join(format!("node{suffix}"));
        let helper = program
            .parent()
            .unwrap()
            .join(format!("project-graph-ownership-helper{suffix}"));
        for file in [&script, &node, &helper] {
            std::fs::write(file, "").unwrap();
        }
        assert_eq!(
            bundled_cli_launch(Some(&agents), Some(&program), home.clone()),
            ExternalAiMcpLaunch {
                node: Some(text(&node)),
                script: Some(text(&script)),
                app_home: home,
                ownership_helper: Some(text(&helper)),
            }
        );
        std::fs::remove_dir_all(&base).unwrap();
    }
}
