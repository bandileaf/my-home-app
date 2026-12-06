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
    // "expanded" | "icon" | "hidden" — defaults to "icon" when missing (older
    // session.toml, or first run).
    #[serde(default)]
    pub mark_display: Option<String>,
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
    // The two parts of the external AI connector the AI panel spawns to
    // answer a question — kept separate (not one combined command string)
    // so Settings can edit "the interpreter" and "the script" independently,
    // the latter filled in via a native file picker. None means "use the
    // bundled Claude connector next to the exe" (computed at startup, see
    // lib.rs). There is deliberately no API-key field here: the connector
    // script owns its own login/key storage entirely — this app only ever
    // talks to it over stdin/stdout JSON, never touches its credentials.
    #[serde(default)]
    pub ai_executor: Option<String>,
    #[serde(default)]
    pub ai_source: Option<String>,
    // The Sidebar's and AI panel's open/closed state — restored on launch so
    // the window looks the same as when it was last closed. Defaults to
    // Sidebar visible / AI panel closed when missing, matching this app's
    // own useState() defaults (older session.toml, or first run).
    #[serde(default)]
    pub sidebar_visible: Option<bool>,
    #[serde(default)]
    pub ai_panel_open: Option<bool>,
    // When true (the default), the AI panel's Keep/Outline data is written to
    // a <file>.meta sidecar next to the PDF instead of into the PDF itself.
    // See the comment this module writes above the field in session.toml for
    // why the default is conservative.
    #[serde(default)]
    pub readonly_file: Option<bool>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ActivityBarItem {
    pub kind: String,
    pub visible: bool,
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

// Explains the readonly_file field directly in session.toml, since serde/toml
// serialization carries no Rust doc-comments into the file it writes. Default
// true while pdfium's Save re-encodes the whole PDF and has been seen to
// corrupt pages; this note exists until that's fixed upstream or someone
// deliberately accepts the risk by setting it to false.
const READONLY_FILE_COMMENT: &str = "# readonly_file = true keeps the original PDF untouched (AI Keep/Outline data goes to\n# a <file>.meta sidecar instead); set to false to write directly into the PDF again.\n# Default true because pdfium's Save fully re-encodes the file and has been seen to\n# corrupt pages — flip this only once that's fixed, or you've decided the risk is OK.\n";

pub fn save(path: &Path, session: &Session) {
    if let Ok(s) = toml::to_string_pretty(session) {
        // Match the key itself at the start of its own line, not just the
        // substring anywhere in the file — a plain s.find("readonly_file")
        // would also match inside an unrelated quoted path value (e.g. an
        // open file literally named "my_readonly_file_test.pdf"), splicing
        // the multi-line comment into the middle of that string and
        // producing TOML that fails to parse back on the next launch.
        let mut out = String::with_capacity(s.len() + READONLY_FILE_COMMENT.len());
        let mut inserted = false;
        for line in s.lines() {
            if !inserted && line.starts_with("readonly_file ") {
                out.push_str(READONLY_FILE_COMMENT);
                inserted = true;
            }
            out.push_str(line);
            out.push('\n');
        }
        let _ = std::fs::write(path, out);
    }
}
