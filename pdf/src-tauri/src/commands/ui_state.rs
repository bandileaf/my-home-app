use serde::Serialize;
use tauri::Manager;
use crate::state::AS;
use crate::session;
use crate::meta_store;

#[derive(Debug, Serialize)]
pub struct StartupState {
    #[serde(rename = "openFiles")]
    pub open_files: Vec<String>,
    #[serde(rename = "launchFiles")]
    pub launch_files: Vec<String>,
    #[serde(rename = "activeFile")]
    pub active_file: Option<String>,
    #[serde(rename = "markDisplay")]
    pub mark_display: String,
    #[serde(rename = "notesSort")]
    pub notes_sort: String,
    #[serde(rename = "bookmarksSort")]
    pub bookmarks_sort: String,
    #[serde(rename = "lastOpenDir")]
    pub last_open_dir: Option<String>,
    #[serde(rename = "activityBar")]
    pub activity_bar: Vec<session::ActivityBarItem>,
    #[serde(rename = "aiExecutor")]
    pub ai_executor: String,
    #[serde(rename = "aiSource")]
    pub ai_source: String,
    #[serde(rename = "sidebarVisible")]
    pub sidebar_visible: bool,
    #[serde(rename = "aiPanelOpen")]
    pub ai_panel_open: bool,
    #[serde(rename = "metaStore")]
    pub meta_store: String,
    #[serde(rename = "linkKey")]
    pub link_key: String,
    #[serde(rename = "copyKey")]
    pub copy_key: String,
}

// Tabs that were open in the last session (session.toml) — the frontend pulls
// this once on startup and reopens all of them. We pull instead of pushing an
// event so there's no timing window where the event fires before the
// frontend's listener is attached.
#[tauri::command]
pub fn take_startup_state(state: AS<'_>) -> StartupState {
    StartupState {
        open_files: state.open_files.lock().unwrap().clone(),
        launch_files: state.launch_files.lock().unwrap().clone(),
        active_file: state.active_file.lock().unwrap().clone(),
        mark_display: state.mark_display.lock().unwrap().clone(),
        notes_sort: state.notes_sort.lock().unwrap().clone(),
        bookmarks_sort: state.bookmarks_sort.lock().unwrap().clone(),
        last_open_dir: state.last_open_dir.lock().unwrap().clone(),
        activity_bar: state.activity_bar.lock().unwrap().clone(),
        ai_executor: state.ai_executor.lock().unwrap().clone(),
        ai_source: state.ai_source.lock().unwrap().clone(),
        sidebar_visible: *state.sidebar_visible.lock().unwrap(),
        ai_panel_open: *state.ai_panel_open.lock().unwrap(),
        meta_store: if meta_store::is_embedded(&state) { "embedded" } else { "standard" }.to_string(),
        link_key: state.link_key.lock().unwrap().clone(),
        copy_key: state.copy_key.lock().unwrap().clone(),
    }
}

// Called whenever the frontend's tab state (open file order + active tab)
// changes — this copy gets written to session.toml on close and restored
// verbatim on the next launch.
#[tauri::command]
pub fn set_session_tabs(open_files: Vec<String>, active_file: Option<String>, state: AS<'_>) -> Result<(), String> {
    *state.open_files.lock().unwrap() = open_files;
    *state.active_file.lock().unwrap() = active_file;
    Ok(())
}

// Called whenever the sticky-note display toggle changes, for the same
// restore-on-next-launch reason as set_session_tabs above.
#[tauri::command]
pub fn set_mark_display(display: String, state: AS<'_>) -> Result<(), String> {
    *state.mark_display.lock().unwrap() = display;
    Ok(())
}

// Called whenever the Sidebar or AI panel is opened/closed, for the same
// restore-on-next-launch reason as set_mark_display above.
#[tauri::command]
pub fn set_sidebar_visible(visible: bool, state: AS<'_>) -> Result<(), String> {
    *state.sidebar_visible.lock().unwrap() = visible;
    Ok(())
}

#[tauri::command]
pub fn set_ai_panel_open(open: bool, state: AS<'_>) -> Result<(), String> {
    *state.ai_panel_open.lock().unwrap() = open;
    Ok(())
}

// kind is "note" or "bookmark" — the Sticky Notes and Bookmarks panels keep
// independent sort orders.
#[tauri::command]
pub fn set_annotation_sort(kind: String, sort: String, state: AS<'_>) -> Result<(), String> {
    let target = if kind == "bookmark" { &state.bookmarks_sort } else { &state.notes_sort };
    *target.lock().unwrap() = sort;
    Ok(())
}

#[tauri::command]
pub fn set_last_open_dir(dir: String, state: AS<'_>) -> Result<(), String> {
    *state.last_open_dir.lock().unwrap() = Some(dir);
    Ok(())
}

#[tauri::command]
pub fn set_activity_bar(items: Vec<session::ActivityBarItem>, state: AS<'_>) -> Result<(), String> {
    *state.activity_bar.lock().unwrap() = items;
    Ok(())
}

#[tauri::command]
pub fn set_ai_executor(executor: String, state: AS<'_>) -> Result<(), String> {
    *state.ai_executor.lock().unwrap() = executor;
    Ok(())
}

#[tauri::command]
pub fn set_ai_source(source: String, state: AS<'_>) -> Result<(), String> {
    *state.ai_source.lock().unwrap() = source;
    Ok(())
}

#[tauri::command]
pub fn set_action_keys(link_key: String, copy_key: String, state: AS<'_>) -> Result<(), String> {
    *state.link_key.lock().unwrap() = link_key;
    *state.copy_key.lock().unwrap() = copy_key;
    state.log("set_action_keys");
    Ok(())
}

#[tauri::command]
pub fn set_meta_store(store: String, state: AS<'_>) -> Result<(), String> {
    let embedded = store != "standard";
    *state.embedded_meta.lock().unwrap() = embedded;
    if embedded {
        let paths: Vec<String> = state.docs.lock().unwrap().keys().cloned().collect();
        for path in paths {
            meta_store::mark_pdf_dirty(&state, &path);
        }
    }
    state.log(&format!("set_meta_store: {}", if embedded { "embedded" } else { "standard" }));
    Ok(())
}

// Called once the frontend has resolved an unsaved-changes prompt (saved or
// explicitly discarded) in response to the close-requested event — flips the
// flag CloseRequested checks, then re-issues the close so it actually goes
// through this time.
#[tauri::command]
pub fn confirm_close(state: AS<'_>, app: tauri::AppHandle) {
    *state.closing_confirmed.lock().unwrap() = true;
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.close();
    }
}
