use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

pub fn resolve_app_dir() -> PathBuf {
    std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(PathBuf::from))
        .unwrap_or_else(|| PathBuf::from("."))
}

pub fn write_log(log_path: &Path, msg: &str) {
    let _ = fs::create_dir_all(log_path.parent().unwrap_or(Path::new(".")));
    let now = chrono::Local::now().format("%Y-%m-%d %H:%M:%S");
    if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(log_path) {
        let _ = writeln!(f, "[{}] {}", now, msg);
    }
}

/// 경로 비교용 키: 슬래시 방향과 대소문자를 구분하지 않는다 (Windows)
pub fn path_key(path: &std::path::Path) -> String {
    path.to_string_lossy().replace('/', "\\").to_lowercase()
}

/// 로그 파일 경로 (관리 상태로 둔다)
pub struct LogPath(pub std::path::PathBuf);
