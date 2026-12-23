mod ai;
mod sidecar;
#[cfg(windows)]
mod printing;
mod session;
mod system;

use base64::Engine;
use family_pdf_core::{AnnotationInfo, Document, HighlightInfo, Metadata, OutlineNode, PageSize, SearchMatch};
use serde::Serialize;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Instant;
use tauri::{Emitter, Manager, State};
#[cfg(windows)]
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
#[cfg(windows)]
use windows::Win32::UI::Shell::{DefSubclassProc, SetWindowSubclass};

// Keyed by path so each tab can keep its own independent Document open.
pub struct AppState {
    pub docs: Mutex<HashMap<String, Document>>,
    pub log_path: std::path::PathBuf,
    pub session_path: std::path::PathBuf,
    // Copy of the frontend's tab state (open files + which one is active) —
    // refreshed on every set_session_tabs call, and written to session.toml on
    // close so it can be restored on the next launch.
    pub open_files: Mutex<Vec<String>>,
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
    fn log(&self, msg: &str) {
        system::log(&self.log_path, msg);
    }
}

type AS<'r> = State<'r, Arc<AppState>>;

// Pdfium work (opening/rendering/searching) is synchronous, so leaving a
// command plain-sync would run it on Tauri's main thread and freeze the
// window ("not responding") on large PDFs. spawn_blocking hands it off to a
// separate thread so the UI event loop stays responsive.
#[tauri::command]
async fn open_pdf(path: String, state: AS<'_>) -> Result<Metadata, String> {
    let state = Arc::clone(state.inner());
    let log_state = Arc::clone(&state);
    log_state.log(&format!("open_pdf: 요청 path={}", path));
    let started = Instant::now();

    let path_for_task = path.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let doc = Document::open(std::path::Path::new(&path_for_task)).map_err(|e| e.to_string())?;
        let meta = doc.metadata();
        state.docs.lock().unwrap().insert(path_for_task, doc);
        Ok(meta)
    })
    .await
    .map_err(|e| e.to_string())?;

    let elapsed_ms = started.elapsed().as_millis();
    match &result {
        Ok(meta) => log_state.log(&format!(
            "open_pdf: 성공 path={} pages={} elapsed_ms={}",
            path, meta.page_count, elapsed_ms
        )),
        Err(e) => log_state.log(&format!("open_pdf: 실패 path={} err={} elapsed_ms={}", path, e, elapsed_ms)),
    }
    result
}

#[derive(Debug, Serialize)]
pub struct StartupState {
    #[serde(rename = "openFiles")]
    pub open_files: Vec<String>,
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
}

// Tabs that were open in the last session (session.toml) — the frontend pulls
// this once on startup and reopens all of them. We pull instead of pushing an
// event so there's no timing window where the event fires before the
// frontend's listener is attached.
#[tauri::command]
fn take_startup_state(state: AS<'_>) -> StartupState {
    StartupState {
        open_files: state.open_files.lock().unwrap().clone(),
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
    }
}

// Called whenever the frontend's tab state (open file order + active tab)
// changes — this copy gets written to session.toml on close and restored
// verbatim on the next launch.
#[tauri::command]
fn set_session_tabs(open_files: Vec<String>, active_file: Option<String>, state: AS<'_>) -> Result<(), String> {
    *state.open_files.lock().unwrap() = open_files;
    *state.active_file.lock().unwrap() = active_file;
    Ok(())
}

// Called whenever the sticky-note display toggle changes, for the same
// restore-on-next-launch reason as set_session_tabs above.
#[tauri::command]
fn set_mark_display(display: String, state: AS<'_>) -> Result<(), String> {
    *state.mark_display.lock().unwrap() = display;
    Ok(())
}

// Called whenever the Sidebar or AI panel is opened/closed, for the same
// restore-on-next-launch reason as set_mark_display above.
#[tauri::command]
fn set_sidebar_visible(visible: bool, state: AS<'_>) -> Result<(), String> {
    *state.sidebar_visible.lock().unwrap() = visible;
    Ok(())
}

#[tauri::command]
fn set_ai_panel_open(open: bool, state: AS<'_>) -> Result<(), String> {
    *state.ai_panel_open.lock().unwrap() = open;
    Ok(())
}

// kind is "note" or "bookmark" — the Sticky Notes and Bookmarks panels keep
// independent sort orders.
#[tauri::command]
fn set_annotation_sort(kind: String, sort: String, state: AS<'_>) -> Result<(), String> {
    let target = if kind == "bookmark" { &state.bookmarks_sort } else { &state.notes_sort };
    *target.lock().unwrap() = sort;
    Ok(())
}

#[tauri::command]
fn set_last_open_dir(dir: String, state: AS<'_>) -> Result<(), String> {
    *state.last_open_dir.lock().unwrap() = Some(dir);
    Ok(())
}

#[tauri::command]
fn set_activity_bar(items: Vec<session::ActivityBarItem>, state: AS<'_>) -> Result<(), String> {
    *state.activity_bar.lock().unwrap() = items;
    Ok(())
}

#[tauri::command]
fn set_ai_executor(executor: String, state: AS<'_>) -> Result<(), String> {
    *state.ai_executor.lock().unwrap() = executor;
    Ok(())
}

#[tauri::command]
fn set_ai_source(source: String, state: AS<'_>) -> Result<(), String> {
    *state.ai_source.lock().unwrap() = source;
    Ok(())
}

// Called once the frontend has resolved an unsaved-changes prompt (saved or
// explicitly discarded) in response to the close-requested event — flips the
// flag CloseRequested checks, then re-issues the close so it actually goes
// through this time.
#[tauri::command]
fn confirm_close(state: AS<'_>, app: tauri::AppHandle) {
    *state.closing_confirmed.lock().unwrap() = true;
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.close();
    }
}

// So the continuous-scroll viewer can compute the scrollable area's total
// height before it has actually fetched every page, we fetch page 0's size
// once and reuse it for the whole document.
#[tauri::command]
async fn get_page_size(path: String, page_index: usize, state: AS<'_>) -> Result<PageSize, String> {
    let state = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let guard = state.docs.lock().unwrap();
        let doc = guard.get(&path).ok_or("No document is open")?;
        doc.page_size(page_index).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

// Called very frequently (every page turn, including thumbnails), so we only
// log on failure — other commands are called rarely enough to log success too.
#[tauri::command]
async fn render_page(path: String, page_index: usize, dpi: f32, rotation: u16, state: AS<'_>) -> Result<String, String> {
    let state = Arc::clone(state.inner());
    let log_state = Arc::clone(&state);
    let path_for_log = path.clone();

    let result = tauri::async_runtime::spawn_blocking(move || {
        let guard = state.docs.lock().unwrap();
        let doc = guard.get(&path).ok_or("No document is open".to_string())?;
        doc.render_page_png(page_index, dpi, rotation)
            .map(|png| base64::engine::general_purpose::STANDARD.encode(png))
            // Include the document's own live page count so a logged failure
            // says outright whether this was really out of range, or pdfium
            // just failed to load a page that should have been in range.
            .map_err(|e| format!("{e} (doc.page_count()={})", doc.page_count()))
    })
    .await
    .map_err(|e| e.to_string())?;

    if let Err(e) = &result {
        log_state.log(&format!("render_page: 실패 path={} page_index={} dpi={} err={}", path_for_log, page_index, dpi, e));
    }
    result
}

#[tauri::command]
async fn get_outline(path: String, state: AS<'_>) -> Result<Vec<OutlineNode>, String> {
    let state = Arc::clone(state.inner());
    let log_state = Arc::clone(&state);
    let started = Instant::now();

    let result: Result<Vec<OutlineNode>, String> = tauri::async_runtime::spawn_blocking(move || {
        let guard = state.docs.lock().unwrap();
        let doc = guard.get(&path).ok_or("No document is open")?;
        Ok(doc.outline())
    })
    .await
    .map_err(|e| e.to_string())?;

    let elapsed_ms = started.elapsed().as_millis();
    match &result {
        Ok(nodes) => log_state.log(&format!("get_outline: 성공 top_level={} elapsed_ms={}", nodes.len(), elapsed_ms)),
        Err(e) => log_state.log(&format!("get_outline: 실패 err={} elapsed_ms={}", e, elapsed_ms)),
    }
    result
}

// Drops the document from memory (including its Pdfium handle) when a tab closes.
#[tauri::command]
fn close_pdf(path: String, state: AS<'_>) {
    state.docs.lock().unwrap().remove(&path);
    state.log(&format!("close_pdf: path={}", path));
}

// Delegating printing to the shell (earlier implementation) runs into PCs
// where the default-associated program has no "print" verb registered (error
// 31, SE_ERR_NOASSOC) — or worse, where the default association is a browser,
// making "Print" look like it just opens a browser window. So regardless of
// what's associated with the file, we show our own native print dialog and
// send the rendered pages straight to the Windows printer API (printing.rs).
#[cfg(windows)]
#[tauri::command]
async fn print_pdf(path: String, app: tauri::AppHandle, state: AS<'_>) -> Result<(), String> {
    let state = Arc::clone(state.inner());
    let log_state = Arc::clone(&state);

    let hwnd = app
        .get_webview_window("main")
        .and_then(|w| w.hwnd().ok())
        .ok_or("No window to own the print dialog")?;
    let doc_name = std::path::Path::new(&path)
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| path.clone());

    // HWND (a raw pointer) isn't Send by default, but using the handle value
    // itself to make an API call from another thread is safe (we're not
    // running its window procedure there, just using it as an identifier) —
    // convert it to an integer to move it across.
    let hwnd_addr = hwnd.0 as isize;

    let path_for_task = path.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let hwnd = HWND(hwnd_addr as *mut core::ffi::c_void);
        let guard = state.docs.lock().unwrap();
        let doc = guard.get(&path_for_task).ok_or("No document is open")?;
        printing::print_document(hwnd, doc, doc.page_count(), &doc_name)
    })
    .await
    .map_err(|e| e.to_string())?;

    match &result {
        Ok(()) => log_state.log(&format!("print_pdf: 성공 path={}", path)),
        Err(e) => log_state.log(&format!("print_pdf: 실패 path={} err={}", path, e)),
    }
    result
}

#[cfg(not(windows))]
#[tauri::command]
fn print_pdf(_path: String) -> Result<(), String> {
    Err("Print is only supported on Windows".to_string())
}

// x/y are in that page's own PDF coordinates (rotation not applied) — the
// frontend inverts whatever rotation/dpi it's currently viewing at before
// sending this. Only changes the in-memory document — the frontend marks the
// tab modified and the actual file write waits for an explicit Save.
#[tauri::command]
async fn add_sticky_note(path: String, page_index: usize, x: f32, y: f32, text: String, state: AS<'_>) -> Result<(), String> {
    let state = Arc::clone(state.inner());
    let log_state = Arc::clone(&state);
    let meta_all_record = *state.meta_all_record.lock().unwrap();

    let path_for_task = path.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let guard = state.docs.lock().unwrap();
        let doc = guard.get(&path_for_task).ok_or("No document is open")?;
        if meta_all_record {
            let (left, bottom) = doc.clamp_mark_bounds(page_index, x, y).map_err(|e| e.to_string())?;
            let pdf_path = std::path::Path::new(&path_for_task);
            let mut data = sidecar::read(pdf_path);
            data.annotations.push(sidecar::SidecarAnnotation {
                id: sidecar::new_id(),
                page_index,
                kind: "note".to_string(),
                text,
                x_pt: left,
                y_pt: bottom,
                created_at: Some(chrono::Utc::now().timestamp()),
            });
            sidecar::write(pdf_path, &data).map_err(|e| e.to_string())
        } else {
            doc.add_text_annotation(page_index, x, y, &text).map_err(|e| e.to_string())
        }
    })
    .await
    .map_err(|e| e.to_string())?;

    match &result {
        Ok(()) => log_state.log(&format!("add_sticky_note: 성공 path={} page_index={}", path, page_index)),
        Err(e) => log_state.log(&format!("add_sticky_note: 실패 path={} page_index={} err={}", path, page_index, e)),
    }
    result
}

// y uses the same coordinate system as add_text_annotation — core pulls the
// text of the right-clicked line for the label and places the icon at that
// line's right-hand page edge. On success, returns that label text (so it can
// go straight into a toast, etc). Only changes the in-memory document — see
// add_sticky_note's comment on why there's no save() here.
#[tauri::command]
async fn add_bookmark(path: String, page_index: usize, y: f32, state: AS<'_>) -> Result<String, String> {
    let state = Arc::clone(state.inner());
    let log_state = Arc::clone(&state);
    let meta_all_record = *state.meta_all_record.lock().unwrap();

    let path_for_task = path.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let guard = state.docs.lock().unwrap();
        let doc = guard.get(&path_for_task).ok_or("No document is open")?;
        if meta_all_record {
            let text = doc.line_text_near(page_index, y).map_err(|e| e.to_string())?;
            let width_pt = doc.page_size(page_index).map_err(|e| e.to_string())?.width;
            // Same "icon at the right edge of this line" placement as the
            // real-pdfium path: add_bookmark passes width_pt as the icon's x
            // so add_text_annotation's own clamp pins it to the right edge.
            let (left, bottom) = doc.clamp_mark_bounds(page_index, width_pt, y).map_err(|e| e.to_string())?;
            let pdf_path = std::path::Path::new(&path_for_task);
            let mut data = sidecar::read(pdf_path);
            data.annotations.push(sidecar::SidecarAnnotation {
                id: sidecar::new_id(),
                page_index,
                kind: "bookmark".to_string(),
                text: text.clone(),
                x_pt: left,
                y_pt: bottom,
                created_at: Some(chrono::Utc::now().timestamp()),
            });
            sidecar::write(pdf_path, &data).map_err(|e| e.to_string())?;
            Ok(text)
        } else {
            doc.add_bookmark(page_index, y).map_err(|e| e.to_string())
        }
    })
    .await
    .map_err(|e| e.to_string())?;

    match &result {
        Ok(label) => log_state.log(&format!("add_bookmark: 성공 path={} page_index={} label={:?}", path, page_index, label)),
        Err(e) => log_state.log(&format!("add_bookmark: 실패 path={} page_index={} err={}", path, page_index, e)),
    }
    result
}

// left/bottom/right/top are that page's own PDF coordinates (rotation not
// applied, same system as add_sticky_note) — the raw drag rect, always
// narrowed down to the text lines it actually touches (core's add_highlight
// decides that, falling back to the raw rect if there's no text there).
// Only changes the in-memory document — same buffer-until-Save pattern as
// every other annotation command.
#[tauri::command]
async fn add_highlight(
    path: String, page_index: usize, left: f32, bottom: f32, right: f32, top: f32,
    color: (u8, u8, u8), state: AS<'_>,
) -> Result<(), String> {
    let state = Arc::clone(state.inner());
    let log_state = Arc::clone(&state);
    let meta_all_record = *state.meta_all_record.lock().unwrap();

    let path_for_task = path.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let guard = state.docs.lock().unwrap();
        let doc = guard.get(&path_for_task).ok_or("No document is open")?;
        if meta_all_record {
            // Same per-line narrowing add_highlight itself does, without
            // touching the page at all.
            let found = doc.text_line_rects_in_rect(page_index, (left, bottom, right, top)).map_err(|e| e.to_string())?;
            let rects = if found.is_empty() { vec![(left, bottom, right, top)] } else { found };
            let pdf_path = std::path::Path::new(&path_for_task);
            let mut data = sidecar::read(pdf_path);
            data.marks.push(sidecar::SidecarMark {
                id: sidecar::new_id(),
                page_index,
                kind: "highlight".to_string(),
                rects,
                points: Vec::new(),
                color,
                width_pt: None,
                created_at: Some(chrono::Utc::now().timestamp()),
            });
            sidecar::write(pdf_path, &data).map_err(|e| e.to_string())
        } else {
            doc.add_highlight(page_index, (left, bottom, right, top), color).map_err(|e| e.to_string())
        }
    })
    .await
    .map_err(|e| e.to_string())?;

    match &result {
        Ok(()) => log_state.log(&format!("add_highlight: 성공 path={} page_index={}", path, page_index)),
        Err(e) => log_state.log(&format!("add_highlight: 실패 path={} page_index={} err={}", path, page_index, e)),
    }
    result
}

// The AI panel's "Keep" button: embeds the current conversation (JSON,
// shape owned entirely by the frontend). When readonly_file is true
// (default), this goes to a <file>.meta sidecar instead of the PDF, so the
// buffer-until-Save pattern below only applies to the readonly_file=false
// branch — the sidecar write happens immediately, no Save needed. Needs
// get_mut (not add_highlight's get) because writing an attachment goes
// through pdfium's attachments_mut(), unlike page content objects which
// mutate through an owned PdfPage value.
#[tauri::command]
async fn set_chat_history(path: String, json: String, state: AS<'_>) -> Result<(), String> {
    let state = Arc::clone(state.inner());
    let log_state = Arc::clone(&state);
    let readonly = *state.readonly_file.lock().unwrap();

    let path_for_task = path.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        if readonly {
            let mut data = sidecar::read(std::path::Path::new(&path_for_task));
            data.chat_history = Some(json);
            sidecar::write(std::path::Path::new(&path_for_task), &data).map_err(|e| e.to_string())
        } else {
            let mut guard = state.docs.lock().unwrap();
            let doc = guard.get_mut(&path_for_task).ok_or("No document is open")?;
            doc.set_chat_history(&json).map_err(|e| e.to_string())
        }
    })
    .await
    .map_err(|e| e.to_string())?;

    match &result {
        Ok(()) => log_state.log(&format!("set_chat_history: 성공 path={}", path)),
        Err(e) => log_state.log(&format!("set_chat_history: 실패 path={} err={}", path, e)),
    }
    result
}

// Called when a document opens, so the AI panel can restore whatever
// conversation was previously kept instead of starting empty. None means
// nothing was ever kept, as opposed to an empty conversation.
#[tauri::command]
async fn get_chat_history(path: String, state: AS<'_>) -> Result<Option<String>, String> {
    let state = Arc::clone(state.inner());
    let readonly = *state.readonly_file.lock().unwrap();
    tauri::async_runtime::spawn_blocking(move || {
        if readonly {
            Ok(sidecar::read(std::path::Path::new(&path)).chat_history)
        } else {
            let guard = state.docs.lock().unwrap();
            let doc = guard.get(&path).ok_or("No document is open")?;
            Ok(doc.get_chat_history())
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

// The AI panel's Keep-dialog "Delete" option — wipes any previously kept
// chat history (from the sidecar when readonly_file is true, from the
// in-memory document otherwise). A no-op success if nothing was ever kept.
#[tauri::command]
async fn delete_chat_history(path: String, state: AS<'_>) -> Result<(), String> {
    let state = Arc::clone(state.inner());
    let log_state = Arc::clone(&state);
    let readonly = *state.readonly_file.lock().unwrap();

    let path_for_task = path.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        if readonly {
            let mut data = sidecar::read(std::path::Path::new(&path_for_task));
            data.chat_history = None;
            sidecar::write(std::path::Path::new(&path_for_task), &data).map_err(|e| e.to_string())
        } else {
            let mut guard = state.docs.lock().unwrap();
            let doc = guard.get_mut(&path_for_task).ok_or("No document is open")?;
            doc.delete_chat_history().map_err(|e| e.to_string())
        }
    })
    .await
    .map_err(|e| e.to_string())?;

    match &result {
        Ok(()) => log_state.log(&format!("delete_chat_history: 성공 path={}", path)),
        Err(e) => log_state.log(&format!("delete_chat_history: 실패 path={} err={}", path, e)),
    }
    result
}

// The same Delete option also wipes any saved custom outline — it's meant
// as a general "undo whatever this app has written into this PDF" recovery
// action (e.g. if the document ends up looking corrupted), not just a chat
// history eraser. A no-op success if nothing was ever kept.
#[tauri::command]
async fn delete_custom_outline(path: String, state: AS<'_>) -> Result<(), String> {
    let state = Arc::clone(state.inner());
    let log_state = Arc::clone(&state);
    let readonly = *state.readonly_file.lock().unwrap();

    let path_for_task = path.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        if readonly {
            let mut data = sidecar::read(std::path::Path::new(&path_for_task));
            data.custom_outline = None;
            sidecar::write(std::path::Path::new(&path_for_task), &data).map_err(|e| e.to_string())
        } else {
            let mut guard = state.docs.lock().unwrap();
            let doc = guard.get_mut(&path_for_task).ok_or("No document is open")?;
            doc.delete_custom_outline().map_err(|e| e.to_string())
        }
    })
    .await
    .map_err(|e| e.to_string())?;

    match &result {
        Ok(()) => log_state.log(&format!("delete_custom_outline: 성공 path={}", path)),
        Err(e) => log_state.log(&format!("delete_custom_outline: 실패 path={} err={}", path, e)),
    }
    result
}

// points are already in that page's own PDF coordinates (same system as
// add_highlight's rect) — the frontend samples and converts the drag's
// mousemove points before sending them. Only changes the in-memory
// document — same buffer-until-Save pattern as every other annotation
// command.
#[tauri::command]
async fn add_drawing(
    path: String, page_index: usize, points: Vec<(f32, f32)>,
    color: (u8, u8, u8), width_pt: f32, state: AS<'_>,
) -> Result<(), String> {
    let state = Arc::clone(state.inner());
    let log_state = Arc::clone(&state);
    let meta_all_record = *state.meta_all_record.lock().unwrap();

    let path_for_task = path.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        if meta_all_record {
            // Same length check core::Document::add_drawing itself makes —
            // no need to touch the page at all, a stroke is pure geometry.
            if points.len() < 2 {
                return Err("Not enough points to draw".to_string());
            }
            let pdf_path = std::path::Path::new(&path_for_task);
            let mut data = sidecar::read(pdf_path);
            data.marks.push(sidecar::SidecarMark {
                id: sidecar::new_id(),
                page_index,
                kind: "drawing".to_string(),
                rects: Vec::new(),
                points,
                color,
                width_pt: Some(width_pt),
                created_at: Some(chrono::Utc::now().timestamp()),
            });
            sidecar::write(pdf_path, &data).map_err(|e| e.to_string())
        } else {
            let guard = state.docs.lock().unwrap();
            let doc = guard.get(&path_for_task).ok_or("No document is open")?;
            doc.add_drawing(page_index, &points, color, width_pt).map_err(|e| e.to_string())
        }
    })
    .await
    .map_err(|e| e.to_string())?;

    match &result {
        Ok(()) => log_state.log(&format!("add_drawing: 성공 path={} page_index={}", path, page_index)),
        Err(e) => log_state.log(&format!("add_drawing: 실패 path={} page_index={} err={}", path, page_index, e)),
    }
    result
}

// Edit mode's dashed-outline overlay fetches this per visible page — purely
// reads the in-memory registry core's add_highlight built up, no pdfium work.
#[tauri::command]
async fn list_highlights(path: String, page_index: usize, state: AS<'_>) -> Result<Vec<HighlightInfo>, String> {
    let state = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let guard = state.docs.lock().unwrap();
        let doc = guard.get(&path).ok_or("No document is open")?;
        let mut list = doc.list_highlights(page_index);
        // Sidecar-backed marks (meta_all_record) are always merged in after
        // the legacy ones, regardless of the flag's current value — it only
        // ever controls where a *new* highlight/stroke is written, not which
        // existing ones are visible. highlight_index continuing from the
        // legacy count keeps the same "position in this call's own list, not
        // a stable id" contract delete_highlight already relies on.
        let sidecar_data = sidecar::read(std::path::Path::new(&path));
        for mark in sidecar_data.marks.iter().filter(|m| m.page_index == page_index) {
            let (left_pt, bottom_pt, right_pt, top_pt) = mark.bounds();
            let highlight_index = list.len();
            list.push(HighlightInfo { page_index, highlight_index, left_pt, bottom_pt, right_pt, top_pt, color: Some(mark.color) });
        }
        Ok(list)
    })
    .await
    .map_err(|e| e.to_string())?
}

// highlight_index must be from the same list_highlights call the frontend is
// currently showing — always refetch after this succeeds rather than
// reusing stale indices, since every later highlight on that page shifts
// down by one. Only changes the in-memory document.
#[tauri::command]
async fn delete_highlight(path: String, page_index: usize, highlight_index: usize, state: AS<'_>) -> Result<(), String> {
    let state = Arc::clone(state.inner());
    let log_state = Arc::clone(&state);

    let path_for_task = path.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let guard = state.docs.lock().unwrap();
        let doc = guard.get(&path_for_task).ok_or("No document is open")?;
        // highlight_index addresses the same merged legacy-then-sidecar list
        // list_highlights just returned — resolve which half it falls in the
        // same way, by recomputing the legacy count.
        let legacy_count = doc.list_highlights(page_index).len();
        if highlight_index < legacy_count {
            doc.delete_highlight(page_index, highlight_index).map_err(|e| e.to_string())
        } else {
            let pdf_path = std::path::Path::new(&path_for_task);
            let mut data = sidecar::read(pdf_path);
            let target = highlight_index - legacy_count;
            let real_index = data
                .marks
                .iter()
                .enumerate()
                .filter(|(_, m)| m.page_index == page_index)
                .nth(target)
                .map(|(i, _)| i)
                .ok_or_else(|| "No highlight at that index".to_string())?;
            data.marks.remove(real_index);
            sidecar::write(pdf_path, &data).map_err(|e| e.to_string())
        }
    })
    .await
    .map_err(|e| e.to_string())?;

    match &result {
        Ok(()) => log_state.log(&format!("delete_highlight: 성공 path={} page_index={} highlight_index={}", path, page_index, highlight_index)),
        Err(e) => log_state.log(&format!("delete_highlight: 실패 path={} page_index={} highlight_index={} err={}", path, page_index, highlight_index, e)),
    }
    result
}

// Erase mode's fallback for a click that didn't land on a tracked
// highlight/drawing outline — x/y are that page's own PDF coordinates (same
// system as add_highlight's rect). Returns false (not an error) when
// nothing was under the point, so the frontend knows not to bother
// refreshing anything. Only changes the in-memory document.
#[tauri::command]
async fn delete_object_at(path: String, page_index: usize, x: f32, y: f32, state: AS<'_>) -> Result<bool, String> {
    let state = Arc::clone(state.inner());
    let log_state = Arc::clone(&state);

    let path_for_task = path.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let hit = {
            let guard = state.docs.lock().unwrap();
            let doc = guard.get(&path_for_task).ok_or("No document is open")?;
            doc.delete_object_at(page_index, x, y).map_err(|e| e.to_string())?
        };
        if hit {
            return Ok(true);
        }
        // Not a legacy hit — fall back to a sidecar-backed mark on this page,
        // same tolerance core::Document::delete_object_at uses, topmost
        // (most recently added) first.
        const CLICK_TOLERANCE_PT: f32 = 3.0;
        let pdf_path = std::path::Path::new(&path_for_task);
        let mut data = sidecar::read(pdf_path);
        let hit_index = data
            .marks
            .iter()
            .enumerate()
            .rev()
            .find(|(_, m)| {
                m.page_index == page_index
                    && match m.kind.as_str() {
                        "highlight" => m.rects.iter().any(|&(l, b, r, t)| {
                            x >= l - CLICK_TOLERANCE_PT && x <= r + CLICK_TOLERANCE_PT && y >= b - CLICK_TOLERANCE_PT && y <= t + CLICK_TOLERANCE_PT
                        }),
                        "drawing" => sidecar::point_near_polyline(x, y, &m.points, CLICK_TOLERANCE_PT),
                        _ => false,
                    }
            })
            .map(|(i, _)| i);
        match hit_index {
            Some(i) => {
                data.marks.remove(i);
                sidecar::write(pdf_path, &data).map_err(|e| e.to_string())?;
                Ok(true)
            }
            None => Ok(false),
        }
    })
    .await
    .map_err(|e| e.to_string())?;

    match &result {
        Ok(hit) => log_state.log(&format!("delete_object_at: 성공 path={} page_index={} hit={}", path, page_index, hit)),
        Err(e) => log_state.log(&format!("delete_object_at: 실패 path={} page_index={} err={}", path, page_index, e)),
    }
    result
}

// Full detail (not just a bbox, unlike HighlightInfo) of a sidecar-backed
// highlight/stroke on one page — this is the only thing a legacy, real-PDF
// highlight/stroke doesn't need: pdfium already baked its appearance into
// the page bitmap, so render_page_png shows it with no extra data required.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct MetaMarkInfo {
    page_index: usize,
    kind: String,
    rects: Vec<(f32, f32, f32, f32)>,
    points: Vec<(f32, f32)>,
    color: (u8, u8, u8),
    width_pt: Option<f32>,
}

// Fetched unconditionally (not just in edit/erase mode, unlike
// list_highlights) by the viewer's normal render path, so a sidecar-backed
// highlight/stroke actually shows up on screen in plain viewing too.
#[tauri::command]
async fn list_meta_marks(path: String, page_index: usize) -> Result<Vec<MetaMarkInfo>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let data = sidecar::read(std::path::Path::new(&path));
        Ok(data
            .marks
            .into_iter()
            .filter(|m| m.page_index == page_index)
            .map(|m| MetaMarkInfo { page_index: m.page_index, kind: m.kind, rects: m.rects, points: m.points, color: m.color, width_pt: m.width_pt })
            .collect())
    })
    .await
    .map_err(|e| e.to_string())?
}

// Every text line's rect on that page, in its own PDF coordinates — the
// frontend caches this per page while in highlight mode to show an I-beam
// cursor over real text, without a round-trip on every mouse move.
#[tauri::command]
async fn get_text_rects(path: String, page_index: usize, state: AS<'_>) -> Result<Vec<(f32, f32, f32, f32)>, String> {
    let state = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let guard = state.docs.lock().unwrap();
        let doc = guard.get(&path).ok_or("No document is open")?;
        doc.text_line_rects_on_page(page_index).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

// Used by the sticky-note/bookmark list panels — both are Text annotations,
// told apart by `kind` (see core's "[!mark]" prefix handling).
#[tauri::command]
async fn list_annotations(path: String, state: AS<'_>) -> Result<Vec<AnnotationInfo>, String> {
    let state = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let guard = state.docs.lock().unwrap();
        let doc = guard.get(&path).ok_or("No document is open")?;
        let mut list = doc.list_annotations();
        // Sidecar-backed annotations (meta_all_record) are always merged in
        // after that page's legacy ones, regardless of the flag's current
        // value — same policy as list_highlights. annotation_index per page
        // continues from that page's own legacy count, in the sidecar's own
        // stored (insertion) order.
        let mut legacy_counts: HashMap<usize, usize> = HashMap::new();
        for a in &list {
            *legacy_counts.entry(a.page_index).or_insert(0) += 1;
        }
        let sidecar_data = sidecar::read(std::path::Path::new(&path));
        for ann in &sidecar_data.annotations {
            let count = legacy_counts.entry(ann.page_index).or_insert(0);
            list.push(AnnotationInfo {
                page_index: ann.page_index,
                annotation_index: *count,
                kind: ann.kind.clone(),
                text: ann.text.clone(),
                x_pt: ann.x_pt,
                y_pt: ann.y_pt,
                created_at: ann.created_at,
            });
            *count += 1;
        }
        Ok(list)
    })
    .await
    .map_err(|e| e.to_string())?
}

// Called when the panel's [Delete] is clicked — annotation_index must be the
// same index list_annotations assigned it within that page. Only changes the
// in-memory document — see add_sticky_note's comment on why there's no save() here.
#[tauri::command]
async fn delete_annotation(path: String, page_index: usize, annotation_index: usize, state: AS<'_>) -> Result<(), String> {
    let state = Arc::clone(state.inner());
    let log_state = Arc::clone(&state);

    let path_for_task = path.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let guard = state.docs.lock().unwrap();
        let doc = guard.get(&path_for_task).ok_or("No document is open")?;
        // annotation_index addresses the same merged legacy-then-sidecar
        // list list_annotations just returned for this page — resolve which
        // half it falls in the same way, by recomputing that page's legacy count.
        let legacy_count = doc.list_annotations().into_iter().filter(|a| a.page_index == page_index).count();
        if annotation_index < legacy_count {
            doc.delete_annotation(page_index, annotation_index).map_err(|e| e.to_string())
        } else {
            let pdf_path = std::path::Path::new(&path_for_task);
            let mut data = sidecar::read(pdf_path);
            let target = annotation_index - legacy_count;
            let real_index = data
                .annotations
                .iter()
                .enumerate()
                .filter(|(_, a)| a.page_index == page_index)
                .nth(target)
                .map(|(i, _)| i)
                .ok_or_else(|| "No annotation at that index".to_string())?;
            data.annotations.remove(real_index);
            sidecar::write(pdf_path, &data).map_err(|e| e.to_string())
        }
    })
    .await
    .map_err(|e| e.to_string())?;

    match &result {
        Ok(()) => log_state.log(&format!("delete_annotation: 성공 path={} page_index={} annotation_index={}", path, page_index, annotation_index)),
        Err(e) => log_state.log(&format!("delete_annotation: 실패 path={} page_index={} annotation_index={} err={}", path, page_index, annotation_index, e)),
    }
    result
}

// Called on double-clicking a mark/note icon — kind must match what
// list_annotations reported so a bookmark's "[!mark]" prefix survives the
// edit. Only changes the in-memory document — see add_sticky_note's comment
// on why there's no save() here.
#[tauri::command]
async fn update_annotation(path: String, page_index: usize, annotation_index: usize, kind: String, text: String, state: AS<'_>) -> Result<(), String> {
    let state = Arc::clone(state.inner());
    let log_state = Arc::clone(&state);

    let path_for_task = path.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let guard = state.docs.lock().unwrap();
        let doc = guard.get(&path_for_task).ok_or("No document is open")?;
        let legacy_count = doc.list_annotations().into_iter().filter(|a| a.page_index == page_index).count();
        if annotation_index < legacy_count {
            doc.update_annotation(page_index, annotation_index, &kind, &text).map_err(|e| e.to_string())
        } else {
            let pdf_path = std::path::Path::new(&path_for_task);
            let mut data = sidecar::read(pdf_path);
            let target = annotation_index - legacy_count;
            let real_index = data
                .annotations
                .iter()
                .enumerate()
                .filter(|(_, a)| a.page_index == page_index)
                .nth(target)
                .map(|(i, _)| i)
                .ok_or_else(|| "No annotation at that index".to_string())?;
            data.annotations[real_index].kind = kind;
            data.annotations[real_index].text = text;
            sidecar::write(pdf_path, &data).map_err(|e| e.to_string())
        }
    })
    .await
    .map_err(|e| e.to_string())?;

    match &result {
        Ok(()) => log_state.log(&format!("update_annotation: 성공 path={} page_index={} annotation_index={}", path, page_index, annotation_index)),
        Err(e) => log_state.log(&format!("update_annotation: 실패 path={} page_index={} annotation_index={} err={}", path, page_index, annotation_index, e)),
    }
    result
}

// Without dest (plain Save), writes back to the original path; with dest
// (Save As), writes to that path instead — either way it exports the
// in-memory document as-is (including annotation changes).
#[tauri::command]
async fn save_pdf(path: String, dest: Option<String>, state: AS<'_>) -> Result<(), String> {
    let state = Arc::clone(state.inner());
    let log_state = Arc::clone(&state);
    let dest_path = dest.unwrap_or_else(|| path.clone());

    let path_for_task = path.clone();
    let dest_for_task = dest_path.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let guard = state.docs.lock().unwrap();
        let doc = guard.get(&path_for_task).ok_or("No document is open")?;
        doc.save(std::path::Path::new(&dest_for_task)).map_err(|e| e.to_string())?;
        // Diagnostic only, doesn't fail the save: pdfium's full-rewrite save
        // can silently corrupt a page while leaving the page count correct
        // (see the commit this line was added in) — reopen what was just
        // written so a repeat of that leaves evidence in the log.
        let unloadable = Document::open(std::path::Path::new(&dest_for_task))
            .ok()
            .and_then(|d| d.find_unloadable_page());
        Ok(unloadable)
    })
    .await
    .map_err(|e| e.to_string())?;

    match &result {
        Ok(None) => log_state.log(&format!("save_pdf: 성공 path={} dest={}", path, dest_path)),
        Ok(Some(bad_page)) => log_state.log(&format!(
            "save_pdf: 경고 path={} dest={} 저장은 성공했지만 page_index={} 부터 로드 실패 (파일 손상 의심)",
            path, dest_path, bad_page
        )),
        Err(e) => log_state.log(&format!("save_pdf: 실패 path={} dest={} err={}", path, dest_path, e)),
    }
    result.map(|_| ())
}

// Writes a rendered page PNG to disk for "Save Image As..." (the item that
// used to live in WebView2's native image right-click menu) — the frontend
// already has the base64 on hand, so there's no need to go back through pdfium.
#[tauri::command]
fn save_page_image(base64_png: String, dest: String, state: AS<'_>) -> Result<(), String> {
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(base64_png.as_bytes())
        .map_err(|e| e.to_string())?;
    std::fs::write(&dest, &bytes).map_err(|e| e.to_string())?;
    state.log(&format!("save_page_image: 성공 dest={}", dest));
    Ok(())
}

// scope="current" searches just path; scope="all" sweeps every open document
// and groups by document — either way the frontend only has to handle one
// shape: Vec<DocumentSearchResult> (0..N documents).
#[tauri::command]
async fn search_pdf(
    scope: String,
    path: Option<String>,
    query: String,
    match_case: bool,
    whole_word: bool,
    use_regex: bool,
    state: AS<'_>,
) -> Result<Vec<DocumentSearchResult>, String> {
    let state = Arc::clone(state.inner());
    let log_state = Arc::clone(&state);
    log_state.log(&format!("search_pdf: 요청 query={:?} scope={}", query, scope));
    let started = Instant::now();

    let query_for_task = query.clone();
    let result: Result<Vec<DocumentSearchResult>, String> = tauri::async_runtime::spawn_blocking(move || {
        let guard = state.docs.lock().unwrap();
        if scope == "current" {
            let target = path.ok_or("No document is open")?;
            let doc = guard.get(&target).ok_or("No document is open")?;
            let matches = doc.search_text(&query_for_task, match_case, whole_word, use_regex)
                .map_err(|e| e.to_string())?;
            Ok(if matches.is_empty() { vec![] } else { vec![DocumentSearchResult { path: target, matches }] })
        } else {
            let mut results = Vec::new();
            for (doc_path, doc) in guard.iter() {
                let matches = doc.search_text(&query_for_task, match_case, whole_word, use_regex)
                    .map_err(|e| e.to_string())?;
                if !matches.is_empty() {
                    results.push(DocumentSearchResult { path: doc_path.clone(), matches });
                }
            }
            results.sort_by(|a, b| a.path.cmp(&b.path));
            Ok(results)
        }
    })
    .await
    .map_err(|e| e.to_string())?;

    let elapsed_ms = started.elapsed().as_millis();
    match &result {
        Ok(results) => log_state.log(&format!(
            "search_pdf: 성공 query={:?} docs={} elapsed_ms={}",
            query, results.len(), elapsed_ms
        )),
        Err(e) => log_state.log(&format!("search_pdf: 실패 query={:?} err={} elapsed_ms={}", query, e, elapsed_ms)),
    }
    result
}

// Keeps a single question from sending an enormous prompt (cost/latency) —
// cut at a UTF-8 char boundary so multi-byte text never panics truncate().
const AI_TEXT_CAP: usize = 20_000;

fn truncate_at_char_boundary(s: &mut String, max_bytes: usize) {
    if s.len() <= max_bytes {
        return;
    }
    let mut idx = max_bytes;
    while idx > 0 && !s.is_char_boundary(idx) {
        idx -= 1;
    }
    s.truncate(idx);
}

// Shared by ask_ai and generate_outline. with_page_markers inserts a
// "[page N]" (1-based) line before each page's text so a prompt can ask the
// AI to reference real page numbers (needed for the outline feature);
// ask_ai doesn't need them, but including them there too costs nothing and
// keeps both features on one extraction path.
fn extract_document_text(doc: &Document, with_page_markers: bool) -> String {
    let mut text = String::new();
    for i in 0..doc.page_count() {
        if text.len() >= AI_TEXT_CAP {
            break;
        }
        if let Ok(page_text) = doc.extract_text(i) {
            if !text.is_empty() {
                text.push('\n');
            }
            if with_page_markers {
                text.push_str(&format!("[page {}]\n", i + 1));
            }
            text.push_str(&page_text);
        }
    }
    truncate_at_char_boundary(&mut text, AI_TEXT_CAP);
    text
}

// The fixed instruction sent to the AI connector in place of a user
// question when generating an outline — asks for exactly the raw-text
// format the AI panel's Outline editor displays and saves verbatim, so
// there's no JSON parsing/schema to keep in sync between the AI's output,
// the editable dialog, and what gets stored in the PDF attachment.
const OUTLINE_PROMPT: &str = "Read this document (page markers like \"[page 3]\" show where each page starts) and produce a table of contents for it. Reply with ONLY plain lines, no commentary, no markdown, no code fences. Each line must be exactly: <level><TAB><page><TAB><title> — level is 1 for a top-level heading, 2 for a subheading under it, etc.; page is the 1-based page number (from the [page N] markers) where that heading first appears; title is a short heading text. One line per heading, in document order.";

// Fire-and-forget like media's youtube_download: returns immediately, and
// the background task streams the answer back via ai:chunk/ai:done/ai:error
// events, since asking an external process can take several seconds.
// request_id is generated by the frontend per ask() call and echoed back in
// every ai:chunk/ai:done/ai:error payload — switching tabs mid-request
// doesn't cancel the still-running task here, so the frontend needs this to
// tell a stale request's trailing events apart from the current one and
// ignore them instead of merging them into a different document's turn.
#[tauri::command]
fn ask_ai(path: String, question: String, request_id: String, app: tauri::AppHandle, state: AS<'_>) {
    let state = Arc::clone(state.inner());
    let log_state = Arc::clone(&state);
    let app_err_early = app.clone();
    let app_chunk = app.clone();
    let app_done = app.clone();
    let app_error = app.clone();
    let request_id_early = request_id.clone();
    let request_id_chunk = request_id.clone();
    let request_id_done = request_id.clone();
    let request_id_error = request_id.clone();

    tauri::async_runtime::spawn(async move {
        let path_for_task = path.clone();
        let state_for_extract = Arc::clone(&state);
        let text_result: Result<String, String> = tauri::async_runtime::spawn_blocking(move || {
            let guard = state_for_extract.docs.lock().unwrap();
            let doc = guard.get(&path_for_task).ok_or("No document is open")?;
            Ok(extract_document_text(doc, false))
        })
        .await
        .map_err(|e| e.to_string())
        .and_then(|r| r);

        let text = match text_result {
            Ok(t) => t,
            Err(e) => {
                log_state.log(&format!("ask_ai: 실패 path={} err={}", path, e));
                let _ = app_err_early.emit("ai:error", serde_json::json!({ "message": e, "requestId": request_id_early }));
                return;
            }
        };

        let executor = state.ai_executor.lock().unwrap().clone();
        let source = state.ai_source.lock().unwrap().clone();
        log_state.log(&format!("ask_ai: 요청 path={} question={:?}", path, question));
        let started = Instant::now();
        let path_for_done = path.clone();
        let path_for_error = path.clone();
        let log_done = Arc::clone(&log_state);
        let log_error = Arc::clone(&log_state);

        ai::ask(
            &executor,
            &source,
            &text,
            &question,
            move |delta| { let _ = app_chunk.emit("ai:chunk", serde_json::json!({ "delta": delta, "requestId": request_id_chunk })); },
            move || {
                log_done.log(&format!("ask_ai: 성공 path={} elapsed_ms={}", path_for_done, started.elapsed().as_millis()));
                let _ = app_done.emit("ai:done", serde_json::json!({ "requestId": request_id_done }));
            },
            move |msg| {
                log_error.log(&format!("ask_ai: 실패 path={} err={}", path_for_error, msg));
                let _ = app_error.emit("ai:error", serde_json::json!({ "message": msg, "requestId": request_id_error }));
            },
        )
        .await;
    });
}

// Same fire-and-forget/streaming shape as ask_ai, but with a fixed prompt
// (OUTLINE_PROMPT) instead of a user question, page markers included in the
// extracted text, and its own event names (outline:* instead of ai:*) so the
// AI panel's regular chat turns and its separate Outline editor dialog never
// cross wires even if both happen to be in flight at once.
#[tauri::command]
fn generate_outline(path: String, request_id: String, app: tauri::AppHandle, state: AS<'_>) {
    let state = Arc::clone(state.inner());
    let log_state = Arc::clone(&state);
    let app_err_early = app.clone();
    let app_chunk = app.clone();
    let app_done = app.clone();
    let app_error = app.clone();
    let request_id_early = request_id.clone();
    let request_id_chunk = request_id.clone();
    let request_id_done = request_id.clone();
    let request_id_error = request_id.clone();

    tauri::async_runtime::spawn(async move {
        let path_for_task = path.clone();
        let state_for_extract = Arc::clone(&state);
        let text_result: Result<String, String> = tauri::async_runtime::spawn_blocking(move || {
            let guard = state_for_extract.docs.lock().unwrap();
            let doc = guard.get(&path_for_task).ok_or("No document is open")?;
            Ok(extract_document_text(doc, true))
        })
        .await
        .map_err(|e| e.to_string())
        .and_then(|r| r);

        let text = match text_result {
            Ok(t) => t,
            Err(e) => {
                log_state.log(&format!("generate_outline: 실패 path={} err={}", path, e));
                let _ = app_err_early.emit("outline:error", serde_json::json!({ "message": e, "requestId": request_id_early }));
                return;
            }
        };

        let executor = state.ai_executor.lock().unwrap().clone();
        let source = state.ai_source.lock().unwrap().clone();
        log_state.log(&format!("generate_outline: 요청 path={}", path));
        let started = Instant::now();
        let path_for_done = path.clone();
        let path_for_error = path.clone();
        let log_done = Arc::clone(&log_state);
        let log_error = Arc::clone(&log_state);

        ai::ask(
            &executor,
            &source,
            &text,
            OUTLINE_PROMPT,
            move |delta| { let _ = app_chunk.emit("outline:chunk", serde_json::json!({ "delta": delta, "requestId": request_id_chunk })); },
            move || {
                log_done.log(&format!("generate_outline: 성공 path={} elapsed_ms={}", path_for_done, started.elapsed().as_millis()));
                let _ = app_done.emit("outline:done", serde_json::json!({ "requestId": request_id_done }));
            },
            move |msg| {
                log_error.log(&format!("generate_outline: 실패 path={} err={}", path_for_error, msg));
                let _ = app_error.emit("outline:error", serde_json::json!({ "message": msg, "requestId": request_id_error }));
            },
        )
        .await;
    });
}

// Called when a document opens, so the AI panel's OUTLINE button can tell
// whether this document already has a saved custom outline (and show its
// "by AI" state) instead of generating a fresh one every time.
#[tauri::command]
async fn get_custom_outline(path: String, state: AS<'_>) -> Result<Option<String>, String> {
    let state = Arc::clone(state.inner());
    let readonly = *state.readonly_file.lock().unwrap();
    tauri::async_runtime::spawn_blocking(move || {
        if readonly {
            Ok(sidecar::read(std::path::Path::new(&path)).custom_outline)
        } else {
            let guard = state.docs.lock().unwrap();
            let doc = guard.get(&path).ok_or("No document is open")?;
            Ok(doc.get_custom_outline())
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

// The AI panel's Outline editor's Save button — same buffer-until-Save
// pattern as set_chat_history.
#[tauri::command]
async fn set_custom_outline(path: String, raw: String, state: AS<'_>) -> Result<(), String> {
    let state = Arc::clone(state.inner());
    let log_state = Arc::clone(&state);
    let readonly = *state.readonly_file.lock().unwrap();

    let path_for_task = path.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        if readonly {
            let mut data = sidecar::read(std::path::Path::new(&path_for_task));
            data.custom_outline = Some(raw);
            sidecar::write(std::path::Path::new(&path_for_task), &data).map_err(|e| e.to_string())
        } else {
            let mut guard = state.docs.lock().unwrap();
            let doc = guard.get_mut(&path_for_task).ok_or("No document is open")?;
            doc.set_custom_outline(&raw).map_err(|e| e.to_string())
        }
    })
    .await
    .map_err(|e| e.to_string())?;

    match &result {
        Ok(()) => log_state.log(&format!("set_custom_outline: 성공 path={}", path)),
        Err(e) => log_state.log(&format!("set_custom_outline: 실패 path={} err={}", path, e)),
    }
    result
}

// Receiver path for testing the scenario where an external Notepad++/SciTE-style
// program sends SCI_SETTEXT (2181) straight over SendMessage at a Scintilla
// control. SCI_SETTEXT is normally an in-process message, so its lParam pointer
// is only valid in the sending process's address space — if the sender is a
// separate exe, that pointer can be invalid in our process, and CStr::from_ptr
// may simply crash (which is itself the diagnostic: "a separate process can't use this").
#[cfg(windows)]
const SCI_SETTEXT: u32 = 2181;
#[cfg(windows)]
const EXTERNAL_OPEN_SUBCLASS_ID: usize = 1;

#[cfg(windows)]
unsafe extern "system" fn external_open_subclass_proc(
    hwnd: HWND,
    umsg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    _uidsubclass: usize,
    dwrefdata: usize,
) -> LRESULT {
    if umsg == SCI_SETTEXT {
        let app = unsafe { &*(dwrefdata as *const tauri::AppHandle) };
        let text = unsafe { std::ffi::CStr::from_ptr(lparam.0 as *const i8) }.to_string_lossy().into_owned();
        if let Some(state) = app.try_state::<Arc<AppState>>() {
            let preview: String = text.chars().take(200).collect();
            state.log(&format!("sci_settext 수신: len={} preview={:?}", text.len(), preview));
        }
        if text.to_lowercase().ends_with(".pdf") {
            app.emit("menu-open-path", text).ok();
        }
        return LRESULT(0);
    }
    unsafe { DefSubclassProc(hwnd, umsg, wparam, lparam) }
}

// Test-automation control server, 127.0.0.1-only on its own port (61810 —
// distinct from bulletin's subnet-wide 61799). The pdf-test agent's toolset
// has no UI-automation (click/drag) capability, so it can't drive the app
// the way a human would; this lets it instead trigger a named action
// through POST /test-action, which goes through the *same* handler a real
// click uses (see src-ui/test_action.ts's useTestAction — components
// register for an id and call their own real onClick logic, nothing
// separate is simulated), then take its own screenshot to verify the
// result actually changed on screen.
async fn run_test_control(state: Arc<AppState>, app: tauri::AppHandle) {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    let listener = match TcpListener::bind("127.0.0.1:61810").await {
        Ok(l) => l,
        Err(e) => { state.log(&format!("test-control: bind error: {}", e)); return; }
    };
    state.log("test-control: listening on 127.0.0.1:61810");

    loop {
        let (mut stream, _) = match listener.accept().await {
            Ok(pair) => pair,
            Err(e) => { state.log(&format!("test-control: accept error: {}", e)); continue; }
        };
        let app = app.clone();
        let state = state.clone();
        tokio::spawn(async move {
            // A single read() isn't guaranteed to land the whole request in
            // one call (some HTTP clients, e.g. PowerShell's Invoke-RestMethod,
            // send headers and body as separate TCP writes) — read until the
            // header terminator shows up, then read exactly Content-Length
            // more bytes for the body instead of assuming it already arrived.
            let mut buf: Vec<u8> = Vec::with_capacity(4096);
            let mut chunk = [0u8; 4096];
            let header_end = loop {
                if let Some(pos) = find_double_crlf(&buf) {
                    break pos;
                }
                if buf.len() > 64 * 1024 {
                    return; // guard against a runaway/garbage client
                }
                match stream.read(&mut chunk).await {
                    Ok(0) | Err(_) => return,
                    Ok(n) => buf.extend_from_slice(&chunk[..n]),
                }
            };
            let header_text = String::from_utf8_lossy(&buf[..header_end]).into_owned();
            let mut header_lines = header_text.lines();
            let first_line = header_lines.next().unwrap_or("");
            let parts: Vec<&str> = first_line.splitn(3, ' ').collect();
            if parts.len() < 2 {
                return;
            }
            let (method, path) = (parts[0].to_string(), parts[1].to_string());
            let content_length: usize = header_lines
                .find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").map(|v| v.trim().to_string()))
                .and_then(|v| v.parse().ok())
                .unwrap_or(0);

            let body_start = header_end + 4;
            while buf.len() < body_start + content_length {
                match stream.read(&mut chunk).await {
                    Ok(0) | Err(_) => break,
                    Ok(n) => buf.extend_from_slice(&chunk[..n]),
                }
            }
            let body = (content_length > 0 && buf.len() >= body_start + content_length)
                .then(|| String::from_utf8_lossy(&buf[body_start..body_start + content_length]).into_owned());

            let resp = match (method.as_str(), path.as_str()) {
                ("GET", "/status") => test_control_json(200, "{\"ok\":true}"),
                ("POST", "/test-action") => {
                    let id = body
                        .as_deref()
                        .and_then(|b| serde_json::from_str::<serde_json::Value>(b).ok())
                        .and_then(|v| v.get("id").and_then(|s| s.as_str()).map(|s| s.to_string()));
                    match id {
                        Some(id) => {
                            state.log(&format!("test-control: test-action id={}", id));
                            let _ = app.emit("test-action", id);
                            test_control_json(200, "{\"ok\":true}")
                        }
                        None => test_control_json(400, "{\"error\":\"missing id\"}"),
                    }
                }
                _ => test_control_json(404, "{\"error\":\"not found\"}"),
            };
            let _ = stream.write_all(&resp).await;
        });
    }
}

fn find_double_crlf(buf: &[u8]) -> Option<usize> {
    buf.windows(4).position(|w| w == b"\r\n\r\n")
}

fn test_control_json(status: u16, body: &str) -> Vec<u8> {
    let reason = if status == 200 { "OK" } else { "Error" };
    format!(
        "HTTP/1.1 {} {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{}",
        status, reason, body.len(), body
    ).into_bytes()
}

pub fn run() {
    let app_dir = system::app_dir();
    let log_path = system::log_path(&app_dir);
    session::migrate(&app_dir);
    let session_path = session::path(&app_dir);
    let loaded_session = session::load_or_init(&session_path);

    // First run (no ai_source saved yet) points at the bundled Claude
    // connector script next to the exe — still fully user-editable from
    // Settings afterward, e.g. to point at a company's own script.
    let default_ai_source = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|p| p.to_path_buf()))
        .map(|dir| dir.join("ai_connector").join("claude_connector.py").display().to_string())
        .unwrap_or_default();

    system::log(&log_path, "*************** family_pdf starting ***************");
    system::log(&log_path, &format!("build: {}", env!("GIT_DESCRIBE")));

    {
        let lp = log_path.clone();
        std::panic::set_hook(Box::new(move |info| {
            system::log(&lp, &format!("PANIC: {}", info));
        }));
    }

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.set_focus();
            }
        }))
        .manage(Arc::new(AppState {
            docs: Mutex::new(HashMap::new()),
            log_path: log_path.clone(),
            session_path: session_path.clone(),
            open_files: Mutex::new(loaded_session.open_files.clone()),
            active_file: Mutex::new(loaded_session.active_file.clone()),
            mark_display: Mutex::new(loaded_session.mark_display.clone().unwrap_or_else(|| "icon".to_string())),
            closing_confirmed: Mutex::new(false),
            notes_sort: Mutex::new(loaded_session.notes_sort.clone().unwrap_or_else(|| "page".to_string())),
            bookmarks_sort: Mutex::new(loaded_session.bookmarks_sort.clone().unwrap_or_else(|| "page".to_string())),
            last_open_dir: Mutex::new(loaded_session.last_open_dir.clone()),
            activity_bar: Mutex::new(loaded_session.activity_bar.clone()),
            ai_executor: Mutex::new(loaded_session.ai_executor.clone().unwrap_or_else(|| "python".to_string())),
            ai_source: Mutex::new(loaded_session.ai_source.clone().unwrap_or(default_ai_source)),
            sidebar_visible: Mutex::new(loaded_session.sidebar_visible.unwrap_or(true)),
            ai_panel_open: Mutex::new(loaded_session.ai_panel_open.unwrap_or(false)),
            readonly_file: Mutex::new(loaded_session.readonly_file.unwrap_or(true)),
            meta_all_record: Mutex::new(loaded_session.meta_all_record.unwrap_or(true)),
        }))
        .invoke_handler(tauri::generate_handler![
            open_pdf, render_page, get_page_size, get_outline, search_pdf, close_pdf, print_pdf, add_sticky_note, save_pdf, save_page_image,
            take_startup_state, set_session_tabs, add_bookmark, list_annotations, delete_annotation, update_annotation, set_mark_display, confirm_close,
            set_annotation_sort, set_last_open_dir, set_activity_bar, add_highlight, get_text_rects,
            list_highlights, delete_highlight, add_drawing, delete_object_at, list_meta_marks, set_ai_executor, set_ai_source, ask_ai,
            set_chat_history, get_chat_history, delete_chat_history, set_sidebar_visible, set_ai_panel_open,
            generate_outline, get_custom_outline, set_custom_outline, delete_custom_outline,
        ])
        .setup(move |app| {
            let main_window = tauri::WebviewWindowBuilder::new(app, "main", tauri::WebviewUrl::default())
                .title("Family PDF")
                .inner_size(1100.0, 760.0)
                .visible(true)
                .data_directory(get_webview_dir())
                .build()?;

            #[cfg(windows)]
            {
                if let Ok(hwnd) = main_window.hwnd() {
                    let handle_ptr = Box::into_raw(Box::new(app.handle().clone())) as usize;
                    unsafe {
                        let _ = SetWindowSubclass(hwnd, Some(external_open_subclass_proc), EXTERNAL_OPEN_SUBCLASS_ID, handle_ptr);
                    }
                }
            }

            // Writes the open tabs (order and active tab) and other session
            // state to session.toml at close time so the next launch can
            // restore them.
            let session_path_for_close = session_path.clone();
            let window_for_close = main_window.clone();
            main_window.on_window_event(move |event| {
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    let app_state_check = window_for_close.app_handle().try_state::<Arc<AppState>>();
                    let confirmed = app_state_check.as_ref().map(|s| *s.closing_confirmed.lock().unwrap()).unwrap_or(true);
                    if !confirmed {
                        // Let the frontend check for unsaved changes (and prompt if
                        // there are any) before the window actually closes —
                        // confirm_close flips closing_confirmed and re-requests the
                        // close once that's resolved.
                        api.prevent_close();
                        let _ = window_for_close.emit("close-requested", ());
                        return;
                    }
                    let app_state = window_for_close.app_handle().try_state::<Arc<AppState>>();
                    let open_files = app_state.as_ref().map(|s| s.open_files.lock().unwrap().clone()).unwrap_or_default();
                    let active_file = app_state.as_ref().and_then(|s| s.active_file.lock().unwrap().clone());
                    let mark_display = app_state.as_ref().map(|s| s.mark_display.lock().unwrap().clone());
                    let notes_sort = app_state.as_ref().map(|s| s.notes_sort.lock().unwrap().clone());
                    let bookmarks_sort = app_state.as_ref().map(|s| s.bookmarks_sort.lock().unwrap().clone());
                    let last_open_dir = app_state.as_ref().and_then(|s| s.last_open_dir.lock().unwrap().clone());
                    let activity_bar = app_state.as_ref().map(|s| s.activity_bar.lock().unwrap().clone()).unwrap_or_default();
                    let ai_executor = app_state.as_ref().map(|s| s.ai_executor.lock().unwrap().clone());
                    let ai_source = app_state.as_ref().map(|s| s.ai_source.lock().unwrap().clone());
                    let sidebar_visible = app_state.as_ref().map(|s| *s.sidebar_visible.lock().unwrap());
                    let ai_panel_open = app_state.as_ref().map(|s| *s.ai_panel_open.lock().unwrap());
                    let readonly_file = app_state.as_ref().map(|s| *s.readonly_file.lock().unwrap());
                    let meta_all_record = app_state.as_ref().map(|s| *s.meta_all_record.lock().unwrap());
                    session::save(&session_path_for_close, &session::Session {
                        open_files, active_file, mark_display,
                        notes_sort, bookmarks_sort, last_open_dir, activity_bar,
                        ai_executor, ai_source, sidebar_visible, ai_panel_open, readonly_file,
                        meta_all_record,
                    });
                }
            });

            let state_test_ctrl = app.state::<Arc<AppState>>().inner().clone();
            let handle_test_ctrl = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                run_test_control(state_test_ctrl, handle_test_ctrl).await;
            });

            Ok(())
        })
        .run(tauri::generate_context!())
        .unwrap_or_else(|e| {
            system::log(&log_path, &format!("fatal: {}", e));
        });
}

/// 모든 앱이 `<exe 폴더>\Cache\webview-data` 를 공유한다.
fn get_webview_dir() -> std::path::PathBuf {
    let exe = std::env::current_exe().unwrap_or_default();
    let dir = exe.parent().unwrap_or(std::path::Path::new(".")).join("Cache").join("webview-data");
    let _ = std::fs::create_dir_all(&dir);
    dir
}
