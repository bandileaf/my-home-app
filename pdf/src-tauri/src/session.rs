use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

// exe 옆 session.toml — 설정값이라기보다 "마지막 상태를 기억해두는" 세션
// 정보라 config/settings 대신 이 이름을 쓴다.
#[derive(Debug, Serialize, Deserialize, Default, Clone)]
pub struct Session {
    pub last_file: Option<String>,
    pub window: Option<WindowGeometry>,
}

#[derive(Debug, Serialize, Deserialize, Clone, Copy)]
pub struct WindowGeometry {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

pub fn path(app_dir: &Path) -> PathBuf {
    app_dir.join("session.toml")
}

// 파일이 없으면(최초 실행) 빈 기본값으로 하나 새로 만들어 둔다.
pub fn load_or_init(path: &Path) -> Session {
    if let Some(existing) = std::fs::read_to_string(path).ok().and_then(|s| toml::from_str(&s).ok()) {
        return existing;
    }
    let fresh = Session::default();
    save(path, &fresh);
    fresh
}

pub fn save(path: &Path, session: &Session) {
    if let Ok(s) = toml::to_string_pretty(session) {
        let _ = std::fs::write(path, s);
    }
}
