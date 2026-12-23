use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;
use std::fs;
use std::io::{Cursor, Read};
use std::path::{Component, Path, PathBuf};
use std::process::Command;
use std::time::{Duration, UNIX_EPOCH};

use super::github::Remote;
use super::registry::AppDef;
use super::version::read_file_version;

const CREATE_NO_WINDOW: u32 = 0x08000000;

/// 설치 기록. exe 의 크기·수정시각이 기록과 같으면 기록된 버전을 믿고,
/// 다르면(앱이 스스로 업데이트했거나 수동 교체) exe 파일 버전을 읽는다.
#[derive(Clone, Serialize, Deserialize)]
pub struct Record {
    pub version: String,
    pub exe_size: u64,
    pub exe_mtime: u64,
    pub files: Vec<String>,
}

pub type Records = BTreeMap<String, Record>;

pub struct InstallOutcome {
    pub version: String,
    pub was_running: bool,
}

pub fn load_records(path: &Path) -> Records {
    fs::read_to_string(path)
        .ok()
        .and_then(|c| serde_json::from_str::<Records>(&c).ok())
        .unwrap_or_default()
}

fn save_records(path: &Path, records: &Records) -> Result<(), String> {
    let text = serde_json::to_string_pretty(records).map_err(|e| e.to_string())?;
    fs::write(path, text).map_err(|e| format!("설치 기록 저장 실패: {}", e))
}

fn stat_file(path: &Path) -> Option<(u64, u64)> {
    let meta = fs::metadata(path).ok()?;
    let mtime = meta.modified().ok()?.duration_since(UNIX_EPOCH).ok()?.as_secs();
    Some((meta.len(), mtime))
}

/// 설치되어 있으면 버전 문자열, 아니면 None. 버전을 알 수 없으면 "?".
pub fn detect_installed(def: &AppDef, dir: &Path, records: &Records) -> Option<String> {
    let exe = dir.join(&def.exe);
    let (size, mtime) = stat_file(&exe)?;
    if let Some(rec) = records.get(&def.key) {
        if rec.exe_size == size && rec.exe_mtime == mtime {
            return Some(rec.version.clone());
        }
    }
    Some(read_file_version(&exe).unwrap_or_else(|| "?".to_string()))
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

pub fn launch_exe(exe: &Path, dir: &Path) {
    let _ = Command::new(exe).current_dir(dir).spawn();
}

/// 현재 프로세스가 종료된 뒤 새 exe 를 띄운다 (installer 자기 교체용).
pub fn launch_exe_later(exe: &Path) {
    use std::os::windows::process::CommandExt;
    let _ = Command::new("cmd")
        .args(["/C", &format!("ping -n 3 127.0.0.1 >nul & start \"\" \"{}\"", exe.display())])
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
    record_path: &Path,
    report: &(dyn Fn(u8, &str, &str) + Sync),
    cancelled: &(dyn Fn() -> bool + Sync),
) -> Result<InstallOutcome, String> {
    let work = dir.join("tmp").join("installer").join(&def.key);
    let _ = fs::remove_dir_all(&work);
    let extract_dir = work.join("extract");
    fs::create_dir_all(&extract_dir).map_err(|e| format!("임시 폴더 생성 실패: {}", e))?;

    let result = run_install(def, remote, dir, record_path, &work, &extract_dir, report, cancelled).await;
    let _ = fs::remove_dir_all(&work);
    result
}

#[allow(clippy::too_many_arguments)]
async fn run_install(
    def: &AppDef,
    remote: &Remote,
    dir: &Path,
    record_path: &Path,
    _work: &Path,
    extract_dir: &Path,
    report: &(dyn Fn(u8, &str, &str) + Sync),
    cancelled: &(dyn Fn() -> bool + Sync),
) -> Result<InstallOutcome, String> {
    report(1, "다운로드 준비 중", "");
    let resp = reqwest::Client::new()
        .get(&remote.url)
        .header("User-Agent", "family-installer")
        .send()
        .await
        .map_err(|e| format!("다운로드 실패: {}", e))?;
    if !resp.status().is_success() {
        return Err(format!("다운로드 실패: HTTP {}", resp.status()));
    }
    let total = resp.content_length().unwrap_or(remote.size);
    let mut bytes: Vec<u8> = Vec::new();
    let mut stream = resp.bytes_stream();
    while let Some(chunk) = stream.next().await {
        if cancelled() { return Err("취소했습니다".to_string()); }
        let c = chunk.map_err(|e| format!("다운로드 중 끊김: {}", e))?;
        bytes.extend_from_slice(&c);
        if total > 0 {
            let pct = ((bytes.len() as u64 * 80 / total) as u8).min(80);
            report(
                pct.max(1),
                "다운로드 중",
                &format!("{:.1} / {:.1} MB", bytes.len() as f64 / 1_048_576.0, total as f64 / 1_048_576.0),
            );
        }
    }

    if let Some(expected) = &remote.sha256 {
        report(82, "무결성 확인 중", "");
        let actual = hex_string(&Sha256::digest(&bytes));
        if &actual != expected {
            return Err("sha256 이 일치하지 않습니다. 설치를 중단했습니다".to_string());
        }
    }
    if cancelled() { return Err("취소했습니다".to_string()); }

    report(85, "압축 해제 중", "");
    let mut archive = zip::ZipArchive::new(Cursor::new(bytes)).map_err(|e| format!("zip 열기 실패: {}", e))?;
    let mut files: Vec<PathBuf> = Vec::new();
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i).map_err(|e| format!("zip 읽기 실패: {}", e))?;
        let Some(rel) = entry.enclosed_name() else { continue };
        if !safe_rel(&rel) { continue; }
        let out = extract_dir.join(&rel);
        if entry.is_dir() {
            fs::create_dir_all(&out).map_err(|e| e.to_string())?;
            continue;
        }
        if let Some(parent) = out.parent() { fs::create_dir_all(parent).map_err(|e| e.to_string())?; }
        let mut buf = Vec::new();
        entry.read_to_end(&mut buf).map_err(|e| format!("압축 해제 실패: {}", e))?;
        fs::write(&out, &buf).map_err(|e| format!("압축 해제 실패: {}", e))?;
        files.push(rel);
    }
    if !files.iter().any(|f| f.as_os_str() == def.exe.as_str()) {
        return Err(format!("zip 안에 {} 가 없습니다", def.exe));
    }
    if cancelled() { return Err("취소했습니다".to_string()); }

    report(90, "앱 종료 중", "");
    let mut was_running = false;
    if def.key != "installer" {
        let exe_path = dir.join(&def.exe);
        was_running = is_running(&exe_path);
        if was_running {
            kill_process(&exe_path);
            tokio::time::sleep(Duration::from_millis(900)).await;
        }
    }

    report(94, "파일 교체 중", "");
    let mut placed: Vec<(PathBuf, Option<PathBuf>)> = Vec::new();
    for rel in &files {
        let src = extract_dir.join(rel);
        let dest = dir.join(rel);
        if let Some(parent) = dest.parent() {
            if let Err(e) = fs::create_dir_all(parent) {
                rollback_files(&placed);
                return Err(format!("폴더 생성 실패: {}", e));
            }
        }
        let bak = bak_path(&dest);
        let mut had_old = false;
        if dest.exists() {
            let _ = fs::remove_file(&bak);
            if let Err(e) = fs::rename(&dest, &bak) {
                rollback_files(&placed);
                return Err(format!("{} 교체 실패 (사용 중일 수 있음): {}", rel.display(), e));
            }
            had_old = true;
        }
        let moved = fs::rename(&src, &dest).or_else(|_| fs::copy(&src, &dest).map(|_| ()));
        if let Err(e) = moved {
            if had_old { let _ = fs::rename(&bak, &dest); }
            rollback_files(&placed);
            return Err(format!("{} 배치 실패: {}", rel.display(), e));
        }
        placed.push((dest, if had_old { Some(bak) } else { None }));
    }
    for (_, bak) in &placed {
        if let Some(b) = bak { let _ = fs::remove_file(b); }
    }

    let (size, mtime) = stat_file(&dir.join(&def.exe)).unwrap_or((0, 0));
    let mut records = load_records(record_path);
    records.insert(
        def.key.clone(),
        Record {
            version: remote.version.clone(),
            exe_size: size,
            exe_mtime: mtime,
            files: files.iter().map(|f| f.to_string_lossy().replace('\\', "/")).collect(),
        },
    );
    save_records(record_path, &records)?;

    if was_running {
        launch_exe(&dir.join(&def.exe), dir);
    }
    report(100, "완료", "");
    Ok(InstallOutcome { version: remote.version.clone(), was_running })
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
        let record = dir.join("installed.json");
        let def = find_app("terminal").unwrap();
        let rels = fetch_releases("bandileaf/my-home-app").await.unwrap();
        let remote = pick_latest(&rels, "terminal", false).expect("remote");
        let noop = |_: u8, _: &str, _: &str| {};
        let no_cancel = || false;

        let out = install_app(&def, &remote, &dir, &record, &noop, &no_cancel).await.unwrap();
        assert!(dir.join(&def.exe).exists());
        let recs = load_records(&record);
        assert_eq!(detect_installed(&def, &dir, &recs).as_deref(), Some(out.version.as_str()));

        install_app(&def, &remote, &dir, &record, &noop, &no_cancel).await.unwrap();
        assert!(!dir.join(format!("{}.bak", def.exe)).exists());
        assert!(!dir.join("tmp").join("installer").join("terminal").exists());

        remove_app(&def, &dir, &record).unwrap();
        assert!(!dir.join(&def.exe).exists());
        assert!(load_records(&record).get("terminal").is_none());
        let _ = fs::remove_dir_all(&dir);
    }
}

pub fn remove_app(def: &AppDef, dir: &Path, record_path: &Path) -> Result<(), String> {
    if def.key == "installer" {
        return Err("installer 자신은 제거할 수 없습니다".to_string());
    }
    kill_process(&dir.join(&def.exe));
    std::thread::sleep(Duration::from_millis(600));
    let mut records = load_records(record_path);
    let rels: Vec<String> = records
        .get(&def.key)
        .map(|r| r.files.clone())
        .unwrap_or_else(|| vec![def.exe.clone()]);
    for rel in rels {
        let rel_path = PathBuf::from(&rel);
        if !safe_rel(&rel_path) { continue; }
        let target = dir.join(&rel_path);
        if target.exists() {
            fs::remove_file(&target).map_err(|e| format!("{} 삭제 실패: {}", rel, e))?;
        }
    }
    records.remove(&def.key);
    save_records(record_path, &records)
}
