use family_pdf_core::{Document, SearchMatch};
use serde::Serialize;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use tauri::State;
use crate::{session, system};

// Keyed by path so each tab can keep its own independent Document open.
pub struct AppState {
    pub docs: Mutex<HashMap<String, Document>>,
    pub passwords: Mutex<HashMap<String, String>>,
    pub log_path: std::path::PathBuf,
    pub session_path: std::path::PathBuf,
    // Copy of the frontend's tab state (open files + which one is active) —
    // refreshed on every set_session_tabs call, and written to session.toml on
    // close so it can be restored on the next launch.
    pub open_files: Mutex<Vec<String>>,
    pub launch_files: Mutex<Vec<String>>,
    pub active_file: Mutex<Option<String>>,
    // Copy of the frontend's sticky-note display mode ("expanded" | "icon" |
    // "hidden") — refreshed on every set_mark_display call, written to
    // session.toml on close so it's restored on the next launch.
    pub mark_display: Mutex<String>,
    // Set by confirm_close once the frontend has either saved or explicitly
    // discarded unsaved changes — only then does CloseRequested let the window
    // actually close instead of asking the frontend to check first.
    pub closing_confirmed: Mutex<bool>,
    // "page" | "time" — the Sticky Notes/Bookmarks panels' own sort order.
    pub notes_sort: Mutex<String>,
    pub bookmarks_sort: Mutex<String>,
    pub last_open_dir: Mutex<Option<String>>,
    pub activity_bar: Mutex<Vec<session::ActivityBarItem>>,
    // The two parts of the external AI connector command (interpreter +
    // script), user-configurable from Settings, persisted to session.toml on
    // close. No API key field — the connector owns its own credentials.
    pub ai_executor: Mutex<String>,
    pub ai_source: Mutex<String>,
    // The Sidebar's and AI panel's open/closed state — same
    // refresh-on-toggle, write-on-close, restore-on-launch pattern.
    pub sidebar_visible: Mutex<bool>,
    pub ai_panel_open: Mutex<bool>,
    // When true (default), the AI panel's Keep/Outline commands read/write a
    // <file>.meta sidecar instead of touching the PDF's attachments at all —
    // see session.rs for why. No Settings UI; this is a deliberate manual
    // session.toml edit.
    pub readonly_file: Mutex<bool>,
    // Same idea as readonly_file, for the pencil/highlighter/bookmark/
    // sticky-note commands instead of AI Keep/Outline. Independent flag —
    // see session.rs.
    pub meta_all_record: Mutex<bool>,
}

// Wraps a "search the whole document set" result grouped by document — used
// even for a "current document only" search so the frontend only ever has to
// handle one shape: Vec<DocumentSearchResult> (0..N documents).
#[derive(Debug, Serialize)]
pub struct DocumentSearchResult {
    pub path: String,
    pub matches: Vec<SearchMatch>,
}

impl AppState {
    pub(crate) fn log(&self, msg: &str) {
        system::log(&self.log_path, msg);
    }
}

pub type AS<'r> = State<'r, Arc<AppState>>;
