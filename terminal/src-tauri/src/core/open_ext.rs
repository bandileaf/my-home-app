//! 열 수 있는 파일의 확장자 목록. 화면이 설정(profiles.markdown / profiles.json)에서 읽어 알려 준다 (set_open_extensions).
//! 화면이 알려 주기 전(시작 직후)에는 기본 목록을 쓴다

use std::path::Path;
use std::sync::RwLock;

pub struct OpenExtensions {
    markdown: RwLock<Vec<String>>,
    json: RwLock<Vec<String>>,
}

impl Default for OpenExtensions {
    fn default() -> Self {
        let list = |items: &[&str]| RwLock::new(items.iter().map(|s| s.to_string()).collect());
        Self { markdown: list(&["md", "markdown"]), json: list(&["json", "jsonc", "jsonl", "ndjson"]) }
    }
}

fn has(list: &RwLock<Vec<String>>, path: &Path) -> bool {
    let Some(ext) = path.extension().map(|e| e.to_string_lossy().to_lowercase()) else { return false };
    list.read().map(|l| l.iter().any(|e| *e == ext)).unwrap_or(false)
}

impl OpenExtensions {
    pub fn is_markdown(&self, path: &Path) -> bool {
        has(&self.markdown, path)
    }
    /// JSON 과 JSON Lines (둘 다 편집기로 연다)
    pub fn is_json(&self, path: &Path) -> bool {
        has(&self.json, path)
    }
    pub fn is_openable(&self, path: &Path) -> bool {
        self.is_markdown(path) || self.is_json(path)
    }
    pub fn set(&self, markdown: Vec<String>, json: Vec<String>) {
        if let Ok(mut l) = self.markdown.write() { *l = markdown }
        if let Ok(mut l) = self.json.write() { *l = json }
    }
}
