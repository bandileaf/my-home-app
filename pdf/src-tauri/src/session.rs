use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

// session.toml, next to the exe — named this way instead of config/settings
// because it's "remembered last state" rather than a user-facing setting.
#[derive(Debug, Serialize, Deserialize, Default, Clone)]
pub struct Session {
    // An array because several tabs can be open at once — order is tab order.
    #[serde(default)]
    pub open_files: Vec<String>,
    // Which of open_files was the active tab — falls back to the first tab if
    // missing (e.g. an older session.toml).
    pub active_file: Option<String>,
    pub window: Option<WindowGeometry>,
    // "expanded" | "icon" | "hidden" — defaults to "icon" when missing (older
    // session.toml, or first run).
    #[serde(default)]
    pub mark_display: Option<String>,
    // "fitWidth" | "fitPage" | "original" — applied once when a document is
    // first opened. Defaults to "fitPage" when missing.
    #[serde(default)]
    pub default_zoom_mode: Option<String>,
    // "page" | "time" — the Sticky Notes/Bookmarks panels' own sort order.
    #[serde(default)]
    pub notes_sort: Option<String>,
    #[serde(default)]
    pub bookmarks_sort: Option<String>,
    // Folder the native Open dialog starts in — the last file's own folder.
    #[serde(default)]
    pub last_open_dir: Option<String>,
    // Activity Bar icon order + which are shown — empty means "use the
    // built-in default order, all visible" (older session.toml, or first run).
    #[serde(default)]
    pub activity_bar: Vec<ActivityBarItem>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ActivityBarItem {
    pub kind: String,
    pub visible: bool,
}

#[derive(Debug, Serialize, Deserialize, Clone, Copy)]
pub struct WindowGeometry {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
}

impl WindowGeometry {
    // A value saved back when there was a logical/physical pixel mixup bug
    // could have kept growing by the monitor's scale factor on every relaunch,
    // ending up absurdly large (or at a negative coordinate) — better to fall
    // back to the default size than use a value like that.
    pub fn is_sane(&self) -> bool {
        (200..=10000).contains(&self.width)
            && (200..=10000).contains(&self.height)
            && self.x.abs() <= 10000
            && self.y.abs() <= 10000
    }
}

pub fn path(app_dir: &Path) -> PathBuf {
    app_dir.join("session.toml")
}

// If the file doesn't exist yet (first run), create one with empty defaults.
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
