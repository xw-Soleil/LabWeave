use crate::local_agent::{account_home_dir, hide_console, LocalAgentManager};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_http::reqwest;

// The UI cannot supply a URL, script, interpreter or extraction directory.
const VERSION: &str = "7.3.0";
// The same upstream archive can gain new LabWeave features and dependencies.
const ENV_VERSION: &str = "7.3.0-plot1";
const ARCHIVE: &str =
    "https://github.com/hugohe3/ppt-master/releases/download/v7.3.0/ppt-master-skill-v7.3.0.zip";
const SHA256: &str = "772807d6cc1b5c3ec5c95736d3e545007a7175f5e282663201cdc4dab7d3606a";
const SKILL: &str = "ppt-master/skills/ppt-master";
const DOWNLOAD: &str = "researchReport.masterDownload";
const INSTALL: &str = "researchReport.masterInstall";
const DEPS: &str = "researchReport.masterDeps";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MasterRuntime {
    python: PathBuf,
    skill: PathBuf,
    version: &'static str,
}

fn python(manager: LocalAgentManager) -> Result<PathBuf, String> {
    let path = manager
        .search_path(&account_home_dir().map_err(|_| INSTALL)?)
        .map_err(|_| INSTALL)?;
    for directory in std::env::split_paths(&path).filter(|p| p.is_absolute()) {
        #[cfg(windows)]
        let names = ["python.exe", "python3.exe"];
        #[cfg(not(windows))]
        let names = ["python3", "python"];
        for name in names {
            let executable = directory.join(name);
            if !executable.is_file() || directory.ends_with("WindowsApps") {
                continue;
            }
            let mut check = Command::new(&executable);
            hide_console(&mut check);
            if let Ok(out) = check.args(["-I", "--version"]).output() {
                let version = String::from_utf8_lossy(&out.stdout);
                if out.status.success()
                    && version.starts_with("Python 3.")
                    && version
                        .split('.')
                        .nth(1)
                        .and_then(|v| v.parse::<u32>().ok())
                        .is_some_and(|n| n >= 10)
                {
                    return Ok(executable);
                }
            }
        }
    }
    Err("researchReport.masterPython".to_owned())
}

fn ready(base: &Path) -> bool {
    let skill = base.join(SKILL);
    fs::read_to_string(base.join("verified.sha256")).is_ok_and(|s| s == SHA256)
        && [
            "SKILL.md",
            "scripts/attribution_guard.py",
            "scripts/project_manager.py",
            "scripts/pptx_to_svg.py",
            "scripts/svg_authoring_view.py",
            "scripts/svg_quality_checker.py",
            "scripts/svg_to_pptx.py",
            "scripts/pptx_delivery_check.py",
            "scripts/source_to_md/ppt_to_md.py",
            "workflows/routing.md",
            "workflows/edit-native-pptx.md",
            "workflows/generate-pptx.md",
            "templates/layouts/layouts_index.json",
        ]
        .iter()
        .all(|file| skill.join(file).is_file())
}

fn install(bytes: &[u8], base: &Path, python: &Path) -> Result<(), String> {
    // Only extract a pinned upstream release. Never import Python modules from the project's cwd.
    if format!("{:x}", Sha256::digest(bytes)) != SHA256 {
        return Err("researchReport.masterIntegrity".into());
    }
    let mut salt = [0; 8];
    getrandom::fill(&mut salt).map_err(|_| INSTALL)?;
    let temp = base.with_extension(format!("part-{:x}", u64::from_le_bytes(salt)));
    fs::create_dir(&temp).map_err(|_| INSTALL)?;
    let archive = temp.join("skill.zip");
    let mut file = OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(&archive)
        .map_err(|_| INSTALL)?;
    file.write_all(bytes).map_err(|_| INSTALL)?;
    drop(file);
    let mut extract = Command::new(python);
    hide_console(&mut extract);
    let output = extract
        .current_dir(&temp)
        .args(["-I", "-m", "zipfile", "-e", "skill.zip", "."])
        .output()
        .map_err(|_| INSTALL)?;
    if !output.status.success() {
        return Err(INSTALL.into());
    }
    fs::write(temp.join("verified.sha256"), SHA256).map_err(|_| INSTALL)?;
    if !ready(&temp) {
        return Err(INSTALL.into());
    }
    // Publish the complete tree atomically. Never overwrite an existing installation.
    if fs::rename(&temp, base).is_err() && !ready(base) {
        return Err(INSTALL.into());
    }
    Ok(())
}

fn environment_ready(env: &Path, exe: &Path) -> bool {
    if !env.join("pyvenv.cfg").is_file()
        || !fs::read_to_string(env.join("ready")).is_ok_and(|s| s == ENV_VERSION)
    {
        return false;
    }
    // A copied environment may point at a missing interpreter or have missing wheels.
    let mut probe = Command::new(exe);
    hide_console(&mut probe);
    probe
        .current_dir(env)
        .args([
            "-I", "-B", "-c",
            "import sys, importlib.util as u; sys.exit(not (sys.prefix != sys.base_prefix and all(u.find_spec(m) for m in ('pptx', 'yaml', 'PIL', 'xlsxwriter', 'matplotlib'))))",
        ])
        .output()
        .is_ok_and(|o| o.status.success())
}

// Install the export and scientific plotting dependencies in a dedicated environment. Never
// run pip against a user's interpreter, or run a package build from source.
fn interpreter(base: &Path, python: &Path) -> Result<PathBuf, String> {
    let env = base.join("export-env");
    let exe = env.join(if cfg!(windows) {
        "Scripts/python.exe"
    } else {
        "bin/python"
    });
    let marker = env.join("ready");
    if !environment_ready(&env, &exe) {
        let mut setup = Command::new(python);
        hide_console(&mut setup);
        if !setup
            .current_dir(base)
            .args(["-I", "-m", "venv"])
            .arg(&env)
            .output()
            .map_err(|_| DEPS)?
            .status
            .success()
            || !env.join("pyvenv.cfg").is_file()
        {
            return Err(DEPS.into());
        }
        let mut pip = Command::new(&exe);
        hide_console(&mut pip);
        if !pip
            .current_dir(base)
            .args([
                "-I",
                "-m",
                "pip",
                "--isolated",
                "--no-input",
                "--disable-pip-version-check",
                "--require-virtualenv",
                "install",
                "--no-cache-dir",
                "--only-binary=:all:",
                "--index-url",
                "https://pypi.org/simple",
                "python-pptx==1.0.2",
                "PyYAML>=6,<7",
                "Pillow>=9",
                "XlsxWriter>=3,<4",
                "matplotlib>=3.9,<4",
            ])
            .output()
            .map_err(|_| DEPS)?
            .status
            .success()
        {
            return Err(DEPS.into());
        }
        fs::write(marker, ENV_VERSION).map_err(|_| DEPS)?;
        if !environment_ready(&env, &exe) {
            return Err(DEPS.into());
        }
    }
    Ok(exe)
}

async fn download() -> Result<Vec<u8>, String> {
    let mut response = reqwest::Client::builder()
        .timeout(Duration::from_secs(180))
        .user_agent("LabWeave")
        .build()
        .map_err(|_| DOWNLOAD)?
        .get(ARCHIVE)
        .send()
        .await
        .map_err(|_| DOWNLOAD)?
        .error_for_status()
        .map_err(|_| DOWNLOAD)?;
    let mut data = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| DOWNLOAD)? {
        if data.len() + chunk.len() > 32 * 1024 * 1024 {
            return Err(DOWNLOAD.into());
        }
        data.extend_from_slice(&chunk);
    }
    Ok(data)
}

#[tauri::command]
pub async fn prepare_ppt_master(
    app: AppHandle,
    state: State<'_, LocalAgentManager>,
) -> Result<MasterRuntime, String> {
    let manager = state.inner().clone();
    let python = tauri::async_runtime::spawn_blocking(move || python(manager))
        .await
        .map_err(|_| INSTALL)??;
    let parent = app
        .path()
        .app_local_data_dir()
        .map_err(|_| INSTALL)?
        .join("presentation-tools");
    fs::create_dir_all(&parent).map_err(|_| INSTALL)?;
    let base = parent.join(format!("ppt-master-{VERSION}"));
    let skill = base.join(SKILL);
    if !ready(&base) {
        let bytes = download().await?;
        let interpreter = python.clone();
        let location = base.clone();
        tauri::async_runtime::spawn_blocking(move || install(&bytes, &location, &interpreter))
            .await
            .map_err(|_| INSTALL)??;
    }
    let python = tauri::async_runtime::spawn_blocking(move || interpreter(&base, &python))
        .await
        .map_err(|_| DEPS)??;
    Ok(MasterRuntime {
        python,
        skill,
        version: VERSION,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn refuses_unverified_archives_before_touching_disk() {
        let reason = install(
            b"not the official release",
            Path::new("missing"),
            Path::new("missing"),
        )
        .unwrap_err();
        assert_eq!(reason, "researchReport.masterIntegrity");
    }

    #[test]
    #[ignore = "uses GitHub or LABWEAVE_TEST_ARCHIVE, a temporary fixture directory and PyPI wheels"]
    fn official_release_install() {
        let bytes = match std::env::var_os("LABWEAVE_TEST_ARCHIVE") {
            Some(archive) => fs::read(archive).unwrap(),
            None => tauri::async_runtime::block_on(download()).unwrap(),
        };
        let base = std::env::temp_dir().join(format!("lw-skill-{}", std::process::id()));
        let python = python(LocalAgentManager::default()).unwrap();
        install(&bytes, &base, &python).unwrap();
        assert!(ready(&base));
        let executable = interpreter(&base, &python).unwrap();
        let env = base.join("export-env");
        fs::write(env.join("ready"), VERSION).unwrap();
        assert!(!environment_ready(&env, &executable));
        assert_eq!(interpreter(&base, &python).unwrap(), executable);
        assert_eq!(interpreter(&base, Path::new("unused")).unwrap(), executable);
        assert!(Command::new(&executable)
            .env("MPLCONFIGDIR", base.join("plot-cache"))
            .args(["-I", "-B", "-c", "from matplotlib.figure import Figure; f = Figure(); f.subplots().plot([1,2,3]); f.savefig('plot.png')"])
            .current_dir(&base)
            .status()
            .unwrap()
            .success());
        assert!(base.join("plot.png").is_file());
        for script in [
            "attribution_guard.py",
            "project_manager.py",
            "pptx_to_svg.py",
            "svg_authoring_view.py",
            "svg_quality_checker.py",
            "svg_to_pptx.py",
            "pptx_delivery_check.py",
            "source_to_md/ppt_to_md.py",
        ] {
            let mut cmd = Command::new(&executable);
            cmd.arg("-B")
                .arg(base.join(SKILL).join("scripts").join(script));
            if script != "attribution_guard.py" {
                cmd.arg("--help");
            }
            let out = cmd.output().unwrap();
            assert!(
                out.status.success(),
                "{script}: {}",
                String::from_utf8_lossy(&out.stderr)
            );
        }
    }
}
