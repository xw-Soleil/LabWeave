use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use std::time::Duration;
#[cfg(target_os = "windows")]
use tauri::Manager;
use tauri::{ipc::Channel, AppHandle, State, Url};
use tauri_plugin_http::reqwest;
use tauri_plugin_updater::{Update, UpdaterExt};

const RELEASES_API: &str = "https://api.github.com/repos/xw-Soleil/LabWeave/releases?per_page=20";
const MANIFEST_ASSET: &str = "latest.json";
const CHECK_TIMEOUT: Duration = Duration::from_secs(20);

const CHECK_FAILED: &str = "APP_UPDATE_CHECK_FAILED";
const DOWNLOAD_FAILED: &str = "APP_UPDATE_DOWNLOAD_FAILED";
const SIGNATURE_INVALID: &str = "APP_UPDATE_SIGNATURE_INVALID";
const INSTALL_FAILED: &str = "APP_UPDATE_INSTALL_FAILED";
const NOT_READY: &str = "APP_UPDATE_NOT_READY";

#[derive(Default)]
pub struct AppUpdateState(Mutex<Option<PendingUpdate>>);

struct PendingUpdate {
    update: Update,
    /// Windows 上要等窗口关掉、白板都存好以后才能启动安装程序，下载好的安装包先放在这里
    #[cfg_attr(not(target_os = "windows"), allow(dead_code))]
    package: Option<Vec<u8>>,
    installed: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AvailableUpdate {
    version: String,
    current_version: String,
    notes: Option<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadProgress {
    downloaded: u64,
    total: Option<u64>,
}

#[derive(Deserialize)]
struct GithubRelease {
    draft: bool,
    assets: Vec<GithubAsset>,
}

#[derive(Deserialize)]
struct GithubAsset {
    name: String,
    browser_download_url: String,
}

fn failure(code: &'static str, error: impl std::fmt::Display) -> String {
    eprintln!("[app-update] {code}: {error}");
    code.to_owned()
}

/// 签名对不上、签名里的版本和发布页说的不一样，都按「签名校验未通过」报，不当成网络问题
fn updater_failure(code: &'static str, error: tauri_plugin_updater::Error) -> String {
    use tauri_plugin_updater::Error;
    match error {
        Error::Minisign(_)
        | Error::Base64(_)
        | Error::SignatureUtf8(_)
        | Error::SignedVersionMismatch { .. }
        | Error::MissingSignedVersion => failure(SIGNATURE_INVALID, error),
        error => failure(code, error),
    }
}

fn lock_state(
    state: &AppUpdateState,
) -> Result<std::sync::MutexGuard<'_, Option<PendingUpdate>>, String> {
    state.0.lock().map_err(|_| NOT_READY.to_owned())
}

/// 发布页按时间从新到旧排。挂了 `latest.json` 的才带应用内更新，0.3.1 及以前的跳过；预发布版也算。
fn manifest_url_from_releases(body: &[u8]) -> Result<Option<Url>, serde_json::Error> {
    let releases: Vec<GithubRelease> = serde_json::from_slice(body)?;
    Ok(releases
        .into_iter()
        .filter(|release| !release.draft)
        .find_map(|release| {
            release
                .assets
                .into_iter()
                .find(|asset| asset.name == MANIFEST_ASSET)
        })
        .and_then(|asset| Url::parse(&asset.browser_download_url).ok()))
}

async fn latest_manifest_url() -> Result<Option<Url>, String> {
    let client = reqwest::Client::builder()
        .user_agent("LabWeave")
        .timeout(CHECK_TIMEOUT)
        .build()
        .map_err(|error| failure(CHECK_FAILED, error))?;
    let body = client
        .get(RELEASES_API)
        .header("Accept", "application/vnd.github+json")
        .send()
        .await
        .and_then(|response| response.error_for_status())
        .map_err(|error| failure(CHECK_FAILED, error))?
        .bytes()
        .await
        .map_err(|error| failure(CHECK_FAILED, error))?;
    manifest_url_from_releases(&body).map_err(|error| failure(CHECK_FAILED, error))
}

#[tauri::command]
pub async fn app_update_check(
    app: AppHandle,
    state: State<'_, AppUpdateState>,
) -> Result<Option<AvailableUpdate>, String> {
    // tauri.conf.json 里不写更新地址，平时去 GitHub 找；只有本机测更新时打包时临时填一个地址
    let updater = match app.updater_builder().timeout(CHECK_TIMEOUT).build() {
        Ok(updater) => updater,
        Err(tauri_plugin_updater::Error::EmptyEndpoints) => {
            let Some(url) = latest_manifest_url().await? else {
                *lock_state(&state)? = None;
                return Ok(None);
            };
            app.updater_builder()
                .timeout(CHECK_TIMEOUT)
                .endpoints(vec![url])
                .and_then(|builder| builder.build())
                .map_err(|error| failure(CHECK_FAILED, error))?
        }
        Err(error) => return Err(failure(CHECK_FAILED, error)),
    };
    let update = updater
        .check()
        .await
        .map_err(|error| updater_failure(CHECK_FAILED, error))?;
    let mut pending = lock_state(&state)?;
    let Some(mut update) = update else {
        *pending = None;
        return Ok(None);
    };
    // 查询限 20 秒；下载安装包可能慢得多，不能沿用
    update.timeout = None;
    let available = AvailableUpdate {
        version: update.version.clone(),
        current_version: update.current_version.clone(),
        notes: update.body.clone(),
    };
    *pending = Some(PendingUpdate {
        update,
        package: None,
        installed: false,
    });
    Ok(Some(available))
}

/// 下载安装包并核对签名。Mac 上接着就装（替换程序包，重启后生效），返回 true；
/// Windows 上装的时候会退出程序，留到 `app_update_finish` 再装，返回 false。
#[tauri::command]
pub async fn app_update_download(
    state: State<'_, AppUpdateState>,
    on_progress: Channel<DownloadProgress>,
) -> Result<bool, String> {
    let update = lock_state(&state)?
        .as_ref()
        .map(|pending| pending.update.clone())
        .ok_or_else(|| NOT_READY.to_owned())?;
    let mut downloaded = 0u64;
    let package = update
        .download(
            |chunk, total| {
                downloaded += chunk as u64;
                // 进度只用来显示，界面那头没在听时丢掉就行
                let _ = on_progress.send(DownloadProgress { downloaded, total });
            },
            || {},
        )
        .await
        .map_err(|error| updater_failure(DOWNLOAD_FAILED, error))?;

    #[cfg(not(target_os = "windows"))]
    {
        update
            .install(&package)
            .map_err(|error| updater_failure(INSTALL_FAILED, error))?;
        *lock_state(&state)? = Some(PendingUpdate {
            update,
            package: None,
            installed: true,
        });
        Ok(true)
    }
    #[cfg(target_os = "windows")]
    {
        *lock_state(&state)? = Some(PendingUpdate {
            update,
            package: Some(package),
            installed: false,
        });
        Ok(false)
    }
}

/// 白板都存好、标签都关掉以后调用：Mac 上重启进新版；Windows 上启动安装程序并退出，装完由安装程序重新打开。
#[tauri::command]
pub fn app_update_finish(app: AppHandle, state: State<'_, AppUpdateState>) -> Result<(), String> {
    let pending = lock_state(&state)?
        .take()
        .ok_or_else(|| NOT_READY.to_owned())?;
    #[cfg(not(target_os = "windows"))]
    {
        if !pending.installed {
            return Err(NOT_READY.to_owned());
        }
        app.request_restart();
        Ok(())
    }
    #[cfg(target_os = "windows")]
    {
        let package = pending.package.ok_or_else(|| NOT_READY.to_owned())?;
        // 安装程序启动后本程序直接退出，不经过正常退出时的清理
        if let Err(error) = app
            .state::<crate::local_agent::LocalAgentManager>()
            .stop_all()
        {
            eprintln!("[app-update] 退出前停本机 AI 程序失败: {error}");
        }
        pending
            .update
            .install(package)
            .map_err(|error| updater_failure(INSTALL_FAILED, error))
    }
}

/// 用户在保存提示里点了取消：Windows 上丢掉下载好的安装包；Mac 上新版已经装好，留着标记，下次打开就是新版。
#[tauri::command]
pub fn app_update_discard(state: State<'_, AppUpdateState>) -> Result<(), String> {
    let mut pending = lock_state(&state)?;
    if !pending.as_ref().is_some_and(|pending| pending.installed) {
        *pending = None;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numeric_build_is_newer_than_base_and_older_than_next_patch() {
        // 直接解析更新插件接受的清单，使用与默认更新检查相同的 Version 比较。
        let version = |value: &str| {
            serde_json::from_value::<tauri_plugin_updater::RemoteRelease>(serde_json::json!({
                "version": value,
                "platforms": {}
            }))
            .unwrap()
            .version
        };
        let build = version("0.3.5+1");
        assert!(build > version("0.3.5"));
        assert!(build < version("0.3.6"));
    }

    #[test]
    fn picks_the_newest_release_that_has_a_manifest() {
        let body = br#"[
            {"draft": true, "assets": [{"name": "latest.json", "browser_download_url": "https://example.com/draft/latest.json"}]},
            {"draft": false, "assets": [{"name": "LabWeave_0.3.3_aarch64.dmg", "browser_download_url": "https://example.com/v0.3.3/LabWeave_0.3.3_aarch64.dmg"}]},
            {"draft": false, "assets": [{"name": "latest.json", "browser_download_url": "https://example.com/v0.3.2/latest.json"}]},
            {"draft": false, "assets": [{"name": "latest.json", "browser_download_url": "https://example.com/v0.3.1/latest.json"}]}
        ]"#;
        assert_eq!(
            manifest_url_from_releases(body).unwrap().unwrap().as_str(),
            "https://example.com/v0.3.2/latest.json"
        );
    }

    #[test]
    fn no_manifest_means_no_update() {
        let body = br#"[{"draft": false, "assets": [{"name": "LabWeave_0.3.1_aarch64.dmg", "browser_download_url": "https://example.com/x.dmg"}]}]"#;
        assert!(manifest_url_from_releases(body).unwrap().is_none());
        assert!(manifest_url_from_releases(b"[]").unwrap().is_none());
    }
}
