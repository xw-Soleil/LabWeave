#[cfg(target_os = "linux")]
use crate::flash_linux as native;
#[cfg(target_os = "macos")]
use crate::flash_macos as native;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{
    ipc::{InvokeBody, Request, Response},
    AppHandle, Emitter, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};

const MAX_BYTES: usize = 8 * 1024 * 1024;
static REGISTERED: AtomicBool = AtomicBool::new(false);
static SELECTING: AtomicBool = AtomicBool::new(false);

pub struct Shot {
    pub bytes: Vec<u8>,
    pub title: String,
    pub reference: String,
}

pub fn install(app: &AppHandle) {
    if native::install(app).is_ok() {
        set_registered(app, true);
    }
    if let Some(main) = app.get_webview_window("main") {
        let handle = app.clone();
        main.on_window_event(move |event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                for (label, card) in handle.webview_windows() {
                    if label.starts_with("flash-") {
                        let _ = card.destroy();
                    }
                }
            }
        });
    }
}

pub fn set_registered(app: &AppHandle, registered: bool) {
    REGISTERED.store(registered, Ordering::Release);
    let _ = app.emit_to("main", "flash-registration", registered);
}

#[tauri::command]
pub fn flash_shortcut_registered() -> bool {
    REGISTERED.load(Ordering::Acquire)
}

pub fn shortcut(app: &AppHandle) {
    if SELECTING.load(Ordering::Acquire) {
        return;
    }
    // A PDF may still be the active LabWeave tab while the user is in another app.
    let Some(main) = app.get_webview_window("main") else {
        return;
    };
    if let Err(error) = app.emit_to("main", "flash-shortcut", main.is_focused().unwrap_or(false)) {
        eprintln!("[flash] {error}");
    }
}

fn packet(shot: Shot) -> Result<Vec<u8>, String> {
    if shot.bytes.is_empty() {
        return Err("flashUnavailable".into());
    }
    if shot.bytes.len() > MAX_BYTES {
        return Err("flashTooLarge".into());
    }
    // Only a real local PDF may become a file source. Do not interpret a malformed URL as a path.
    let mut reference = shot.reference;
    let mut page = None;
    if reference.len() > 8192 {
        reference.clear();
    } else if reference.starts_with('/') || reference.starts_with("file:") {
        let path = if reference.starts_with('/') {
            Some(std::path::PathBuf::from(&reference))
        } else {
            tauri::Url::parse(&reference).ok().and_then(|url| {
                if url.host_str().is_some() || url.query().is_some() {
                    return None;
                }
                page = url.fragment().and_then(|fragment| {
                    fragment.split('&').find_map(|field| {
                        field
                            .strip_prefix("page=")?
                            .parse::<u32>()
                            .ok()
                            .filter(|p| *p > 0)
                    })
                });
                url.to_file_path().ok()
            })
        };
        reference = path
            .filter(|p| {
                p.is_absolute()
                    && p.extension().is_some_and(|e| e.eq_ignore_ascii_case("pdf"))
                    && p.is_file()
            })
            .and_then(|p| p.into_os_string().into_string().ok())
            .unwrap_or_default();
    }
    let meta = serde_json::to_vec(&serde_json::json!({
        "title": shot.title.chars().take(512).collect::<String>(),
        "reference": reference, "page": page
    }))
    .map_err(|e| e.to_string())?;
    // One binary IPC reply binds the metadata and PNG together without a base64 copy.
    let mut bytes = Vec::with_capacity(4 + meta.len() + shot.bytes.len());
    bytes.extend_from_slice(&(meta.len() as u32).to_be_bytes());
    bytes.extend_from_slice(&meta);
    bytes.extend_from_slice(&shot.bytes);
    Ok(bytes)
}

#[tauri::command]
pub async fn launch_flash_capture(
    window: WebviewWindow,
    capture: bool,
) -> Result<Response, String> {
    if window.label() != "main" || !capture {
        return Err("flashUnavailable".into());
    }
    if SELECTING.swap(true, Ordering::AcqRel) {
        return Ok(Response::new(Vec::<u8>::new()));
    }
    let result = tauri::async_runtime::spawn_blocking(|| {
        native::capture()?
            .map(packet)
            .transpose()
            .map(Option::unwrap_or_default)
    })
    .await;
    SELECTING.store(false, Ordering::Release);
    Ok(Response::new(result.map_err(|e| e.to_string())??))
}

#[tauri::command]
pub async fn recognize_flash_image(request: Request<'_>) -> Result<String, String> {
    let InvokeBody::Raw(bytes) = request.body() else {
        return Err("invalidImage".into());
    };
    if bytes.is_empty() || bytes.len() > MAX_BYTES {
        return Err("invalidImage".into());
    }
    let input = bytes.clone();
    let text = tauri::async_runtime::spawn_blocking(move || native::recognize(&input))
        .await
        .map_err(|e| e.to_string())??;
    // The library's schema measures text in UTF-16 code units.
    let mut left = 16000usize;
    Ok(text
        .chars()
        .take_while(|c| {
            if c.len_utf16() > left {
                return false;
            }
            left -= c.len_utf16();
            true
        })
        .collect())
}

#[tauri::command]
pub async fn open_flash_card(window: WebviewWindow, id: String) -> Result<(), String> {
    if window.label() != "main"
        || id.len() != 36
        || !id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-')
    {
        return Err("flashUnavailable".into());
    }
    let app = window.app_handle();
    let card = WebviewWindowBuilder::new(
        app,
        format!("flash-{id}"),
        WebviewUrl::App("flash.html".into()),
    )
    .title("LabWeave")
    .inner_size(410., 248.)
    .min_inner_size(360., 212.)
    .decorations(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .visible(false)
    .build()
    .map_err(|e| e.to_string())?;
    let handle = app.clone();
    card.on_window_event(move |event| {
        if matches!(event, tauri::WindowEvent::Destroyed) {
            let _ = handle.emit_to("main", "flash-closed", &id);
        }
    });
    if let Ok(cursor) = app.cursor_position() {
        if let Ok(Some(monitor)) = app.monitor_from_point(cursor.x, cursor.y) {
            let available = monitor.work_area();
            let scale = monitor.scale_factor();
            let x = available.position.x as f64;
            let y = available.position.y as f64;
            let right = x + available.size.width as f64;
            let bottom = y + available.size.height as f64;
            let top = if cursor.y + 264. * scale < bottom {
                cursor.y + 8. * scale
            } else {
                cursor.y - 256. * scale
            };
            let pos = tauri::PhysicalPosition::new(
                cursor.x.min(right - 418. * scale).max(x) as i32,
                top.min(bottom - 248. * scale).max(y) as i32,
            );
            // Wayland compositors can reject client-specified placement.
            let _ = card.set_position(pos);
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn metadata_and_image_travel_together() {
        let path = std::env::temp_dir().join(format!("flash 论文 #{}.pdf", std::process::id()));
        let file = std::fs::File::create_new(&path).unwrap();
        let mut url = tauri::Url::from_file_path(&path).unwrap();
        url.set_fragment(Some("page=13&zoom=100"));
        let bytes = packet(Shot {
            bytes: vec![128, 0, 255],
            title: "文献".into(),
            reference: url.to_string(),
        })
        .unwrap();
        drop(file);
        std::fs::remove_file(&path).unwrap();
        let end = 4 + u32::from_be_bytes(bytes[..4].try_into().unwrap()) as usize;
        let info: serde_json::Value = serde_json::from_slice(&bytes[4..end]).unwrap();
        assert_eq!(info["reference"], path.to_str().unwrap());
        assert_eq!(info["page"], 13);
        assert_eq!(&bytes[end..], &[128, 0, 255]);
    }

    #[test]
    fn rejects_large_screenshots() {
        assert_eq!(
            packet(Shot {
                bytes: vec![0; MAX_BYTES + 1],
                title: String::new(),
                reference: String::new()
            })
            .unwrap_err(),
            "flashTooLarge"
        );
    }
}
