use crate::flash_desktop::Shot;
use serde::Deserialize;
use std::ffi::{c_char, CStr};
use std::fs;
use std::io::Read;
use std::os::unix::fs::DirBuilderExt;
use std::path::PathBuf;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

extern "C" {
    fn lw_flash_install(handler: extern "C" fn()) -> i32;
    fn lw_flash_screen_access() -> i32;
    fn lw_flash_control_down() -> i32;
    fn lw_flash_window(selected: i32) -> *mut c_char;
    fn lw_flash_recognize(bytes: *const u8, len: usize) -> *mut c_char;
}

extern "C" fn pressed() {
    if let Some(app) = crate::APP_HANDLE.get() {
        crate::flash_desktop::shortcut(app);
    }
}

pub fn install(app: &tauri::AppHandle) -> Result<(), String> {
    crate::APP_HANDLE.get_or_init(|| app.clone());
    // The callback and app handle live for the application's entire event loop.
    if unsafe { lw_flash_install(pressed) } == 0 {
        return Err("flashShortcut".into());
    }
    Ok(())
}

// The Objective-C entry points return a strdup copy, independent of their autorelease pools.
unsafe fn take_text(raw: *mut c_char) -> Option<String> {
    if raw.is_null() {
        return None;
    }
    let text = unsafe { CStr::from_ptr(raw) }
        .to_str()
        .ok()
        .map(String::from);
    unsafe { libc::free(raw.cast()) };
    text
}

#[derive(Deserialize)]
struct Target {
    pid: u32,
    window: u32,
    bundle: String,
    title: String,
    reference: String,
}

impl Target {
    fn read(selected: bool) -> Option<Self> {
        let json = unsafe { take_text(lw_flash_window(i32::from(selected))) }?;
        serde_json::from_str(&json).ok()
    }

    fn matches(&self, other: &Self) -> bool {
        self.pid == other.pid
            && self.window == other.window
            && self.title == other.title
            && self.bundle == other.bundle
    }
}

fn query(bundle: &str) -> Option<String> {
    // Only exact, fixed application IDs enter the script. No URL, path or title is interpolated.
    let property = match bundle {
        "com.apple.Safari" | "com.apple.SafariTechnologyPreview" => "URL of current tab",
        "com.google.Chrome"
        | "com.google.Chrome.canary"
        | "org.chromium.Chromium"
        | "com.microsoft.edgemac"
        | "com.brave.Browser"
        | "com.vivaldi.Vivaldi"
        | "com.operasoftware.Opera"
        | "company.thebrowser.Browser" => "URL of active tab",
        "com.apple.Preview" | "net.sourceforge.skim-app.skim" => "path of document",
        _ => return None,
    };
    Some(format!(
        "if application id \"{bundle}\" is running then\n\
         with timeout of 3 seconds\n\
         tell application id \"{bundle}\" to return {property} of front window\n\
         end timeout\nend if"
    ))
}

fn automation(bundle: &str) -> Option<String> {
    let mut process = Command::new("/usr/bin/osascript")
        .args(["-e", &query(bundle)?])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?;
    // A pending macOS automation permission prompt should not indefinitely delay saving.
    let deadline = Instant::now() + Duration::from_secs(6);
    loop {
        match process.try_wait() {
            Ok(Some(status)) if status.success() => break,
            Ok(None) if Instant::now() < deadline => std::thread::sleep(Duration::from_millis(25)),
            _ => {
                let _ = process.kill();
                let _ = process.wait();
                return None;
            }
        }
    }
    let mut result = String::new();
    process
        .stdout
        .take()?
        .take(8194)
        .read_to_string(&mut result)
        .ok()?;
    let value = result.trim_end_matches('\n');
    (value.len() <= 8192).then(|| value.to_string())
}

fn preview_reference(path: &str, title: &str) -> Option<String> {
    let mut url = if path.starts_with('/') {
        tauri::Url::from_file_path(path).ok()?
    } else {
        tauri::Url::parse(path).ok()?
    };
    if url.scheme() != "file" || !url.path().to_ascii_lowercase().ends_with(".pdf") {
        return None;
    }
    // Only trust a page indicator at the end of Preview's window title with a valid total.
    let page = regex::Regex::new(
        r"(?i)(?:\bpage\s+|第\s*)([1-9]\d{0,5})(?:\s+of\s+|\s*[页頁]\s*[,，]?\s*共\s*)([1-9]\d{0,5})\s*[页頁]?\s*[）)]?\s*$",
    ).ok()?;
    if let Some(found) = page.captures(title) {
        if let (Ok(n), Ok(total)) = (found[1].parse::<u32>(), found[2].parse::<u32>()) {
            if n <= total {
                url.set_fragment(Some(&format!("page={n}")));
            }
        }
    }
    Some(url.into())
}

fn source(before: Option<Target>) -> Option<(String, String)> {
    let before = before?;
    let target = Target::read(true)?;
    if !before.matches(&target) {
        return None;
    }
    let mut reference = target.reference;
    if reference.is_empty() {
        reference = automation(&target.bundle).unwrap_or_default();
    }
    if !before.matches(&Target::read(false)?) {
        return None;
    }
    if target.bundle == "com.apple.Preview" {
        reference = preview_reference(&reference, &target.title).unwrap_or_default();
    }
    Some((target.title, reference))
}

struct Screenshot(PathBuf);

impl Screenshot {
    fn new() -> Result<Self, String> {
        let mut random = [0u8; 16];
        getrandom::fill(&mut random).map_err(|_| "flashUnavailable")?;
        let name = format!("labweave-{:032x}", u128::from_ne_bytes(random));
        let directory = std::env::temp_dir().join(name);
        fs::DirBuilder::new()
            .mode(0o700)
            .create(&directory)
            .map_err(|_| "flashUnavailable")?;
        Ok(Self(directory.join("selection.png")))
    }
}

impl Drop for Screenshot {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.0);
        if let Some(directory) = self.0.parent() {
            let _ = fs::remove_dir(directory);
        }
    }
}

pub fn capture() -> Result<Option<Shot>, String> {
    if unsafe { lw_flash_screen_access() } == 0 {
        return Err("flashPermission".into());
    }
    // Holding Control while invoking screencapture redirects the result to the clipboard.
    let deadline = Instant::now() + Duration::from_secs(3);
    while unsafe { lw_flash_control_down() } != 0 {
        if Instant::now() >= deadline {
            return Ok(None);
        }
        std::thread::sleep(Duration::from_millis(15));
    }
    let file = Screenshot::new()?;
    let before = Target::read(false);
    let result = Command::new("/usr/sbin/screencapture")
        .args(["-i", "-s", "-x", "-t", "png"])
        .arg(&file.0)
        .output()
        .map_err(|_| "flashUnavailable")?;
    if !file.0.exists() && result.stderr.is_empty() {
        return Ok(None);
    }
    if !result.status.success() {
        return Err("flashUnavailable".into());
    }
    let mut bytes = Vec::new();
    fs::File::open(&file.0)
        .map_err(|_| "flashUnavailable")?
        .take(8 * 1024 * 1024 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "flashUnavailable")?;
    drop(file);
    if bytes.len() > 8 * 1024 * 1024 {
        return Err("flashTooLarge".into());
    }
    let (title, reference) = source(before).unwrap_or_default();
    Ok(Some(Shot {
        bytes,
        title,
        reference,
    }))
}

pub fn recognize(bytes: &[u8]) -> Result<String, String> {
    unsafe { take_text(lw_flash_recognize(bytes.as_ptr(), bytes.len())) }
        .ok_or_else(|| "flashRecognition".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    #[test]
    fn binds_only_to_the_selected_foreground_window_and_tab() {
        let new = || Target {
            pid: 12,
            window: 32,
            bundle: "com.apple.Safari".into(),
            title: "B 站视频".into(),
            reference: String::new(),
        };
        assert!(new().matches(&new()));
        assert!(!new().matches(&Target {
            window: 33,
            ..new()
        }));
        assert!(!new().matches(&Target {
            title: "另一页".into(),
            ..new()
        }));
        assert!(query("com.apple.Safari").unwrap().contains("current tab"));
        assert!(query("com.microsoft.edgemac")
            .unwrap()
            .contains("active tab"));
        assert!(query("org.example.Browser").is_none());
        assert!(query("com.apple.Safari\" & \"abc").is_none());
    }

    #[test]
    fn preview_preserves_real_pdf_path_and_only_unambiguous_pages() {
        let file = "/Users/test/a #b.pdf";
        let url = "file:///Users/test/a%20%23b.pdf";
        assert_eq!(
            preview_reference(file, "a #b.pdf — Page 7 of 9"),
            Some(format!("{url}#page=7"))
        );
        assert_eq!(
            preview_reference(url, "a #b.pdf（第 3 页，共 9 页）"),
            Some(format!("{url}#page=3"))
        );
        assert_eq!(preview_reference(file, "Page 99 of 9"), Some(url.into()));
        assert_eq!(preview_reference(file, "Page 2 of 3.pdf"), Some(url.into()));
        assert!(preview_reference("https://example.com/file.pdf", "").is_none());
        assert!(preview_reference("/Users/test/notes.txt", "").is_none());
    }

    #[test]
    fn temporary_capture_is_private_and_removed_on_cancel_or_error() {
        let file = Screenshot::new().unwrap();
        let path = file.0.clone();
        let directory = path.parent().unwrap();
        assert_eq!(
            fs::metadata(directory).unwrap().permissions().mode() & 0o077,
            0
        );
        fs::write(&path, b"temporary").unwrap();
        drop(file);
        assert!(!directory.exists());
    }

    #[test]
    fn vision_reads_the_bilingual_installer_image_without_screen_permission() {
        let text = recognize(include_bytes!("../dmg/background.png")).unwrap();
        assert!(!text.trim().is_empty());
    }

    #[test]
    fn vision_rejects_corrupt_input_without_requiring_screen_permission() {
        assert_eq!(
            recognize(b"not an image"),
            Err("flashRecognition".to_string())
        );
    }
}
