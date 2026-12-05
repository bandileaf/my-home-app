#[cfg(windows)]
mod printing;
mod session;
mod system;

use base64::Engine;
use family_pdf_core::{AnnotationInfo, Document, Metadata, OutlineNode, PageSize, SearchMatch};
use serde::Serialize;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Instant;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{Emitter, Manager, State};
#[cfg(windows)]
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
#[cfg(windows)]
use windows::Win32::UI::Shell::{DefSubclassProc, SetWindowSubclass};

// Keyed by path so each tab can keep its own independent Document open.
pub struct AppState {
    pub docs: Mutex<HashMap<String, Document>>,
    // Copy of the frontend's (localStorage-backed) recent-files list — needed so
    // a native File > Open Recent menu click can look up the real path by index.
    pub recent: Mutex<Vec<String>>,
    // Greys out File > Close Tab/Close All Tabs when there are no open tabs.
    pub has_docs: Mutex<bool>,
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
    // "fitWidth" | "fitPage" | "original" — the default zoom applied when a
    // document is first opened, user-configurable in Settings.
    pub default_zoom_mode: Mutex<String>,
    // "page" | "time" — the Sticky Notes/Bookmarks panels' own sort order.
    pub notes_sort: Mutex<String>,
    pub bookmarks_sort: Mutex<String>,
    pub last_open_dir: Mutex<Option<String>>,
    pub activity_bar: Mutex<Vec<session::ActivityBarItem>>,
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
    #[serde(rename = "defaultZoomMode")]
    pub default_zoom_mode: String,
    #[serde(rename = "notesSort")]
    pub notes_sort: String,
    #[serde(rename = "bookmarksSort")]
    pub bookmarks_sort: String,
    #[serde(rename = "lastOpenDir")]
    pub last_open_dir: Option<String>,
    #[serde(rename = "activityBar")]
    pub activity_bar: Vec<session::ActivityBarItem>,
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
        default_zoom_mode: state.default_zoom_mode.lock().unwrap().clone(),
        notes_sort: state.notes_sort.lock().unwrap().clone(),
        bookmarks_sort: state.bookmarks_sort.lock().unwrap().clone(),
        last_open_dir: state.last_open_dir.lock().unwrap().clone(),
        activity_bar: state.activity_bar.lock().unwrap().clone(),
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

#[tauri::command]
fn set_default_zoom_mode(mode: String, state: AS<'_>) -> Result<(), String> {
    *state.default_zoom_mode.lock().unwrap() = mode;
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

    let path_for_task = path.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let guard = state.docs.lock().unwrap();
        let doc = guard.get(&path_for_task).ok_or("No document is open")?;
        doc.add_text_annotation(page_index, x, y, &text).map_err(|e| e.to_string())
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

    let path_for_task = path.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let guard = state.docs.lock().unwrap();
        let doc = guard.get(&path_for_task).ok_or("No document is open")?;
        doc.add_bookmark(page_index, y).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?;

    match &result {
        Ok(label) => log_state.log(&format!("add_bookmark: 성공 path={} page_index={} label={:?}", path, page_index, label)),
        Err(e) => log_state.log(&format!("add_bookmark: 실패 path={} page_index={} err={}", path, page_index, e)),
    }
    result
}

// Used by the sticky-note/bookmark list panels — both are Text annotations,
// told apart by `kind` (see core's "[!mark]" prefix handling).
#[tauri::command]
async fn list_annotations(path: String, state: AS<'_>) -> Result<Vec<AnnotationInfo>, String> {
    let state = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let guard = state.docs.lock().unwrap();
        let doc = guard.get(&path).ok_or("No document is open")?;
        Ok(doc.list_annotations())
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
        doc.delete_annotation(page_index, annotation_index).map_err(|e| e.to_string())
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
        doc.update_annotation(page_index, annotation_index, &kind, &text).map_err(|e| e.to_string())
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
        doc.save(std::path::Path::new(&dest_for_task)).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?;

    match &result {
        Ok(()) => log_state.log(&format!("save_pdf: 성공 path={} dest={}", path, dest_path)),
        Err(e) => log_state.log(&format!("save_pdf: 실패 path={} dest={} err={}", path, dest_path, e)),
    }
    result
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

fn build_menu(app: &tauri::AppHandle, recent: &[String], has_docs: bool) -> tauri::Result<Menu<tauri::Wry>> {
    let open_item = MenuItem::with_id(app, "file-open", "Open...", true, Some("Ctrl+O"))?;

    let recent_submenu = if recent.is_empty() {
        let none_item = MenuItem::with_id(app, "recent-none", "No Recent Files", false, None::<&str>)?;
        Submenu::with_items(app, "Open Recent", true, &[&none_item])?
    } else {
        let mut items = Vec::new();
        for (i, path) in recent.iter().enumerate() {
            let name = path.rsplit(['\\', '/']).next().unwrap_or(path);
            items.push(MenuItem::with_id(app, format!("recent-{}", i), name, true, None::<&str>)?);
        }
        let refs: Vec<&dyn tauri::menu::IsMenuItem<tauri::Wry>> = items.iter().map(|i| i as _).collect();
        Submenu::with_items(app, "Open Recent", true, &refs)?
    };

    let close_tab_item = MenuItem::with_id(app, "file-close-tab", "Close Tab", has_docs, Some("Ctrl+W"))?;
    let close_all_tabs_item = MenuItem::with_id(app, "file-close-all-tabs", "Close All Tabs", has_docs, Some("Ctrl+Shift+W"))?;
    let exit_item = MenuItem::with_id(app, "file-exit", "Exit", true, None::<&str>)?;
    let file_menu = Submenu::with_items(
        app, "File", true,
        &[
            &open_item, &recent_submenu, &PredefinedMenuItem::separator(app)?,
            &close_tab_item, &close_all_tabs_item, &PredefinedMenuItem::separator(app)?,
            &exit_item,
        ],
    )?;
    Menu::with_items(app, &[&file_menu])
}

// Called whenever the frontend's (localStorage-backed) recent-files list
// changes, to redraw the native File > Open Recent menu.
#[tauri::command]
fn set_recent_menu(paths: Vec<String>, app: tauri::AppHandle, state: AS<'_>) -> Result<(), String> {
    *state.recent.lock().unwrap() = paths.clone();
    let has_docs = *state.has_docs.lock().unwrap();
    let menu = build_menu(&app, &paths, has_docs).map_err(|e| e.to_string())?;
    app.set_menu(menu).map_err(|e| e.to_string())?;
    Ok(())
}

// Called whenever the frontend reports whether any tab is open at all —
// syncs Close Tab/Close All Tabs' enabled state to match.
#[tauri::command]
fn set_has_docs(has_docs: bool, app: tauri::AppHandle, state: AS<'_>) -> Result<(), String> {
    *state.has_docs.lock().unwrap() = has_docs;
    let recent = state.recent.lock().unwrap().clone();
    let menu = build_menu(&app, &recent, has_docs).map_err(|e| e.to_string())?;
    app.set_menu(menu).map_err(|e| e.to_string())?;
    Ok(())
}

pub fn run() {
    let app_dir = system::app_dir();
    let log_path = system::log_path(&app_dir);
    let session_path = session::path(&app_dir);
    let loaded_session = session::load_or_init(&session_path);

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
            recent: Mutex::new(Vec::new()),
            has_docs: Mutex::new(false),
            log_path: log_path.clone(),
            session_path: session_path.clone(),
            open_files: Mutex::new(loaded_session.open_files.clone()),
            active_file: Mutex::new(loaded_session.active_file.clone()),
            mark_display: Mutex::new(loaded_session.mark_display.clone().unwrap_or_else(|| "icon".to_string())),
            closing_confirmed: Mutex::new(false),
            default_zoom_mode: Mutex::new(loaded_session.default_zoom_mode.clone().unwrap_or_else(|| "fitPage".to_string())),
            notes_sort: Mutex::new(loaded_session.notes_sort.clone().unwrap_or_else(|| "page".to_string())),
            bookmarks_sort: Mutex::new(loaded_session.bookmarks_sort.clone().unwrap_or_else(|| "page".to_string())),
            last_open_dir: Mutex::new(loaded_session.last_open_dir.clone()),
            activity_bar: Mutex::new(loaded_session.activity_bar.clone()),
        }))
        .invoke_handler(tauri::generate_handler![
            open_pdf, render_page, get_page_size, get_outline, search_pdf, close_pdf, set_recent_menu, set_has_docs, print_pdf, add_sticky_note, save_pdf, save_page_image,
            take_startup_state, set_session_tabs, add_bookmark, list_annotations, delete_annotation, update_annotation, set_mark_display, confirm_close,
            set_default_zoom_mode, set_annotation_sort, set_last_open_dir, set_activity_bar,
        ])
        .setup(move |app| {
            // This app only has a File menu, imitating VS Code's menu bar —
            // Edit/Selection/View/Run are code-editor concepts with no
            // equivalent in a PDF viewer. Open Recent starts out empty until
            // the frontend fills it in via set_recent_menu.
            let menu = build_menu(app.handle(), &[], false)?;
            app.set_menu(menu)?;
            app.on_menu_event(|app, event| {
                let id = event.id().as_ref();
                match id {
                    "file-open" => { app.emit("menu-open", ()).ok(); }
                    "file-close-tab" => { app.emit("menu-close-tab", ()).ok(); }
                    "file-close-all-tabs" => { app.emit("menu-close-all-tabs", ()).ok(); }
                    "file-exit" => app.exit(0),
                    _ => {
                        if let Some(idx) = id.strip_prefix("recent-").and_then(|s| s.parse::<usize>().ok()) {
                            if let Some(state) = app.try_state::<Arc<AppState>>() {
                                if let Some(path) = state.recent.lock().unwrap().get(idx).cloned() {
                                    app.emit("menu-open-path", path).ok();
                                }
                            }
                        }
                    }
                }
            });

            // WebviewWindowBuilder::inner_size/position take logical pixels
            // (before DPI scaling), but the values we saved come from
            // outer_size/outer_position, which are physical pixels — passing
            // them straight through would be off by the monitor's scale factor
            // (and skew width vs height differently). Instead we build at the
            // default size, then feed Physical values straight into
            // set_position/set_size, with no unit conversion needed.
            let saved_window = loaded_session.window.filter(|w| w.is_sane());
            let mut window_builder = tauri::WebviewWindowBuilder::new(app, "main", tauri::WebviewUrl::default())
                .title("Family PDF")
                .visible(true);
            if saved_window.is_none() {
                window_builder = window_builder.inner_size(1100.0, 760.0);
            }
            let main_window = window_builder.build()?;
            if let Some(w) = saved_window {
                let _ = main_window.set_position(tauri::PhysicalPosition { x: w.x, y: w.y });
                let _ = main_window.set_size(tauri::PhysicalSize { width: w.width, height: w.height });
            }

            #[cfg(windows)]
            {
                if let Ok(hwnd) = main_window.hwnd() {
                    let handle_ptr = Box::into_raw(Box::new(app.handle().clone())) as usize;
                    unsafe {
                        let _ = SetWindowSubclass(hwnd, Some(external_open_subclass_proc), EXTERNAL_OPEN_SUBCLASS_ID, handle_ptr);
                    }
                }
            }

            // Writes the window's position/size at close time, plus the open
            // tabs (order and active tab), to session.toml so the next launch
            // can restore it exactly.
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
                    let window_geometry = window_for_close
                        .outer_position()
                        .ok()
                        .zip(window_for_close.outer_size().ok())
                        .map(|(pos, size)| session::WindowGeometry { x: pos.x, y: pos.y, width: size.width, height: size.height });
                    let app_state = window_for_close.app_handle().try_state::<Arc<AppState>>();
                    let open_files = app_state.as_ref().map(|s| s.open_files.lock().unwrap().clone()).unwrap_or_default();
                    let active_file = app_state.as_ref().and_then(|s| s.active_file.lock().unwrap().clone());
                    let mark_display = app_state.as_ref().map(|s| s.mark_display.lock().unwrap().clone());
                    let default_zoom_mode = app_state.as_ref().map(|s| s.default_zoom_mode.lock().unwrap().clone());
                    let notes_sort = app_state.as_ref().map(|s| s.notes_sort.lock().unwrap().clone());
                    let bookmarks_sort = app_state.as_ref().map(|s| s.bookmarks_sort.lock().unwrap().clone());
                    let last_open_dir = app_state.as_ref().and_then(|s| s.last_open_dir.lock().unwrap().clone());
                    let activity_bar = app_state.as_ref().map(|s| s.activity_bar.lock().unwrap().clone()).unwrap_or_default();
                    session::save(&session_path_for_close, &session::Session {
                        open_files, active_file, window: window_geometry, mark_display,
                        default_zoom_mode, notes_sort, bookmarks_sort, last_open_dir, activity_bar,
                    });
                }
            });

            Ok(())
        })
        .run(tauri::generate_context!())
        .unwrap_or_else(|e| {
            system::log(&log_path, &format!("fatal: {}", e));
        });
}
