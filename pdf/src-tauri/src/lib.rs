use base64::Engine;
use family_pdf_core::{Document, Metadata, SearchMatch};
use std::sync::Mutex;
use tauri::{Manager, State};

pub struct AppState {
    pub doc: Mutex<Option<Document>>,
}

type AS<'r> = State<'r, AppState>;

#[tauri::command]
fn open_pdf(path: String, state: AS<'_>) -> Result<Metadata, String> {
    let doc = Document::open(std::path::Path::new(&path)).map_err(|e| e.to_string())?;
    let meta = doc.metadata();
    *state.doc.lock().unwrap() = Some(doc);
    Ok(meta)
}

#[tauri::command]
fn render_page(page_index: usize, dpi: f32, state: AS<'_>) -> Result<String, String> {
    let guard = state.doc.lock().unwrap();
    let doc = guard.as_ref().ok_or("열려 있는 문서가 없습니다")?;
    let png = doc.render_page_png(page_index, dpi).map_err(|e| e.to_string())?;
    Ok(base64::engine::general_purpose::STANDARD.encode(png))
}

#[tauri::command]
fn search_pdf(query: String, state: AS<'_>) -> Result<Vec<SearchMatch>, String> {
    let guard = state.doc.lock().unwrap();
    let doc = guard.as_ref().ok_or("열려 있는 문서가 없습니다")?;
    Ok(doc.search_text(&query))
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.set_focus();
            }
        }))
        .manage(AppState { doc: Mutex::new(None) })
        .invoke_handler(tauri::generate_handler![open_pdf, render_page, search_pdf])
        .setup(|app| {
            tauri::WebviewWindowBuilder::new(app, "main", tauri::WebviewUrl::default())
                .title("Family PDF")
                .inner_size(1100.0, 760.0)
                .visible(true)
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
