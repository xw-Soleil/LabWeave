use crate::flash_desktop::{self, Shot};
use std::ffi::{c_char, c_int, CStr};
use std::fs::OpenOptions;
use std::io::{Read, Write};
use std::os::unix::fs::OpenOptionsExt;
use std::process::{Command, Stdio};

const LIMIT: usize = 8 * 1024 * 1024;

#[repr(C)]
#[derive(Default)]
struct Capture {
    png: *mut u8,
    length: usize,
    portal_uri: *mut c_char,
    title: *mut c_char,
    reference: *mut c_char,
    page: c_int,
}

extern "C" {
    fn lw_linux_install(notify: extern "C" fn(c_int)) -> c_int;
    fn lw_linux_capture(out: *mut Capture) -> c_int;
    fn lw_linux_clear(out: *mut Capture);
}

impl Drop for Capture {
    fn drop(&mut self) {
        // All owned pointers are g_malloc allocations from native.c.
        unsafe { lw_linux_clear(self) }
    }
}

extern "C" fn notify(event: c_int) {
    if let Some(app) = crate::APP_HANDLE.get() {
        match event {
            1 => flash_desktop::set_registered(app, true),
            2 => flash_desktop::shortcut(app),
            _ => flash_desktop::set_registered(app, false),
        }
    }
}

pub fn install(app: &tauri::AppHandle) -> Result<(), String> {
    crate::APP_HANDLE.get_or_init(|| app.clone());
    // GTK is main-thread only. The asynchronous portal reports the final state via notify.
    match unsafe { lw_linux_install(notify) } {
        1 => Ok(()),
        _ => Err("flashShortcut".into()),
    }
}

fn portal_image(uri: &str) -> Result<Vec<u8>, String> {
    let path = tauri::Url::parse(uri)
        .ok()
        .filter(|url| url.scheme() == "file" && url.host().is_none())
        .and_then(|url| url.to_file_path().ok())
        .ok_or("flashUnavailable")?;
    // Never delete the portal's file. Some backends return a user's Pictures library path.
    let file = OpenOptions::new()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(path)
        .map_err(|_| "flashPermission")?;
    let meta = file.metadata().map_err(|_| "flashUnavailable")?;
    if !meta.is_file() {
        return Err("flashUnavailable".into());
    }
    if meta.len() > LIMIT as u64 {
        return Err("flashTooLarge".into());
    }
    let mut bytes = Vec::new();
    file.take(LIMIT as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(|_| "flashUnavailable")?;
    if bytes.len() > LIMIT {
        return Err("flashTooLarge".into());
    }
    Ok(bytes)
}

fn document_reference(reference: &str, page: i32) -> String {
    let parsed = tauri::Url::parse(reference).or_else(|_| tauri::Url::from_file_path(reference));
    let Ok(mut url) = parsed else {
        return String::new();
    };
    if url.scheme() == "file" && url.path().to_ascii_lowercase().ends_with(".pdf") && page > 0 {
        url.set_fragment(Some(&format!("page={page}")));
    }
    url.into()
}

pub fn capture() -> Result<Option<Shot>, String> {
    let mut output = Capture::default();
    // The worker waits until all access by GTK / portal callbacks is finished.
    match unsafe { lw_linux_capture(&mut output) } {
        0 => return Ok(None),
        1 => (),
        -2 => return Err("flashPermission".into()),
        -3 => return Err("flashTooLarge".into()),
        _ => return Err("flashUnavailable".into()),
    }
    let string = |p: *const c_char| {
        if p.is_null() {
            String::new()
        } else {
            unsafe { CStr::from_ptr(p) }.to_string_lossy().into_owned()
        }
    };
    let bytes = if !output.portal_uri.is_null() {
        portal_image(&string(output.portal_uri))?
    } else if output.length > LIMIT {
        return Err("flashTooLarge".into());
    } else if !output.png.is_null() && output.length > 0 {
        unsafe { std::slice::from_raw_parts(output.png, output.length) }.to_vec()
    } else {
        return Err("flashUnavailable".into());
    };
    Ok(Some(Shot {
        bytes,
        title: string(output.title),
        reference: document_reference(&string(output.reference), output.page),
    }))
}

fn tesseract() -> Command {
    if std::env::var_os("APPIMAGE").is_some() {
        // Resolve only relative to the running binary, never a project directory or a PATH entry.
        if let Ok(exe) = std::env::current_exe() {
            let ocr = exe.with_file_name("tesseract");
            if let Some(prefix) = exe.parent().and_then(|dir| dir.parent()) {
                let data = prefix.join("share/tessdata");
                if ocr.is_file() && data.is_dir() {
                    let mut command = Command::new(ocr);
                    command.env("TESSDATA_PREFIX", data).stderr(Stdio::null());
                    return command;
                }
            }
        }
    }
    let mut process = Command::new("/usr/bin/tesseract");
    process.env_remove("LD_LIBRARY_PATH").stderr(Stdio::null());
    process
}

fn languages(installed: &str) -> Option<String> {
    let languages: Vec<_> = ["chi_sim", "chi_tra", "eng"]
        .into_iter()
        .filter(|code| installed.lines().any(|lang| lang == *code))
        .collect();
    (!languages.is_empty()).then(|| languages.join("+"))
}

pub fn recognize(bytes: &[u8]) -> Result<String, String> {
    let list = tesseract()
        .arg("--list-langs")
        .output()
        .map_err(|_| "flashRecognition")?;
    let language = languages(&String::from_utf8_lossy(&list.stdout)).ok_or("flashRecognition")?;
    let mut child = tesseract()
        .args(["stdin", "stdout", "-l", &language])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .map_err(|_| "flashRecognition")?;
    let write = child
        .stdin
        .take()
        .ok_or("flashRecognition")?
        .write_all(bytes);
    let output = child.wait_with_output().map_err(|_| "flashRecognition")?;
    if write.is_err() || !output.status.success() || output.stdout.len() > 64_000 {
        return Err("flashRecognition".into());
    }
    String::from_utf8(output.stdout).map_err(|_| "flashRecognition".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_real_browser_links_and_pdf_positions() {
        let url = "https://www.bilibili.com/video/BV1DJd7YEEdj/?p=2&t=78";
        assert_eq!(document_reference(url, 4), url);
        assert_eq!(
            document_reference("/home/u/paper draft.pdf", 7),
            "file:///home/u/paper%20draft.pdf#page=7"
        );
        assert_eq!(
            document_reference("file:///home/u/paper.pdf#page=4", 0),
            "file:///home/u/paper.pdf#page=4"
        );
        assert!(document_reference("unknown title", 2).is_empty());
    }

    #[test]
    fn portal_only_reads_local_files() {
        assert!(portal_image("https://example.com/test.png").is_err());
        assert!(portal_image("file://remote/share/screenshot.png").is_err());
        assert!(portal_image("file:///dev/zero").is_err());
        assert!(portal_image("file:///").is_err());
    }

    #[test]
    fn chooses_only_available_ocr_languages() {
        assert_eq!(languages("eng\nchi_sim\nosd").unwrap(), "chi_sim+eng");
        assert_eq!(languages("eng\n").unwrap(), "eng");
        assert!(languages("osd\n").is_none());
    }
}
