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
    // When true (the default), the pencil/highlighter/bookmark/sticky-note
    // tools write to the same <file>.meta sidecar instead of into the PDF
    // (readonly_file only ever covered AI Keep/Outline). See the comment
    // this module writes above the field in session.toml for why.
    #[serde(default)]
    pub meta_all_record: Option<bool>,
}

#[derive(Debug, Serialize, Deserialize, Clone)]
pub struct ActivityBarItem {
    pub kind: String,
    pub visible: bool,
}

pub fn path(app_dir: &Path) -> PathBuf {
    app_dir.join("Data").join("pdf").join("session.toml")
}

pub fn migrate(app_dir: &Path) {
    let new = path(app_dir);
    if let Some(parent) = new.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let old = app_dir.join("session.toml");
    if old.exists() && !new.exists() && std::fs::rename(&old, &new).is_err() && std::fs::copy(&old, &new).is_ok() {
        let _ = std::fs::remove_file(&old);
    }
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

// Explains readonly_file/meta_all_record directly in session.toml, since
// serde/toml serialization carries no Rust doc-comments into the file it
// writes. Both default true while pdfium's Save re-encodes the whole PDF and
// has been seen to corrupt pages; these notes exist until that's fixed
// upstream or someone deliberately accepts the risk by setting one to false.
const FIELD_COMMENTS: &[(&str, &str)] = &[
    ("readonly_file", "# readonly_file = true keeps the original PDF untouched (AI Keep/Outline data goes to\n# a <file>.meta sidecar instead); set to false to write directly into the PDF again.\n# Default true because pdfium's Save fully re-encodes the file and has been seen to\n# corrupt pages — flip this only once that's fixed, or you've decided the risk is OK.\n"),
    ("meta_all_record", "# meta_all_record = true keeps pencil/highlighter/bookmark/sticky-note data out of\n# the PDF too (same <file>.meta sidecar); set to false to write them into the PDF\n# again. Same reason and same default as readonly_file, just a wider set of tools.\n"),
];

pub fn save(path: &Path, session: &Session) {
    if let Ok(s) = toml::to_string_pretty(session) {
        // Match each key at the start of its own line, not just the substring
        // anywhere in the file — a plain s.find("readonly_file") would also
        // match inside an unrelated quoted path value (e.g. an open file
        // literally named "my_readonly_file_test.pdf"), splicing the
        // multi-line comment into the middle of that string and producing
        // TOML that fails to parse back on the next launch.
        let mut out = String::with_capacity(s.len() + 256);
        let mut inserted = [false; FIELD_COMMENTS.len()];
        for line in s.lines() {
            for (i, (key, comment)) in FIELD_COMMENTS.iter().enumerate() {
                if !inserted[i] && line.starts_with(&format!("{key} ")) {
                    out.push_str(comment);
                    inserted[i] = true;
                }
            }
            out.push_str(line);
            out.push('\n');
        }
        let _ = std::fs::write(path, out);
    }
}

#[cfg(test)]
mod migrate_tests {
    use super::*;

    #[test]
    fn migrate_moves_session_into_data_pdf() {
        let dir = std::env::temp_dir().join(format!("pdf-mig-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("session.toml"), "old").unwrap();
        migrate(&dir);
        assert!(!dir.join("session.toml").exists());
        assert_eq!(std::fs::read_to_string(path(&dir)).unwrap(), "old");
        std::fs::write(dir.join("session.toml"), "newer").unwrap();
        migrate(&dir);
        assert_eq!(std::fs::read_to_string(path(&dir)).unwrap(), "old");
        let _ = std::fs::remove_dir_all(&dir);
    }
}
