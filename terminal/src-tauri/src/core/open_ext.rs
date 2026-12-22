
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
