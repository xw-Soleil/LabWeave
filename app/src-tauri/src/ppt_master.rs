use crate::local_agent::{account_home_dir, hide_console, LocalAgentManager};
use serde::Serialize;
use sha2::{Digest, Sha256};
use std::fs::{self, File, OpenOptions};
use std::io::{Read, Write};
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
const MAX_ARCHIVE: usize = 32 * 1024 * 1024;
const REQUIRED: &[&str] = &[
    "SKILL.md",
    "scripts/attribution_guard.py",
    "scripts/project_manager.py",
    "scripts/total_md_split.py",
    "scripts/finalize_svg.py",
    "scripts/pptx_to_svg.py",
    "scripts/svg_authoring_view.py",
    "scripts/svg_quality_checker.py",
    "scripts/svg_to_pptx.py",
    "scripts/pptx_delivery_check.py",
    "scripts/source_to_md/ppt_to_md.py",
    "workflows/routing.md",
    "workflows/edit-native-pptx.md",
    "workflows/generate-pptx.md",
    "workflows/stages/apply-template-workspace.md",
    "templates/layouts/layouts_index.json",
    "templates/layouts/presentation_core/templates/design_spec.md",
    "templates/layouts/editorial_bleed/templates/design_spec.md",
];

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

fn verified_cache(base: &Path) -> bool {
    base.symlink_metadata().is_ok_and(|m| m.is_dir())
        && fs::read_to_string(base.join("verified.sha256")).is_ok_and(|s| s == SHA256)
}

fn ready(base: &Path) -> bool {
    let skill = base.join(SKILL);
    verified_cache(base) && REQUIRED.iter().all(|file| skill.join(file).is_file())
}

// Serialise discovery, download, publication and venv preparation across app windows/processes.
fn cache_lock(parent: &Path) -> Result<File, String> {
    let file = OpenOptions::new()
        .create(true)
        .truncate(false)
        .write(true)
        .open(parent.join(format!("ppt-master-{VERSION}.lock")))
        .map_err(|_| INSTALL)?;
    file.lock().map_err(|_| INSTALL)?;
    Ok(file)
}

// Never rename, clean or overwrite a pre-existing incomplete directory. Reuse a
// completed repair even if the damaged original has since been moved away.
fn cache_slot(primary: &Path) -> Result<PathBuf, String> {
    if ready(primary) {
        return Ok(primary.to_owned());
    }
    let parent = primary.parent().ok_or(INSTALL)?;
    let prefix = format!("ppt-master-{VERSION}-repair-");
    for entry in fs::read_dir(parent).map_err(|_| INSTALL)? {
        let entry = entry.map_err(|_| INSTALL)?;
        if entry
            .file_name()
            .to_string_lossy()
            .strip_prefix(&prefix)
            .is_some_and(|s| s.len() == 16 && s.bytes().all(|b| b.is_ascii_hexdigit()))
            && ready(&entry.path())
        {
            return Ok(entry.path());
        }
    }
    match primary.symlink_metadata() {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(primary.to_owned()),
        Err(_) => Err(INSTALL.into()),
        Ok(_) => Ok(parent.join(format!(
            "{prefix}{:016x}",
            getrandom::u64().map_err(|_| INSTALL)?
        ))),
    }
}

fn cached_archive(base: &Path) -> Option<Vec<u8>> {
    let path = base.join("skill.zip");
    let meta = path.symlink_metadata().ok()?;
    if !meta.is_file() || meta.len() > MAX_ARCHIVE as u64 {
        return None;
    }
    let mut bytes = Vec::new();
    File::open(path)
        .ok()?
        .take(MAX_ARCHIVE as u64 + 1)
        .read_to_end(&mut bytes)
        .ok()?;
    (format!("{:x}", Sha256::digest(&bytes)) == SHA256).then_some(bytes)
}

// The drop guard is armed only after this invocation exclusively created its own tree.
struct Staging {
    path: PathBuf,
    published: bool,
}

impl Staging {
    fn new(parent: &Path) -> Result<Self, String> {
        let path = parent.join(format!(
            "ppt-master-{VERSION}.part-{:016x}",
            getrandom::u64().map_err(|_| INSTALL)?
        ));
        fs::create_dir(&path).map_err(|_| INSTALL)?;
        Ok(Self {
            path,
            published: false,
        })
    }

    fn publish(mut self, base: &Path) -> Result<(), String> {
        if !ready(&self.path) {
            return Err(INSTALL.into());
        }
        if ready(base) {
            return Ok(());
        }
        if !matches!(base.symlink_metadata(), Err(e) if e.kind() == std::io::ErrorKind::NotFound) {
            return Err(INSTALL.into());
        }
        if fs::rename(&self.path, base).is_err() {
            // A version of the app predating the lock may have published first.
            return if ready(base) {
                Ok(())
            } else {
                Err(INSTALL.into())
            };
        }
        self.published = true;
        Ok(())
    }
}

impl Drop for Staging {
    fn drop(&mut self) {
        if !self.published {
            let _ = fs::remove_dir_all(&self.path);
        }
    }
}

fn install(bytes: &[u8], base: &Path, python: &Path, keep_archive: bool) -> Result<(), String> {
    // Only extract a pinned upstream release. Never import Python modules from the project's cwd.
    if format!("{:x}", Sha256::digest(bytes)) != SHA256 {
        return Err("researchReport.masterIntegrity".into());
    }
    let staging = Staging::new(base.parent().ok_or(INSTALL)?)?;
    let temp = &staging.path;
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
        .current_dir(temp)
        .args(["-I", "-m", "zipfile", "-e", "skill.zip", "."])
        .output()
        .map_err(|_| INSTALL)?;
    if !output.status.success() {
        return Err(INSTALL.into());
    }
    if !keep_archive {
        fs::remove_file(archive).map_err(|_| INSTALL)?;
    }
    fs::write(temp.join("verified.sha256"), SHA256).map_err(|_| INSTALL)?;
    staging.publish(base)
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

fn env_executable(env: &Path) -> PathBuf {
    env.join(if cfg!(windows) {
        "Scripts/python.exe"
    } else {
        "bin/python"
    })
}

// Install the export and scientific plotting dependencies in a dedicated environment. Never
// run pip against a user's interpreter, or run a package build from source.
fn interpreter(base: &Path, python: &Path) -> Result<PathBuf, String> {
    let env = base.join("export-env");
    let exe = env_executable(&env);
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
        if data.len() + chunk.len() > MAX_ARCHIVE {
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
    let primary = parent.join(format!("ppt-master-{VERSION}"));
    let lock = tauri::async_runtime::spawn_blocking(move || cache_lock(&parent))
        .await
        .map_err(|_| INSTALL)??;
    let base = cache_slot(&primary)?;
    let package = if ready(&base) {
        None
    } else {
        let old = primary.clone();
        let cached = tauri::async_runtime::spawn_blocking(move || {
            if verified_cache(&old) {
                cached_archive(&old)
            } else {
                None
            }
        })
        .await
        .map_err(|_| INSTALL)?;
        Some(match cached {
            Some(bytes) => (bytes, false),
            None => (download().await?, true),
        })
    };
    let skill = base.join(SKILL);
    let python = tauri::async_runtime::spawn_blocking(move || {
        let _lock = lock;
        if let Some((bytes, keep_archive)) = package {
            install(&bytes, &base, &python, keep_archive)?;
        }
        // Repairing a missing workflow should not duplicate a healthy 150+ MiB venv.
        if primary != base && verified_cache(&primary) {
            let old_env = primary.join("export-env");
            let old_exe = env_executable(&old_env);
            if environment_ready(&old_env, &old_exe) {
                return Ok(old_exe);
            }
        }
        interpreter(&base, &python)
    })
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

    fn synthetic_cache(path: &Path) {
        for relative in REQUIRED {
            let file = path.join(SKILL).join(relative);
            fs::create_dir_all(file.parent().unwrap()).unwrap();
            fs::write(file, b"fixture").unwrap();
        }
        fs::write(path.join("verified.sha256"), SHA256).unwrap();
    }

    #[test]
    fn repairs_once_without_replacing_an_incomplete_cache_or_unknown_entries() {
        let fixture = Staging::new(&std::env::temp_dir()).unwrap();
        let primary = fixture.path.join(format!("ppt-master-{VERSION}"));
        assert_eq!(cache_slot(&primary).unwrap(), primary);
        synthetic_cache(&primary);
        fs::remove_file(primary.join(SKILL).join("scripts/pptx_to_svg.py")).unwrap();
        fs::write(primary.join("skill.zip"), b"broken archive").unwrap();
        assert!(cached_archive(&primary).is_none());
        let user_file = primary.join("keep.txt");
        fs::write(&user_file, b"untouched").unwrap();
        let unrelated = fixture
            .path
            .join(format!("ppt-master-{VERSION}.part-preexisting"));
        fs::create_dir(&unrelated).unwrap();
        let next = cache_slot(&primary).unwrap();
        assert_ne!(next, primary);
        let staging = Staging::new(&fixture.path).unwrap();
        synthetic_cache(&staging.path);
        staging.publish(&next).unwrap();
        assert_eq!(cache_slot(&primary).unwrap(), next);
        assert_eq!(fs::read(user_file).unwrap(), b"untouched");
        assert!(unrelated.is_dir());
        assert_eq!(fs::read_dir(&fixture.path).unwrap().count(), 3);
    }

    #[test]
    fn discards_only_our_staging_tree_on_failure_and_lost_races() {
        let fixture = Staging::new(&std::env::temp_dir()).unwrap();
        let primary = fixture.path.join(format!("ppt-master-{VERSION}"));
        let failed = Staging::new(&fixture.path).unwrap();
        fs::write(failed.path.join("skill.zip"), b"partial").unwrap();
        assert!(failed.publish(&primary).is_err());
        assert_eq!(fs::read_dir(&fixture.path).unwrap().count(), 0);
        let pending = Staging::new(&fixture.path).unwrap();
        synthetic_cache(&pending.path);
        fs::create_dir(&primary).unwrap();
        assert!(pending.publish(&primary).is_err());
        assert_eq!(fs::read_dir(&primary).unwrap().count(), 0);
        synthetic_cache(&primary);
        fs::write(primary.join("winner"), b"keep").unwrap();
        let later = Staging::new(&fixture.path).unwrap();
        synthetic_cache(&later.path);
        later.publish(&primary).unwrap();
        assert!(primary.join("winner").exists());
        assert_eq!(fs::read_dir(&fixture.path).unwrap().count(), 1);
    }

    #[test]
    fn a_second_preparer_waits_for_the_cache_lock() {
        let fixture = Staging::new(&std::env::temp_dir()).unwrap();
        let owner = cache_lock(&fixture.path).unwrap();
        let other = OpenOptions::new()
            .write(true)
            .open(fixture.path.join(format!("ppt-master-{VERSION}.lock")))
            .unwrap();
        assert!(matches!(
            other.try_lock(),
            Err(std::fs::TryLockError::WouldBlock)
        ));
        drop(owner);
        other.try_lock().unwrap();
    }

    #[test]
    fn refuses_unverified_archives_before_touching_disk() {
        let reason = install(
            b"not the official release",
            Path::new("missing"),
            Path::new("missing"),
            true,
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
        let fixture = Staging::new(&std::env::temp_dir()).unwrap();
        let base = fixture.path.join("installed");
        let python = python(LocalAgentManager::default()).unwrap();
        install(&bytes, &base, &python, true).unwrap();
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
