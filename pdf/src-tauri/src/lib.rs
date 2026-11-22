mod system;

use base64::Engine;
use family_pdf_core::{Document, Metadata, OutlineNode, SearchMatch};
use std::sync::{Arc, Mutex};
use std::time::Instant;
use tauri::{Manager, State};

pub struct AppState {
    pub doc: Mutex<Option<Document>>,
    pub log_path: std::path::PathBuf,
}

impl AppState {
    fn log(&self, msg: &str) {
        system::log(&self.log_path, msg);
    }
}

type AS<'r> = State<'r, Arc<AppState>>;

// pdfium 작업(문서 열기/렌더링/검색)은 동기 함수라서, 명령을 그대로 동기로 두면
// Tauri 메인 스레드에서 실행되어 대용량 PDF에서 창이 "응답 없음" 상태가 된다.
// spawn_blocking으로 별도 스레드에 넘겨서 UI 이벤트 루프를 막지 않도록 한다.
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
        *state.doc.lock().unwrap() = Some(doc);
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

#[tauri::command]
async fn render_page(page_index: usize, dpi: f32, state: AS<'_>) -> Result<String, String> {
    let state = Arc::clone(state.inner());
    let log_state = Arc::clone(&state);
    log_state.log(&format!("render_page: 요청 page_index={} dpi={}", page_index, dpi));
    let started = Instant::now();

    let result = tauri::async_runtime::spawn_blocking(move || {
        let guard = state.doc.lock().unwrap();
        let doc = guard.as_ref().ok_or("열려 있는 문서가 없습니다")?;
        let png = doc.render_page_png(page_index, dpi).map_err(|e| e.to_string())?;
        Ok(base64::engine::general_purpose::STANDARD.encode(png))
    })
    .await
    .map_err(|e| e.to_string())?;

    let elapsed_ms = started.elapsed().as_millis();
    match &result {
        Ok(b64) => log_state.log(&format!(
            "render_page: 성공 page_index={} dpi={} bytes={} elapsed_ms={}",
            page_index, dpi, b64.len(), elapsed_ms
        )),
        Err(e) => log_state.log(&format!(
            "render_page: 실패 page_index={} dpi={} err={} elapsed_ms={}",
            page_index, dpi, e, elapsed_ms
        )),
    }
    result
}

#[tauri::command]
async fn get_outline(state: AS<'_>) -> Result<Vec<OutlineNode>, String> {
    let state = Arc::clone(state.inner());
    let log_state = Arc::clone(&state);
    let started = Instant::now();

    let result: Result<Vec<OutlineNode>, String> = tauri::async_runtime::spawn_blocking(move || {
        let guard = state.doc.lock().unwrap();
        let doc = guard.as_ref().ok_or("열려 있는 문서가 없습니다")?;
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

#[tauri::command]
async fn search_pdf(query: String, state: AS<'_>) -> Result<Vec<SearchMatch>, String> {
    let state = Arc::clone(state.inner());
    let log_state = Arc::clone(&state);
    log_state.log(&format!("search_pdf: 요청 query={:?}", query));
    let started = Instant::now();

    let query_for_task = query.clone();
    let result: Result<Vec<SearchMatch>, String> = tauri::async_runtime::spawn_blocking(move || {
        let guard = state.doc.lock().unwrap();
        let doc = guard.as_ref().ok_or("열려 있는 문서가 없습니다")?;
        Ok(doc.search_text(&query_for_task))
    })
    .await
    .map_err(|e| e.to_string())?;

    let elapsed_ms = started.elapsed().as_millis();
    match &result {
        Ok(matches) => log_state.log(&format!(
            "search_pdf: 성공 query={:?} matches={} elapsed_ms={}",
            query, matches.len(), elapsed_ms
        )),
        Err(e) => log_state.log(&format!("search_pdf: 실패 query={:?} err={} elapsed_ms={}", query, e, elapsed_ms)),
    }
    result
}

pub fn run() {
    let app_dir = system::app_dir();
    let log_path = system::log_path(&app_dir);

    system::log(&log_path, "*************** family_pdf_gui starting ***************");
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
        .manage(Arc::new(AppState { doc: Mutex::new(None), log_path: log_path.clone() }))
        .invoke_handler(tauri::generate_handler![open_pdf, render_page, get_outline, search_pdf])
        .setup(|app| {
            tauri::WebviewWindowBuilder::new(app, "main", tauri::WebviewUrl::default())
                .title("Family PDF")
                .inner_size(1100.0, 760.0)
                .visible(true)
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .unwrap_or_else(|e| {
            system::log(&log_path, &format!("fatal: {}", e));
        });
}
