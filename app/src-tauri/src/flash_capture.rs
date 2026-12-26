use crate::cmd::research::ResearchRoot;
use std::io::Write;
use std::os::windows::process::CommandExt;
use std::process::{Command, Stdio};
use tauri::ipc::{InvokeBody, Request};
use tauri::Manager;

fn helper() -> Result<Command, String> {
    // Only the helper beside the installed executable is trusted, never one from a research folder.
    let path = std::env::current_exe()
        .map_err(|e| e.to_string())?
        .with_file_name("LabWeaveFlash.exe");
    if !path.is_file() || path.is_symlink() {
        return Err("flashMissing".into());
    }
    Ok(Command::new(path))
}

fn start(mut command: Command) -> Result<(), String> {
    let mut child = command.spawn().map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        if let Err(error) = child.wait() {
            eprintln!("[flash] {error}");
        }
    });
    Ok(())
}

pub fn follow(app: &tauri::AppHandle) -> Result<(), String> {
    let mut command = helper()?;
    let folder = app.path().app_config_dir().map_err(|e| e.to_string())?;
    command
        .arg("--follow")
        .arg(std::process::id().to_string())
        .arg(folder.join("settings.json"));
    start(command)
}

#[tauri::command]
pub fn launch_flash_capture(
    app: tauri::AppHandle,
    state: tauri::State<'_, ResearchRoot>,
    capture: Option<bool>,
) -> Result<(), String> {
    if capture == Some(true) {
        let mut command = helper()?;
        // An explicit empty root saves to the inbox instead of another profile's last project.
        command
            .arg("--once")
            .arg(state.canonical_path().unwrap_or_default());
        return start(command);
    }
    follow(&app)
}

#[tauri::command]
pub async fn recognize_flash_image(request: Request<'_>) -> Result<String, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("invalidImage".into());
    };
    if bytes.is_empty() || bytes.len() > 8 * 1024 * 1024 {
        return Err("invalidImage".into());
    }
    let input = bytes.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut child = helper()?
            .arg("--ocr")
            .creation_flags(0x08000000)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .spawn()
            .map_err(|e| e.to_string())?;
        let write = child
            .stdin
            .take()
            .ok_or_else(|| "flashInput".to_string())?
            .write_all(&input);
        let result = child.wait_with_output().map_err(|e| e.to_string())?;
        write.map_err(|e| e.to_string())?;
        if !result.status.success() || result.stdout.len() > 64000 {
            return Err("flashRecognition".into());
        }
        String::from_utf8(result.stdout).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}
