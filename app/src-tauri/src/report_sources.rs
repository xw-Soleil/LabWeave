use crate::local_agent::account_home_dir;
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::{HashMap, VecDeque},
    fs::{self, File, OpenOptions},
    io::{BufRead, BufReader, Read, Seek, SeekFrom},
    path::{Component, Path, PathBuf},
    sync::LazyLock,
    time::UNIX_EPOCH,
};

const READ_ERROR: &str = "unavailable";
const MAX_INDEX: u64 = 8 << 20;
const MAX_LOG: u64 = 64 << 20;
const MAX_LINE: usize = 4 << 20;
const MAX_PREVIEW: usize = 512 << 10;
static SESSION_ID: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?i)^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$").unwrap()
});
static ROLLOUT: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^rollout-[0-9]{4}(?:-[0-9]{2}){2}T[0-9]{2}(?:-[0-9]{2}){2}-").unwrap()
});

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Provider {
    Codex,
    Claude,
}

impl Provider {
    fn root(self) -> Result<PathBuf, &'static str> {
        self.root_with(|name| std::env::var_os(name).map(PathBuf::from))
    }

    fn root_with(
        self,
        lookup: impl FnOnce(&str) -> Option<PathBuf>,
    ) -> Result<PathBuf, &'static str> {
        let (name, folder) = match self {
            Self::Codex => ("CODEX_HOME", ".codex"),
            Self::Claude => ("CLAUDE_CONFIG_DIR", ".claude"),
        };
        if let Some(path) = lookup(name).filter(|v| !v.as_os_str().is_empty()) {
            // 不把相对路径解释为当前白板目录，也不在自定义路径无效时回退到其他账户数据。
            return path.is_absolute().then_some(path).ok_or(READ_ERROR);
        }
        // 开发版 HOME 是隔离目录，本机客户端把会话放在登录账户下。
        Ok(account_home_dir().map_err(|_| READ_ERROR)?.join(folder))
    }
}

#[derive(Serialize)]
pub struct Session {
    id: String,
    title: String,
    modified: u64,
    #[serde(skip)]
    path: PathBuf,
}

#[derive(Serialize)]
pub struct Transcript {
    messages: VecDeque<Message>,
    partial: bool,
}

#[derive(Serialize)]
struct Message {
    role: String,
    text: String,
}

fn plain(path: &Path, directory: bool) -> bool {
    path.symlink_metadata().is_ok_and(|m| {
        #[cfg(windows)]
        {
            use std::os::windows::fs::MetadataExt;
            // 同时拒绝 Windows junction 和符号链接。
            if m.file_attributes() & 0x400 != 0 {
                return false;
            }
        }
        if directory {
            m.is_dir()
        } else {
            m.is_file()
        }
    })
}

// 目录枚举后文件可能被替换。索引和正文都从可信根目录逐级打开，不用先检查再打开的路径读内容。
fn local_file(root: &Path, path: &Path) -> Option<File> {
    let relative = path.strip_prefix(root).ok()?;
    if !root.is_absolute()
        || relative.as_os_str().is_empty()
        || !relative
            .components()
            .all(|c| matches!(c, Component::Normal(_)))
    {
        return None;
    }
    #[cfg(unix)]
    {
        use std::ffi::CString;
        use std::os::unix::{
            ffi::OsStrExt,
            fs::{MetadataExt, OpenOptionsExt},
            io::{AsRawFd, FromRawFd},
        };
        let mut current = OpenOptions::new()
            .read(true)
            .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW)
            .open(root)
            .ok()?;
        let mut parts = relative.iter().peekable();
        while let Some(name) = parts.next() {
            let name = CString::new(name.as_bytes()).ok()?;
            let flags = libc::O_RDONLY
                | libc::O_NOFOLLOW
                | libc::O_NONBLOCK
                | libc::O_CLOEXEC
                | if parts.peek().is_some() {
                    libc::O_DIRECTORY
                } else {
                    0
                };
            // SAFETY: name 以 NUL 结尾，current 在调用期间有效，成功时 fd 的唯一所有权移交给 File。
            let fd = unsafe { libc::openat(current.as_raw_fd(), name.as_ptr(), flags) };
            if fd < 0 {
                return None;
            }
            current = unsafe { File::from_raw_fd(fd) };
        }
        let meta = current.metadata().ok()?;
        (meta.is_file() && meta.nlink() == 1).then_some(current)
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::{MetadataExt, OpenOptionsExt};
        let mut dirs = Vec::new();
        let mut current = PathBuf::new();
        for part in std::iter::once(root.as_os_str()).chain(relative.iter()) {
            current.push(part);
            let directory = current != path;
            // 保持父目录句柄，不共享删除权限，拒绝 junction 和软链接重解析。
            let file = OpenOptions::new()
                .read(true)
                .share_mode(3)
                .custom_flags(0x00200000 | if directory { 0x02000000 } else { 0 })
                .open(&current)
                .ok()?;
            let meta = file.metadata().ok()?;
            if meta.file_attributes() & 0x400 != 0 {
                return None;
            }
            if !directory {
                return meta.is_file().then_some(file);
            }
            if !meta.is_dir() {
                return None;
            }
            dirs.push(file);
        }
        None
    }
}

fn children(path: &Path, directory: bool) -> Result<Vec<PathBuf>, &'static str> {
    if !plain(path, true) {
        return Ok(vec![]);
    }
    let entries = fs::read_dir(path).map_err(|_| READ_ERROR)?;
    Ok(entries
        .filter_map(Result::ok)
        .map(|entry| entry.path())
        .filter(|entry| plain(entry, directory))
        .collect())
}

fn codex_folders(root: &Path) -> Result<Vec<PathBuf>, &'static str> {
    let mut directories = vec![root.join("sessions")];
    for width in [4, 2, 2] {
        let mut next = vec![];
        for directory in directories {
            next.extend(children(&directory, true)?.into_iter().filter(|p| {
                p.file_name()
                    .and_then(|s| s.to_str())
                    .is_some_and(|d| d.len() == width && d.bytes().all(|c| c.is_ascii_digit()))
            }));
        }
        directories = next;
    }
    Ok(directories)
}

// 目录只看文件名、修改时间和客户端已有的索引，不读取第一条提问作为标题。
fn titles(provider: Provider, root: &Path, path: &Path) -> HashMap<String, String> {
    let mut names = HashMap::new();
    let mut add = |entry: &Value, id: &str, title: &str| {
        if let (Some(id), Some(title)) = (entry[id].as_str(), entry[title].as_str()) {
            names.insert(id.to_owned(), title.chars().take(120).collect());
        }
    };
    let Some(file) = local_file(root, path) else {
        return names;
    };
    let mut source = String::new();
    if !file.metadata().is_ok_and(|m| m.len() <= MAX_INDEX)
        || !file
            .take(MAX_INDEX + 1)
            .read_to_string(&mut source)
            .is_ok_and(|n| n as u64 <= MAX_INDEX)
    {
        return names;
    }
    match provider {
        Provider::Codex => {
            for row in source
                .lines()
                .filter_map(|l| serde_json::from_str::<Value>(l).ok())
            {
                add(&row, "id", "thread_name");
            }
        }
        Provider::Claude => {
            if let Ok(value) = serde_json::from_str::<Value>(&source) {
                if let Some(entries) = value["entries"].as_array() {
                    for entry in entries {
                        add(entry, "sessionId", "summary");
                        add(entry, "sessionId", "customTitle");
                    }
                }
            }
        }
    }
    names
}

fn sessions(provider: Provider, root: &Path, list: bool) -> Result<Vec<Session>, &'static str> {
    if !root.is_absolute() || !plain(root, true) {
        return Err(READ_ERROR);
    }
    let dirs = match provider {
        Provider::Codex => codex_folders(root)?,
        Provider::Claude => children(&root.join("projects"), true)?,
    };
    let mut entries = vec![];
    let mut names = if list && matches!(provider, Provider::Codex) {
        titles(provider, root, &root.join("session_index.jsonl"))
    } else {
        HashMap::new()
    };
    for dir in dirs {
        if list && matches!(provider, Provider::Claude) {
            names = titles(provider, root, &dir.join("sessions-index.json"));
        }
        for path in children(&dir, false)? {
            let Some(stem) = path
                .file_name()
                .and_then(|s| s.to_str())
                .and_then(|s| s.strip_suffix(".jsonl"))
            else {
                continue;
            };
            let id = match provider {
                Provider::Codex => {
                    let Some(id) = ROLLOUT.find(stem).map(|prefix| &stem[prefix.end()..]) else {
                        continue;
                    };
                    id
                }
                Provider::Claude => stem,
            };
            if !SESSION_ID.is_match(id) {
                continue;
            }
            let modified = path
                .metadata()
                .and_then(|m| m.modified())
                .ok()
                .and_then(|v| v.duration_since(UNIX_EPOCH).ok())
                .map_or(0, |d| d.as_millis() as u64);
            let title = names.get(id).cloned().unwrap_or_else(|| match provider {
                Provider::Codex => String::new(),
                Provider::Claude => dir
                    .file_name()
                    .unwrap_or_default()
                    .to_string_lossy()
                    .rsplit('-')
                    .next()
                    .unwrap_or_default()
                    .chars()
                    .take(120)
                    .collect(),
            });
            entries.push(Session {
                id: id.to_owned(),
                title,
                modified,
                path,
            });
        }
    }
    entries.sort_unstable_by_key(|s| std::cmp::Reverse(s.modified));
    Ok(entries)
}

// 同一条输入可能同时包含用户问题、客户端补充的上下文和工具块，拼接前逐块筛选。
fn visible_text<'a>(role: &str, value: &'a str) -> Option<&'a str> {
    let mut text = value.trim();
    if role == "user" {
        if [
            "<environment_context>",
            "# AGENTS.md instructions",
            "<user_instructions>",
            "<turn_aborted>",
            "<local-command-",
            "<command-name>",
            "<system-reminder>",
        ]
        .iter()
        .any(|s| text.starts_with(s))
        {
            return None;
        }
        if text.starts_with("# Files mentioned by the user:") {
            text = text.split_once("## My request:")?.1.trim();
        }
        if text.starts_with("# Context from my IDE setup:") {
            text = text.split_once("## My request for Codex:")?.1.trim();
        }
    }
    (!text.is_empty()).then_some(text)
}

fn visible(provider: Provider, row: &Value) -> Option<(Message, bool)> {
    let kind = row["type"].as_str()?;
    let mut fallback = false;
    let (role, content) = match provider {
        Provider::Codex => {
            let payload = &row["payload"];
            if payload["phase"]
                .as_str()
                .is_some_and(|p| p != "final_answer")
                || payload["channel"].as_str().is_some_and(|c| c != "final")
            {
                return None;
            }
            match kind {
                "response_item" if payload["type"] == "message" => {
                    (payload["role"].as_str()?, &payload["content"])
                }
                // 部分旧版本只写 event_msg。两种格式同时存在时不重复展示。
                "event_msg" => {
                    fallback = true;
                    let role = match payload["type"].as_str()? {
                        "user_message" => "user",
                        "agent_message" => "assistant",
                        _ => return None,
                    };
                    (role, &payload["message"])
                }
                _ => return None,
            }
        }
        Provider::Claude => {
            if row["isMeta"] == true
                || row["isSidechain"] == true
                || row["isCompactSummary"] == true
                || row["message"]["role"] != kind
            {
                return None;
            }
            (kind, &row["message"]["content"])
        }
    };
    if !matches!(role, "user" | "assistant") {
        return None;
    }
    let text = match content {
        Value::String(s) => visible_text(role, s)?.to_owned(),
        Value::Array(items) => items
            .iter()
            .filter(|x| {
                matches!(
                    x["type"].as_str(),
                    Some("text" | "input_text" | "output_text")
                )
            })
            .filter_map(|x| visible_text(role, x["text"].as_str()?))
            .collect::<Vec<_>>()
            .join("\n"),
        _ => return None,
    };
    if text.is_empty() {
        return None;
    }
    Some((
        Message {
            role: role.to_owned(),
            text,
        },
        fallback,
    ))
}

#[derive(Default)]
struct Preview {
    items: VecDeque<Message>,
    size: usize,
    partial: bool,
    last_fallback: bool,
}

impl Preview {
    fn push(&mut self, item: Message, fallback: bool) {
        if item.text.len() > MAX_PREVIEW {
            self.partial = true;
            return;
        }
        // 同一方连续发言时优先保留 response_item，兼容 event_msg 先到或后到。
        // 只处理这一段，不丢弃前几轮旧格式的问答或另一方仅有的记录。
        if self.last_fallback != fallback {
            while self.items.back().is_some_and(|last| last.role == item.role) {
                if fallback {
                    return;
                }
                self.size -= self.items.pop_back().unwrap().text.len();
            }
        }
        self.last_fallback = fallback;
        self.size += item.text.len();
        self.items.push_back(item);
        while self.size > MAX_PREVIEW || self.items.len() > 500 {
            self.size -= self.items.pop_front().unwrap().text.len();
            self.partial = true;
        }
    }
}

fn transcript(provider: Provider, root: &Path, id: &str) -> Result<Transcript, &'static str> {
    if !SESSION_ID.is_match(id) {
        return Err("missing");
    }
    // 不接受界面传来的路径。每次重查限定目录，拒绝重名和动态变成链接的文件。
    let mut matched = sessions(provider, root, false)?
        .into_iter()
        .filter(|s| s.id == id);
    let path = matched.next().ok_or("missing")?.path;
    if matched.next().is_some() {
        return Err("missing");
    }
    let mut file = local_file(root, &path).ok_or("missing")?;
    let size = file.metadata().map_err(|_| READ_ERROR)?.len();
    let mut partial = size > MAX_LOG;
    if partial {
        file.seek(SeekFrom::End(-(MAX_LOG as i64)))
            .map_err(|_| READ_ERROR)?;
    }
    let mut reader = BufReader::new(file.take(MAX_LOG));
    if partial {
        reader.skip_until(b'\n').map_err(|_| READ_ERROR)?;
    }
    let mut preview = Preview::default();
    let mut buf = Vec::new();
    loop {
        buf.clear();
        let len = (&mut reader)
            .take((MAX_LINE + 1) as u64)
            .read_until(b'\n', &mut buf)
            .map_err(|_| READ_ERROR)?;
        if len == 0 {
            break;
        }
        if len > MAX_LINE {
            if !buf.ends_with(b"\n") {
                reader.skip_until(b'\n').map_err(|_| READ_ERROR)?;
            }
            partial = true;
            continue;
        }
        let Ok(value) = serde_json::from_slice::<Value>(&buf) else {
            partial = true;
            continue;
        };
        if let Some((msg, fallback)) = visible(provider, &value) {
            preview.push(msg, fallback);
        }
    }
    if preview.items.is_empty() {
        return Err("empty");
    }
    Ok(Transcript {
        messages: preview.items,
        partial: partial || preview.partial,
    })
}

#[tauri::command]
pub async fn list_report_sessions(
    window: tauri::WebviewWindow,
    provider: Provider,
) -> Result<Vec<Session>, &'static str> {
    if window.label() != "main" {
        return Err(READ_ERROR);
    }
    tauri::async_runtime::spawn_blocking(move || sessions(provider, &provider.root()?, true))
        .await
        .map_err(|_| READ_ERROR)?
}

#[tauri::command]
pub async fn read_report_session(
    window: tauri::WebviewWindow,
    provider: Provider,
    id: String,
) -> Result<Transcript, &'static str> {
    if window.label() != "main" {
        return Err(READ_ERROR);
    }
    tauri::async_runtime::spawn_blocking(move || transcript(provider, &provider.root()?, &id))
        .await
        .map_err(|_| READ_ERROR)?
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const ID: &str = "01234567-89ab-7def-8123-456789abcdef";
    const DATE: &str = "sessions/2026/12/19";

    struct Fixture(PathBuf);
    impl Fixture {
        fn new() -> Self {
            let path = std::env::temp_dir()
                .join(format!("labweave-sources-{}", getrandom::u64().unwrap()));
            fs::create_dir(&path).unwrap();
            Self(path)
        }

        fn log(&self, directory: &str, name: &str, items: &[Value]) -> PathBuf {
            let root = self.0.join(directory);
            fs::create_dir_all(&root).unwrap();
            let file = root.join(format!("{name}.jsonl"));
            fs::write(
                &file,
                items
                    .iter()
                    .map(Value::to_string)
                    .collect::<Vec<_>>()
                    .join("\n"),
            )
            .unwrap();
            file
        }
    }
    impl Drop for Fixture {
        fn drop(&mut self) {
            fs::remove_dir_all(&self.0).unwrap();
        }
    }

    #[test]
    fn client_home_overrides_are_independent_and_never_use_the_working_directory() {
        let fixture = Fixture::new();
        let home = account_home_dir().unwrap();
        for (provider, config, folder) in [
            (Provider::Codex, "CODEX_HOME", ".codex"),
            (Provider::Claude, "CLAUDE_CONFIG_DIR", ".claude"),
        ] {
            let chosen = fixture.0.join(config);
            assert_eq!(
                provider
                    .root_with(|key| (key == config).then(|| chosen.clone()))
                    .unwrap(),
                chosen
            );
            assert_eq!(provider.root_with(|_| None).unwrap(), home.join(folder));
            assert_eq!(
                provider.root_with(|_| Some(PathBuf::new())).unwrap(),
                home.join(folder)
            );
            assert!(provider
                .root_with(|_| Some(PathBuf::from("../workspace")))
                .is_err());
        }
        assert!(local_file(&fixture.0, &fixture.0.join("../outside.json")).is_none());
    }

    #[cfg(unix)]
    #[test]
    fn neither_replaced_directories_nor_linked_indexes_can_supply_text() {
        use std::os::unix::fs::symlink;
        let root = Fixture::new();
        let outside = Fixture::new();
        let selected = root.log("projects/example", ID, &[]);
        let other = outside.log(
            "elsewhere",
            ID,
            &[json!({"type":"user","message":{"role":"user","content":"private"}})],
        );
        let index = outside.log("", "index", &[json!({"id":ID,"thread_name":"private"})]);
        let index_name = root.0.join("session_index.jsonl");
        fs::hard_link(index, &index_name).unwrap();
        assert!(titles(Provider::Codex, &root.0, &index_name).is_empty());
        assert!(local_file(&root.0, &other).is_none());
        assert!(local_file(&root.0, &selected).is_some());
        let project = selected.parent().unwrap();
        fs::rename(project, root.0.join("moved")).unwrap();
        symlink(other.parent().unwrap(), project).unwrap();
        assert!(local_file(&root.0, &selected).is_none());
    }

    #[test]
    fn codex_index_and_transcript_exclude_instructions_private_content_and_tool_data() {
        let root = Fixture::new();
        root.log(
            "",
            "session_index",
            &[json!({"id":ID,"thread_name":"实验"})],
        );
        root.log(DATE, &format!("rollout-2026-12-19T14-00-00-{ID}"), &[
            json!({"type":"response_item","payload":{"type":"message","role":"developer","content":"instructions"}}),
            json!({"type":"response_item","payload":{"type":"message","role":"user","content":"<environment_context>private"}}),
            json!({"type":"response_item","payload":{"type":"message","role":"user","content":[{"type":"input_text","text":"# Files mentioned by the user:\nprivate\n## My request:\n结果呢？"},{"type":"input_image","image_url":"secret"}]}}),
            json!({"type":"response_item","payload":{"type":"reasoning","role":"assistant","content":"private"}}),
            json!({"type":"response_item","payload":{"type":"function_call_output","output":"secret"}}),
            json!({"type":"response_item","payload":{"type":"message","role":"assistant","phase":"commentary","content":"private"}}),
            json!({"type":"response_item","payload":{"type":"message","role":"assistant","channel":"analysis","content":"private"}}),
            json!({"type":"event_msg","payload":{"type":"agent_message","message":"重复"}}),
            json!({"type":"response_item","payload":{"type":"message","role":"assistant","phase":"final_answer","content":[{"type":"output_text","text":"新结果"}]}}),
        ]);
        let index = sessions(Provider::Codex, &root.0, true).unwrap();
        assert_eq!(index.len(), 1);
        assert_eq!(index[0].title, "实验");
        let metadata = serde_json::to_string(&index).unwrap();
        assert!(!metadata.contains("rollout") && !metadata.contains("新结果"));
        let data = transcript(Provider::Codex, &root.0, ID).unwrap();
        assert_eq!(data.messages.len(), 2);
        assert_eq!(data.messages[0].text, "结果呢？");
        assert_eq!(data.messages[1].text, "新结果");
        assert!(!data.partial);
    }

    #[test]
    fn mixed_codex_formats_keep_both_speakers_and_adjacent_turns_once() {
        let root = Fixture::new();
        root.log(DATE, &format!("rollout-2026-12-19T14-00-00-{ID}"), &[
            json!({"type":"event_msg","payload":{"type":"user_message","message":"旧问题"}}),
            json!({"type":"event_msg","payload":{"type":"agent_message","message":"旧回答"}}),
            json!({"type":"event_msg","payload":{"type":"user_message","message":"仅事件有问题"}}),
            json!({"type":"response_item","payload":{"type":"message","role":"assistant","content":"新回答"}}),
            json!({"type":"event_msg","payload":{"type":"agent_message","message":"新回答"}}),
            json!({"type":"event_msg","payload":{"type":"user_message","message":"重复问题"}}),
            json!({"type":"response_item","payload":{"type":"message","role":"user","content":"原始问题"}}),
            json!({"type":"event_msg","payload":{"type":"agent_message","message":"仅事件有回答"}}),
        ]);
        let result = transcript(Provider::Codex, &root.0, ID).unwrap();
        let texts: Vec<_> = result.messages.iter().map(|m| m.text.as_str()).collect();
        assert_eq!(
            texts,
            [
                "旧问题",
                "旧回答",
                "仅事件有问题",
                "新回答",
                "原始问题",
                "仅事件有回答"
            ]
        );
        assert!(!result.partial);
    }

    #[test]
    fn only_the_visible_parts_of_multipart_questions_reach_the_preview() {
        let claude = json!({"type":"user","message":{"role":"user","content":[
            {"type":"text","text":"<system-reminder>before</system-reminder>"},
            {"type":"text","text":"保留问题"},
            {"type":"text","text":"  <system-reminder>after</system-reminder>"},
            {"type":"tool_result","content":"private"},
            {"type":"text","text":"和补充"}
        ]}});
        assert_eq!(
            visible(Provider::Claude, &claude).unwrap().0.text,
            "保留问题\n和补充"
        );
        let summary = json!({"type":"user","isCompactSummary":true,"message":{"role":"user","content":"private"}});
        assert!(visible(Provider::Claude, &summary).is_none());
        let codex = json!({"type":"response_item","payload":{"type":"message","role":"user","content":[
            {"type":"input_text","text":"# Context from my IDE setup:\nprivate\n## My request for Codex:\n实验怎么做？"},
            {"type":"input_text","text":"<environment_context>private"},
            {"type":"input_text","text":"# Files mentioned by the user:\nprivate\n## My request:\n列出对照。"}
        ]}});
        assert_eq!(
            visible(Provider::Codex, &codex).unwrap().0.text,
            "实验怎么做？\n列出对照。"
        );
    }

    #[test]
    fn claude_reads_selected_dialogue_only() {
        let root = Fixture::new();
        root.log("projects/-work-example",ID,&[
            json!({"type":"user","message":{"role":"user","content":"先看实验"}}),
            json!({"type":"assistant","message":{"role":"assistant","content":[{"type":"thinking","thinking":"private"},{"type":"tool_use","input":"secret"},{"type":"text","text":"7%"}]}}),
            json!({"type":"user","message":{"role":"user","content":[{"type":"tool_result","content":"secret"}]}}),
            json!({"type":"user","isMeta":true,"message":{"role":"user","content":"private"}}),
            json!({"type":"assistant","isSidechain":true,"message":{"role":"assistant","content":"private"}}),
        ]);
        fs::write(root.0.join("projects/-work-example/sessions-index.json"), json!({"entries":[{"sessionId":ID,"summary":"科研对话","fullPath":"/elsewhere/project"}]}).to_string()).unwrap();
        let index = sessions(Provider::Claude, &root.0, true).unwrap();
        assert_eq!(index[0].title, "科研对话");
        let result = transcript(Provider::Claude, &root.0, ID).unwrap();
        assert_eq!(result.messages.len(), 2);
        assert_eq!(result.messages[0].text, "先看实验");
        assert_eq!(result.messages[1].text, "7%");
    }

    #[test]
    fn legacy_duplicate_invalid_and_too_large() {
        let root = Fixture::new();
        let name = format!("rollout-2026-12-19T14-00-00-{ID}");
        root.log(DATE, &name, &[
            json!({"type":"event_msg","payload":{"type":"user_message","message":"a".repeat(MAX_PREVIEW+1)}}),
            json!({"type":"event_msg","payload":{"type":"user_message","message":"近况"}}),
            json!({"type":"event_msg","payload":{"type":"agent_message","message":"参考"}}),
        ]);
        let result = transcript(Provider::Codex, &root.0, ID).unwrap();
        assert!(result.partial);
        assert_eq!(result.messages.len(), 2);
        root.log("sessions/2026/12/20", &name, &[]);
        for id in [ID, "../../file", "not-uuid"] {
            assert!(transcript(Provider::Codex, &root.0, id).is_err());
        }
    }

    #[cfg(unix)]
    #[test]
    fn no_links_or_nested_sessions() {
        use std::os::unix::fs::symlink;
        let root = Fixture::new();
        let f = root.log(
            "projects/example/subagents",
            ID,
            &[json!({"type":"user","message":{"role":"user","content":"private"}})],
        );
        symlink(&f, root.0.join(format!("projects/example/{ID}.jsonl"))).unwrap();
        symlink(f.parent().unwrap(), root.0.join("projects/linked")).unwrap();
        assert!(sessions(Provider::Claude, &root.0, true)
            .unwrap()
            .is_empty());
        assert!(transcript(Provider::Claude, &root.0, ID).is_err());
    }
}
