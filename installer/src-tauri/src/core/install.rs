use futures_util::StreamExt;
use sha2::{Digest, Sha256};
use std::fs;
use std::io::{Cursor, Read};
use std::path::{Component, Path, PathBuf};
use std::process::Command;
use std::time::Duration;

use super::github::Remote;
use super::registry::AppDef;

const CREATE_NO_WINDOW: u32 = 0x08000000;

pub struct InstallOutcome {
    pub was_running: bool,
}

pub fn is_installed(def: &AppDef, dir: &Path) -> bool {
    dir.join(&def.exe).is_file()
}

fn safe_rel(rel: &Path) -> bool {
    rel.components().all(|c| matches!(c, Component::Normal(_)))
}

fn bak_path(dest: &Path) -> PathBuf {
    let mut name = dest.file_name().map(|n| n.to_os_string()).unwrap_or_default();
    name.push(".bak");
    dest.with_file_name(name)
}

fn hex_string(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{:02x}", b)).collect()
}

fn ps_quote(text: &str) -> String {
    text.replace('\'', "''")
}

/// 이름이 같은 다른 폴더의 프로세스는 건드리지 않도록, 실행 파일 전체 경로가 같은 것만 대상으로 한다.
fn run_on_exe_path(exe_path: &Path, action: &str) -> String {
    use std::os::windows::process::CommandExt;
    let name = exe_path.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    let script = format!(
        "Get-CimInstance Win32_Process -Filter \"Name='{}'\" | Where-Object {{ $_.ExecutablePath -ieq '{}' }} | ForEach-Object {{ {} }}",
        ps_quote(&name),
        ps_quote(&exe_path.to_string_lossy()),
        action
    );
    Command::new("powershell.exe")
        .args(["-NoProfile", "-NonInteractive", "-Command", &script])
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map(|o| String::from_utf8_lossy(&o.stdout).to_string())
        .unwrap_or_default()
}

pub fn is_running(exe_path: &Path) -> bool {
    !run_on_exe_path(exe_path, "$_.ProcessId").trim().is_empty()
}

pub fn kill_process(exe_path: &Path) {
    run_on_exe_path(exe_path, "Stop-Process -Id $_.ProcessId -Force");
}

async fn record_app_version(exe: &Path, dir: &Path, tag: &str) -> bool {
    use std::os::windows::process::CommandExt;
    let Ok(mut child) = Command::new(exe)
        .args(["--update_ver", tag])
        .current_dir(dir)
        .creation_flags(CREATE_NO_WINDOW)
        .spawn()
    else { return false };
    for _ in 0..100 {
        match child.try_wait() {
            Ok(Some(status)) => return status.success(),
            Err(_) => return false,
            Ok(None) => tokio::time::sleep(Duration::from_millis(100)).await,
        }
    }
    let _ = child.kill();
    false
}

pub fn launch_exe(exe: &Path, dir: &Path) {
    let _ = Command::new(exe).current_dir(dir).spawn();
}

/// 현재 프로세스가 종료된 뒤 새 exe 를 띄운다 (installer 자기 교체용).
pub fn launch_exe_later(exe: &Path) {
    use std::os::windows::process::CommandExt;
    let _ = Command::new("cmd")
        .raw_arg(format!("/C ping -n 3 127.0.0.1 >nul & start \"\" \"{}\"", exe.display()))
        .creation_flags(CREATE_NO_WINDOW)
        .spawn();
}

fn rollback_files(placed: &[(PathBuf, Option<PathBuf>)]) {
    for (dest, bak) in placed.iter().rev() {
        let _ = fs::remove_file(dest);
        if let Some(b) = bak {
            let _ = fs::rename(b, dest);
        }
    }
}

pub async fn install_app(
    def: &AppDef,
    remote: &Remote,
    dir: &Path,
    report: &(dyn Fn(u8, &str, &str) + Sync),
    cancelled: &(dyn Fn() -> bool + Sync),
) -> Result<InstallOutcome, String> {
    let work = dir.join("Cache").join("tmp").join("installer").join(&def.key);
    let _ = fs::remove_dir_all(&work);
    let extract_dir = work.join("extract");
    fs::create_dir_all(&extract_dir).map_err(|e| format!("Failed to create temp folder: {}", e))?;

    let result = run_install(def, remote, dir, &work, &extract_dir, report, cancelled).await;
    let _ = fs::remove_dir_all(&work);
    result
}

#[allow(clippy::too_many_arguments)]
async fn run_install(
    def: &AppDef,
    remote: &Remote,
    dir: &Path,
    _work: &Path,
    extract_dir: &Path,
    report: &(dyn Fn(u8, &str, &str) + Sync),
    cancelled: &(dyn Fn() -> bool + Sync),
) -> Result<InstallOutcome, String> {
    report(1, "Preparing", "");
    let resp = reqwest::Client::new()
        .get(&remote.url)
        .header("User-Agent", "family-installer")
        .send()
        .await
        .map_err(|e| format!("Download failed: {}", e))?;
    if !resp.status().is_success() {
        return Err(format!("Download failed: HTTP {}", resp.status()));
    }
    let total = resp.content_length().unwrap_or(remote.size);
    let mut bytes: Vec<u8> = Vec::new();
    let mut stream = resp.bytes_stream();
    loop {
        let next = tokio::time::timeout(Duration::from_secs(30), stream.next())
            .await
            .map_err(|_| "Download stalled for 30 seconds and was stopped".to_string())?;
        let Some(chunk) = next else { break };
        if cancelled() { return Err("Cancelled".to_string()); }
        let c = chunk.map_err(|e| format!("Download interrupted: {}", e))?;
        bytes.extend_from_slice(&c);
        if total > 0 {
            let pct = ((bytes.len() as u64 * 100 / total) as u8).min(100);
            report(
                pct.max(1),
                "Downloading",
                &format!("{:.1} / {:.1} MB", bytes.len() as f64 / 1_048_576.0, total as f64 / 1_048_576.0),
            );
        }
    }

    if let Some(expected) = &remote.sha256 {
        report(100, "Verifying", "");
        let actual = hex_string(&Sha256::digest(&bytes));
        if &actual != expected {
            return Err("sha256 mismatch. Install aborted".to_string());
        }
    }
    if cancelled() { return Err("Cancelled".to_string()); }

    report(100, "Extracting", "");
    let mut archive = zip::ZipArchive::new(Cursor::new(bytes)).map_err(|e| format!("Failed to open zip: {}", e))?;
    let mut files: Vec<PathBuf> = Vec::new();
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(|e| format!("Failed to read zip: {}", e))?;
        let Some(rel) = entry.enclosed_name() else { continue };
        if !safe_rel(&rel) { continue; }
        let out = extract_dir.join(&rel);
        if entry.is_dir() {
            fs::create_dir_all(&out).map_err(|e| e.to_string())?;
            continue;
        }
        if let Some(parent) = out.parent() { fs::create_dir_all(parent).map_err(|e| e.to_string())?; }
        let mut buf = Vec::new();
        entry.read_to_end(&mut buf).map_err(|e| format!("Extract failed: {}", e))?;
        fs::write(&out, &buf).map_err(|e| format!("Extract failed: {}", e))?;
        files.push(rel);
    }
    if !files.iter().any(|f| f.as_os_str() == def.exe.as_str()) {
        return Err(format!("{} not found in zip", def.exe));
    }
    if cancelled() { return Err("Cancelled".to_string()); }

    report(100, "Stopping app", "");
    let mut was_running = false;
    if def.key != "installer" {
        let exe_path = dir.join(&def.exe);
        was_running = is_running(&exe_path);
        if was_running {
            kill_process(&exe_path);
            tokio::time::sleep(Duration::from_millis(900)).await;
        }
    }

    report(100, "Replacing files", "");
    let mut placed: Vec<(PathBuf, Option<PathBuf>)> = Vec::new();
    for rel in &files {
        let src = extract_dir.join(rel);
        let dest = dir.join(rel);
        if let Some(parent) = dest.parent() {
            if let Err(e) = fs::create_dir_all(parent) {
                rollback_files(&placed);
                return Err(format!("Failed to create folder: {}", e));
            }
        }
        let bak = bak_path(&dest);
        let mut had_old = false;
        if dest.exists() {
            let _ = fs::remove_file(&bak);
            if let Err(e) = fs::rename(&dest, &bak) {
                rollback_files(&placed);
                return Err(format!("Failed to replace {} (may be in use): {}", rel.display(), e));
            }
            had_old = true;
        }
        let moved = fs::rename(&src, &dest).or_else(|_| fs::copy(&src, &dest).map(|_| ()));
        if let Err(e) = moved {
            if had_old { let _ = fs::rename(&bak, &dest); }
            rollback_files(&placed);
            return Err(format!("Failed to place {}: {}", rel.display(), e));
        }
        placed.push((dest, if had_old { Some(bak) } else { None }));
    }
    for (_, bak) in &placed {
        if let Some(b) = bak { let _ = fs::remove_file(b); }
    }

    if def.key == "bulletin" {
        report(97, "Recording version", "");
        record_app_version(&dir.join(&def.exe), dir, &remote.tag).await;
    }
    if was_running {
        launch_exe(&dir.join(&def.exe), dir);
    }
    report(100, "Done", "");
    Ok(InstallOutcome { was_running })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::core::github::{fetch_releases, pick_latest};
    use crate::core::registry::find_app;

    /// 실제 저장소에서 terminal 을 임시 폴더에 설치 → 재설치(교체) → 제거.
    #[tokio::test]
    #[ignore]
    async fn install_replace_remove_roundtrip() {
        let dir = std::env::temp_dir().join("family_installer_test");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        let def = find_app("terminal").unwrap();
        let rels = fetch_releases("bandileaf/my-home-app").await.unwrap();
        let remote = pick_latest(&rels, "terminal", false).expect("remote");
        let noop = |_: u8, _: &str, _: &str| {};
        let no_cancel = || false;

        let out = install_app(&def, &remote, &dir, &noop, &no_cancel).await.unwrap();
        assert!(dir.join(&def.exe).exists());
        assert!(is_installed(&def, &dir));
        let _ = out;

        install_app(&def, &remote, &dir, &noop, &no_cancel).await.unwrap();
        assert!(!dir.join(format!("{}.bak", def.exe)).exists());
        assert!(!dir.join("Cache").join("tmp").join("installer").join("terminal").exists());

        remove_app(&def, &dir).unwrap();
        assert!(!dir.join(&def.exe).exists());
        let _ = fs::remove_dir_all(&dir);
    }
}

pub fn remove_app(def: &AppDef, dir: &Path) -> Result<(), String> {
    if def.key == "installer" {
        return Err("The installer cannot remove itself".to_string());
    }
    let exe = dir.join(&def.exe);
    kill_process(&exe);
    std::thread::sleep(Duration::from_millis(600));
    if exe.exists() {
        fs::remove_file(&exe).map_err(|e| format!("Failed to delete {}: {}", def.exe, e))?;
    }
    Ok(())
}
