mod system;

use base64::Engine;
use family_pdf_core::{Document, Metadata, OutlineNode, SearchMatch};
use serde::Serialize;
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Instant;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{Emitter, Manager, State};

// 탭마다 독립된 Document를 열어 둘 수 있도록 경로를 key로 여러 문서를 보관한다.
pub struct AppState {
    pub docs: Mutex<HashMap<String, Document>>,
    pub log_path: std::path::PathBuf,
}

// "전체 문서에서 검색" 결과를 문서별로 묶어 반환하기 위한 래퍼 — "현재 문서만"
// 검색일 때도 항상 이 형태(0~1개 원소의 배열)로 반환해 프론트가 한 가지 모양만
// 다루면 되게 한다.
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

// 페이지 넘길 때마다(썸네일 포함) 아주 자주 호출되므로 성공 시에는 로그를 남기지
// 않고, 실패했을 때만 남긴다 — 그 외 명령은 호출 빈도가 낮아 성공도 계속 남긴다.
#[tauri::command]
async fn render_page(path: String, page_index: usize, dpi: f32, state: AS<'_>) -> Result<String, String> {
    let state = Arc::clone(state.inner());
    let log_state = Arc::clone(&state);

    let result = tauri::async_runtime::spawn_blocking(move || {
        let guard = state.docs.lock().unwrap();
        let doc = guard.get(&path).ok_or("No document is open")?;
        let png = doc.render_page_png(page_index, dpi).map_err(|e| e.to_string())?;
        Ok(base64::engine::general_purpose::STANDARD.encode(png))
    })
    .await
    .map_err(|e| e.to_string())?;

    if let Err(e) = &result {
        log_state.log(&format!("render_page: 실패 page_index={} dpi={} err={}", page_index, dpi, e));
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

// 탭을 닫을 때 해당 문서를 메모리에서 반납한다(Pdfium 핸들 포함).
#[tauri::command]
fn close_pdf(path: String, state: AS<'_>) {
    state.docs.lock().unwrap().remove(&path);
    state.log(&format!("close_pdf: path={}", path));
}

// scope="current"면 path 하나만, scope="all"이면 열려 있는 모든 문서를 훑어
// 문서별로 묶어 반환한다 — 프론트는 두 경우 모두 Vec<DocumentSearchResult>
// (0~N개 문서) 한 가지 모양만 다루면 된다.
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

pub fn run() {
    let app_dir = system::app_dir();
    let log_path = system::log_path(&app_dir);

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
        .manage(Arc::new(AppState { docs: Mutex::new(HashMap::new()), log_path: log_path.clone() }))
        .invoke_handler(tauri::generate_handler![open_pdf, render_page, get_outline, search_pdf, close_pdf])
        .setup(|app| {
            // VS Code 흉내인 이 앱에는 File 메뉴만 둔다 — Edit/Selection/View/Run은
            // 코드 에디터 개념이라 PDF 뷰어에는 대응되는 기능이 없다.
            let open_item = MenuItem::with_id(app, "file-open", "Open...", true, Some("Ctrl+O"))?;
            let close_tab_item = MenuItem::with_id(app, "file-close-tab", "Close Tab", true, Some("Ctrl+W"))?;
            let exit_item = MenuItem::with_id(app, "file-exit", "Exit", true, None::<&str>)?;
            let file_menu = Submenu::with_items(
                app, "File", true,
                &[&open_item, &close_tab_item, &PredefinedMenuItem::separator(app)?, &exit_item],
            )?;
            let menu = Menu::with_items(app, &[&file_menu])?;
            app.set_menu(menu)?;
            app.on_menu_event(|app, event| match event.id().as_ref() {
                "file-open" => { app.emit("menu-open", ()).ok(); }
                "file-close-tab" => { app.emit("menu-close-tab", ()).ok(); }
                "file-exit" => app.exit(0),
                _ => {}
            });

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
