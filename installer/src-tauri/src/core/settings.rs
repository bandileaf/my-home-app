use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::fs;
use std::path::Path;

fn default_repo() -> String { "bandileaf/my-home-app".to_string() }
fn default_interval() -> u32 { 240 }

#[derive(Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct Settings {
    pub repo: String,
    /// 분 단위. 0 이면 직접 확인할 때만.
    pub check_interval_min: u32,
    pub include_prerelease: bool,
    /// 빈 문자열이면 installer exe 가 있는 폴더.
    pub install_dir: String,
    pub autostart: bool,
    pub auto_update: BTreeMap<String, bool>,
    /// 앱 키 → 마지막으로 설치한 git 태그 이름. 없으면 알 수 없음(0.0.0)으로 본다.
    pub installed_tags: BTreeMap<String, String>,
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            repo: default_repo(),
            check_interval_min: default_interval(),
            include_prerelease: false,
            install_dir: String::new(),
            autostart: false,
            auto_update: BTreeMap::new(),
            installed_tags: BTreeMap::new(),
        }
    }
}

pub fn load_settings(path: &Path) -> Settings {
    fs::read_to_string(path)
        .ok()
        .and_then(|c| serde_json::from_str::<Settings>(&c).ok())
        .unwrap_or_default()
}

pub fn save_settings(path: &Path, settings: &Settings) -> Result<(), String> {
    let text = serde_json::to_string_pretty(settings).map_err(|e| e.to_string())?;
    fs::write(path, text).map_err(|e| format!("Failed to save settings: {}", e))
}
