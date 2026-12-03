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

// 탭마다 독립된 Document를 열어 둘 수 있도록 경로를 key로 여러 문서를 보관한다.
pub struct AppState {
    pub docs: Mutex<HashMap<String, Document>>,
    // 프론트(localStorage)가 들고 있는 최근 파일 목록의 사본 — File > Open Recent
    // 네이티브 메뉴 항목 클릭 시 인덱스로 실제 경로를 찾기 위해 필요하다.
    pub recent: Mutex<Vec<String>>,
    // 열린 탭이 하나도 없으면 File > Close Tab/Close All Tabs를 회색으로 비활성화한다.
    pub has_docs: Mutex<bool>,
    pub log_path: std::path::PathBuf,
    pub session_path: std::path::PathBuf,
    // 프론트의 탭 상태(열린 파일들과 어느 게 활성인지) 사본 — set_session_tabs로
    // 바뀔 때마다 갱신되고, 창을 닫을 때 session.toml에 적어 다음 실행 때 복원한다.
    pub open_files: Mutex<Vec<String>>,
    pub active_file: Mutex<Option<String>>,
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

#[derive(Debug, Serialize)]
pub struct StartupState {
    #[serde(rename = "openFiles")]
    pub open_files: Vec<String>,
    #[serde(rename = "activeFile")]
    pub active_file: Option<String>,
}

// 지난 세션에서 열려 있던 탭들(session.toml) — 프론트가 시작할 때 한 번
// 가져가서 전부 자동으로 연다. 이벤트로 밀어주는 대신 프론트가 준비됐을 때
// 직접 당겨가는 방식이라, 리스너가 붙기 전에 이벤트를 놓치는 타이밍 문제가 없다.
#[tauri::command]
fn take_startup_state(state: AS<'_>) -> StartupState {
    StartupState {
        open_files: state.open_files.lock().unwrap().clone(),
        active_file: state.active_file.lock().unwrap().clone(),
    }
}

// 프론트의 탭 상태(열린 파일 목록 순서 + 활성 탭)가 바뀔 때마다 호출 — 창을
// 닫을 때 이 사본을 session.toml에 적어서 다음 실행 때 그대로 복원한다.
#[tauri::command]
fn set_session_tabs(open_files: Vec<String>, active_file: Option<String>, state: AS<'_>) -> Result<(), String> {
    *state.open_files.lock().unwrap() = open_files;
    *state.active_file.lock().unwrap() = active_file;
    Ok(())
}

// 연속 스크롤 뷰어가 각 페이지를 실제로 받아오기 전에 스크롤 영역 전체 높이를
// 미리 계산할 수 있도록, 0번 페이지 크기를 한 번만 받아와 문서 전체에 재사용한다.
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

// 페이지 넘길 때마다(썸네일 포함) 아주 자주 호출되므로 성공 시에는 로그를 남기지
// 않고, 실패했을 때만 남긴다 — 그 외 명령은 호출 빈도가 낮아 성공도 계속 남긴다.
#[tauri::command]
async fn render_page(path: String, page_index: usize, dpi: f32, rotation: u16, state: AS<'_>) -> Result<String, String> {
    let state = Arc::clone(state.inner());
    let log_state = Arc::clone(&state);

    let result = tauri::async_runtime::spawn_blocking(move || {
        let guard = state.docs.lock().unwrap();
        let doc = guard.get(&path).ok_or("No document is open")?;
        let png = doc.render_page_png(page_index, dpi, rotation).map_err(|e| e.to_string())?;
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

// 셸에 인쇄를 위임하면(이전 구현) 기본 연결 프로그램이 "인쇄" verb를
// 등록해두지 않은 경우(에러 31, SE_ERR_NOASSOC)가 흔하고, 더 나쁘게는
// 기본 연결 프로그램 자체가 브라우저인 PC도 많아서 "인쇄"를 눌렀는데
// 그냥 브라우저가 열리는 것처럼 보였다. 그래서 어떤 프로그램이 연결돼
// 있는지와 무관하게, 우리가 직접 네이티브 인쇄 대화상자를 띄우고 렌더링한
// 페이지를 Windows 프린터 API로 바로 보낸다(printing.rs).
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

    // HWND(raw pointer)는 기본적으로 Send가 아닌데, 핸들 값 자체를 다른
    // 스레드에서 API 호출에 쓰는 건 안전하다(윈도우 프로시저를 그 스레드에서
    // 돌리는 게 아니라 그냥 식별자로만 쓰기 때문) — 정수로 바꿔서 넘긴다.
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

// x/y는 그 페이지 자신의(회전 적용 전) PDF 좌표 — 프론트가 지금 보고 있는
// 회전/dpi를 역산해서 넘겨준다. annotation을 메모리 안의 문서에 추가한 뒤
// 같은 경로로 바로 덮어써서, 이 세션뿐 아니라 파일 자체에도 남긴다.
#[tauri::command]
async fn add_sticky_note(path: String, page_index: usize, x: f32, y: f32, text: String, state: AS<'_>) -> Result<(), String> {
    let state = Arc::clone(state.inner());
    let log_state = Arc::clone(&state);

    let path_for_task = path.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let guard = state.docs.lock().unwrap();
        let doc = guard.get(&path_for_task).ok_or("No document is open")?;
        doc.add_text_annotation(page_index, x, y, &text).map_err(|e| e.to_string())?;
        doc.save(std::path::Path::new(&path_for_task)).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?;

    match &result {
        Ok(()) => log_state.log(&format!("add_sticky_note: 성공 path={} page_index={}", path, page_index)),
        Err(e) => log_state.log(&format!("add_sticky_note: 실패 path={} page_index={} err={}", path, page_index, e)),
    }
    result
}

// y는 add_text_annotation과 같은 좌표계 — 우클릭한 줄의 텍스트를 core가 뽑아
// 라벨로 쓰고, 아이콘은 그 줄의 페이지 오른쪽 끝에 둔다. 성공하면 그 라벨
// 텍스트를 돌려준다(토스트 등에 바로 쓸 수 있게).
#[tauri::command]
async fn add_bookmark(path: String, page_index: usize, y: f32, state: AS<'_>) -> Result<String, String> {
    let state = Arc::clone(state.inner());
    let log_state = Arc::clone(&state);

    let path_for_task = path.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let guard = state.docs.lock().unwrap();
        let doc = guard.get(&path_for_task).ok_or("No document is open")?;
        let label = doc.add_bookmark(page_index, y).map_err(|e| e.to_string())?;
        doc.save(std::path::Path::new(&path_for_task)).map_err(|e| e.to_string())?;
        Ok(label)
    })
    .await
    .map_err(|e| e.to_string())?;

    match &result {
        Ok(label) => log_state.log(&format!("add_bookmark: 성공 path={} page_index={} label={:?}", path, page_index, label)),
        Err(e) => log_state.log(&format!("add_bookmark: 실패 path={} page_index={} err={}", path, page_index, e)),
    }
    result
}

// 포스트잇/북마크 목록 패널이 쓴다 — 두 종류 다 Text annotation이고 kind로
// 구분된다(core의 "[!mark]" 접두어 처리 참고).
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

// 패널에서 [삭제]를 누르면 호출 — annotation_index는 list_annotations가
// 그 페이지 안에서 매긴 인덱스를 그대로 돌려써야 한다.
#[tauri::command]
async fn delete_annotation(path: String, page_index: usize, annotation_index: usize, state: AS<'_>) -> Result<(), String> {
    let state = Arc::clone(state.inner());
    let log_state = Arc::clone(&state);

    let path_for_task = path.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let guard = state.docs.lock().unwrap();
        let doc = guard.get(&path_for_task).ok_or("No document is open")?;
        doc.delete_annotation(page_index, annotation_index).map_err(|e| e.to_string())?;
        doc.save(std::path::Path::new(&path_for_task)).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?;

    match &result {
        Ok(()) => log_state.log(&format!("delete_annotation: 성공 path={} page_index={} annotation_index={}", path, page_index, annotation_index)),
        Err(e) => log_state.log(&format!("delete_annotation: 실패 path={} page_index={} annotation_index={} err={}", path, page_index, annotation_index, e)),
    }
    result
}

// dest가 없으면(저장) path 그대로, 있으면(다른 이름으로 저장) 그 경로로
// 쓴다 — 지금 메모리에 열려 있는 문서(주석 등 변경 포함)를 그대로 내보낸다.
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

// 렌더링된 페이지 PNG를 "다른 이름으로 사진 저장"(WebView2 이미지 우클릭
// 메뉴에 원래 있던 항목)으로 디스크에 쓴다 — 프론트가 이미 받아둔 base64를
// 그대로 넘겨주므로 pdfium을 다시 거칠 필요는 없다.
#[tauri::command]
fn save_page_image(base64_png: String, dest: String, state: AS<'_>) -> Result<(), String> {
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(base64_png.as_bytes())
        .map_err(|e| e.to_string())?;
    std::fs::write(&dest, &bytes).map_err(|e| e.to_string())?;
    state.log(&format!("save_page_image: 성공 dest={}", dest));
    Ok(())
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

// Notepad++/SciTE 계열 외부 프로그램이 Scintilla 컨트롤을 상대로 쓰는 SCI_SETTEXT(2181)를
// 그대로 SendMessage로 보내는 상황을 테스트하기 위한 수신 경로. SCI_SETTEXT는 원래
// 같은 프로세스 안에서 쓰는 메시지라 lParam 포인터가 보내는 프로세스 주소공간 기준이다 —
// 보내는 쪽이 별도 exe라면 그 포인터가 우리 프로세스에서는 무효할 수 있고, 그 경우
// CStr::from_ptr에서 바로 크래시가 날 수 있다(= 그 자체로 "별도 프로세스라 못 쓴다"는 진단).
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

// 프론트(localStorage 기반 최근 파일 목록)가 바뀔 때마다 호출해 File > Open
// Recent 네이티브 메뉴를 다시 그린다.
#[tauri::command]
fn set_recent_menu(paths: Vec<String>, app: tauri::AppHandle, state: AS<'_>) -> Result<(), String> {
    *state.recent.lock().unwrap() = paths.clone();
    let has_docs = *state.has_docs.lock().unwrap();
    let menu = build_menu(&app, &paths, has_docs).map_err(|e| e.to_string())?;
    app.set_menu(menu).map_err(|e| e.to_string())?;
    Ok(())
}

// 탭이 하나라도 열려 있는지 프론트가 알려줄 때마다 호출 — Close Tab/Close All
// Tabs 메뉴 항목의 활성/비활성을 맞춘다.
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
        }))
        .invoke_handler(tauri::generate_handler![
            open_pdf, render_page, get_page_size, get_outline, search_pdf, close_pdf, set_recent_menu, set_has_docs, print_pdf, add_sticky_note, save_pdf, save_page_image,
            take_startup_state, set_session_tabs, add_bookmark, list_annotations, delete_annotation,
        ])
        .setup(move |app| {
            // VS Code 흉내인 이 앱에는 File 메뉴만 둔다 — Edit/Selection/View/Run은
            // 코드 에디터 개념이라 PDF 뷰어에는 대응되는 기능이 없다. Open Recent는
            // 프론트가 set_recent_menu로 채워주기 전까지는 빈 상태로 보여준다.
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

            // WebviewWindowBuilder::inner_size/position는 논리(logical, DPI 배율 적용 전)
            // 픽셀 단위인데, 저장해 둔 값은 outer_size/outer_position이 돌려주는 물리
            // (physical) 픽셀이라 그대로 넘기면 모니터 배율에 따라 어긋난다(가로세로
            // 비율도 안 맞게 벌어짐). 대신 기본 크기로 띄운 뒤 set_position/set_size에
            // Physical 값을 그대로 넣어서 단위 변환 없이 정확히 맞춘다.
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

            // 닫는 시점의 창 위치/크기 + 열려 있던 탭들(순서, 활성 탭)을
            // session.toml에 적어 다음 실행 때 그대로 되살린다.
            let session_path_for_close = session_path.clone();
            let window_for_close = main_window.clone();
            main_window.on_window_event(move |event| {
                if let tauri::WindowEvent::CloseRequested { .. } = event {
                    let window_geometry = window_for_close
                        .outer_position()
                        .ok()
                        .zip(window_for_close.outer_size().ok())
                        .map(|(pos, size)| session::WindowGeometry { x: pos.x, y: pos.y, width: size.width, height: size.height });
                    let app_state = window_for_close.app_handle().try_state::<Arc<AppState>>();
                    let open_files = app_state.as_ref().map(|s| s.open_files.lock().unwrap().clone()).unwrap_or_default();
                    let active_file = app_state.and_then(|s| s.active_file.lock().unwrap().clone());
                    session::save(&session_path_for_close, &session::Session { open_files, active_file, window: window_geometry });
                }
            });

            Ok(())
        })
        .run(tauri::generate_context!())
        .unwrap_or_else(|e| {
            system::log(&log_path, &format!("fatal: {}", e));
        });
}
