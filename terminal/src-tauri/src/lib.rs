mod core;

use core::profiles::{self, Profile};
use core::pty::{PtyEvent, PtyManager};
use core::elevation;
use core::launch;
use core::webview::{allow_clipboard_read, block_system_menu_key, forward_dropped_files, AltSpaceFlag};
use core::window::{describe_window, now_ms, MoveTrace};
use core::system::LogPath;
use core::args::read_arg_value;
use core::md_watch::{self, MdWatch};
use core::text_file;
use core::settings;
use core::system;
use serde_json::Value;
use std::path::PathBuf;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_opener::OpenerExt;

struct SettingsPath(PathBuf);

#[tauri::command]
async fn list_fonts() -> Result<Vec<core::fonts::FontFamily>, String> {
    tauri::async_runtime::spawn_blocking(core::fonts::list_families)
        .await
        .map_err(|e| e.to_string())
}

// 화면(프런트엔드)에서 로그에 한 줄을 남긴다
#[tauri::command]
fn write_client_log(message: String, log: State<'_, LogPath>) {
    system::write_log(&log.0, &format!("[화면] {}", message));
}

#[tauri::command]
fn read_window_info() -> Value {
    let args: Vec<String> = std::env::args().collect();
    let profile = read_arg_value(&args, "--profile");
    // 실행할 때 넘긴 파일 경로 (예: family_terminal.exe 문서.md). 열 수 있는 확장자인지는 화면이 설정을 보고 가린다. 상대 경로는 현재 폴더 기준으로 절대 경로로 바꾼다
    let files: Vec<String> = args.iter().skip(1)
        .map(|a| match std::env::current_dir() {
            Ok(dir) if std::path::Path::new(a.as_str()).is_relative() => dir.join(a).to_string_lossy().into_owned(),
            _ => a.clone(),
        })
        .filter(|a| std::path::Path::new(a).is_file())
        .collect();
    let cwd = read_arg_value(&args, "--cwd").filter(|d| std::path::Path::new(d).is_dir());
    let detached = args.iter().any(|a| a == "--detached");
    serde_json::json!({ "elevated": elevation::is_elevated(), "profile": profile, "files": files, "cwd": cwd, "detached": detached })
}

// 탭을 새 창으로 떼어낸다. 이 앱의 새 프로세스를 부모와 무관하게(부모를 닫아도 계속 실행) 띄우고, 무엇을 열지는 실행 인수로만 넘긴다.
// 셸(ShellExecute)로 띄워서 부모의 핸들을 물려받지 않는다. 문서·편집기는 같은 파일을, 터미널은 같은 프로필을 같은 폴더에서 새로 시작한다 (실행 중인 세션은 프로세스 사이로 옮길 수 없어 원래 탭이 닫히면 끝난다)
#[tauri::command]
fn detach_tab(window: tauri::WebviewWindow, kind: String, profile_id: String, path: String, cwd: String) -> Result<(), String> {
    // 놓은 자리는 JS 의 화면 좌표가 아니라 지금 커서의 실제 픽셀 위치로 읽는다 (모니터마다 배율이 달라도 맞는다)
    let mut args: Vec<String> = vec!["--detached".into()];
    if let Ok(cursor) = window.cursor_position() {
        args.push("--pos".into());
        args.push(format!("{},{}", cursor.x.round() as i32, cursor.y.round() as i32));
    }
    match kind.as_str() {
        "markdown" | "editor" => {
            if !std::path::Path::new(&path).is_file() {
                return Err(format!("파일을 찾을 수 없습니다: {}", path));
            }
            args.push(path);
        }
        "terminal" => {
            // 명령줄에 그대로 들어가므로 id 로 쓸 수 있는 문자만 허용한다
            if profile_id.is_empty() || !profile_id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
                return Err(format!("invalid profile id: {}", profile_id));
            }
            args.push("--profile".into());
            args.push(profile_id);
            if std::path::Path::new(&cwd).is_dir() {
                args.push("--cwd".into());
                args.push(cwd);
            }
        }
        _ => return Err(format!("분리할 수 없는 탭입니다: {}", kind)),
    }
    elevation::launch_detached(&args)
}

#[tauri::command]
fn open_elevated(profile_id: String) -> Result<(), String> {
    elevation::launch_elevated(&profile_id)
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct DirEntryInfo {
    name: String,
    is_dir: bool,
}

// 명령 팔레트의 경로 완성용: 폴더 안의 항목 이름만 돌려준다 (폴더가 먼저, 이름순). 읽을 수 없으면 빈 목록
#[tauri::command]
fn list_dir(path: String) -> Vec<DirEntryInfo> {
    let Ok(read) = std::fs::read_dir(&path) else { return Vec::new() };
    let mut list: Vec<DirEntryInfo> = read
        .filter_map(|e| e.ok())
        .take(5000)
        .map(|e| DirEntryInfo { name: e.file_name().to_string_lossy().into_owned(), is_dir: e.file_type().map(|t| t.is_dir()).unwrap_or(false) })
        .collect();
    list.sort_by(|a, b| b.is_dir.cmp(&a.is_dir).then(a.name.to_lowercase().cmp(&b.name.to_lowercase())));
    list
}

#[tauri::command]
fn read_icon(path: String) -> Result<String, String> {
    core::image::image_data_url(&PathBuf::from(&path), 2 * 1024 * 1024)
}

// 마크다운 열람: 내용 읽기, 변경 감시, 문서 옆 이미지
#[tauri::command]
fn read_markdown(path: String, exts: State<'_, core::open_ext::OpenExtensions>) -> Result<String, String> {
    if !exts.is_markdown(std::path::Path::new(&path)) { return Err("설정의 마크다운 확장자 목록에 없는 파일입니다".into()) }
    md_watch::read_text(&path)
}

// 텍스트·JSON 편집: 줄 끝과 BOM 을 알려 주고, 저장할 때 그대로 되돌린다
// 응답은 바이트 그대로: [메타 길이 4바이트][메타 JSON][UTF-8 본문]. encoding 을 주면 그 인코딩으로 읽는다
#[tauri::command]
fn read_text_file(path: String, encoding: Option<String>, exts: State<'_, core::open_ext::OpenExtensions>) -> Result<tauri::ipc::Response, String> {
    if !exts.is_json(std::path::Path::new(&path)) { return Err("설정의 JSON 확장자 목록에 없는 파일입니다".into()) }
    text_file::read(&path, encoding.as_deref()).map(tauri::ipc::Response::new)
}

// 요청 본문이 화면의 글(UTF-8 바이트)이고, 나머지는 머리글로 받는다 (경로는 퍼센트 인코딩)
#[tauri::command]
fn write_text_file(request: tauri::ipc::Request, exts: State<'_, core::open_ext::OpenExtensions>) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(text) = request.body() else { return Err("저장할 내용이 없습니다".into()) };
    let header = |name: &str| request.headers().get(name).and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
    let path = percent_decode(&header("x-path"));
    if !exts.is_json(std::path::Path::new(&path)) { return Err("설정의 JSON 확장자 목록에 없는 파일입니다".into()) }
    text_file::write(&path, text, &header("x-encoding"), &header("x-eol"), header("x-bom") == "1")
}

fn percent_decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let hex = if bytes[i] == b'%' && i + 2 < bytes.len() {
            std::str::from_utf8(&bytes[i + 1..i + 3]).ok().and_then(|h| u8::from_str_radix(h, 16).ok())
        } else {
            None
        };
        match hex {
            Some(v) => { out.push(v); i += 3; }
            None => { out.push(bytes[i]); i += 1; }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

#[tauri::command]
fn read_markdown_image(md_path: String, src: String) -> Result<String, String> {
    md_watch::read_image(&md_path, &src)
}

#[tauri::command]
fn watch_markdown(path: String, app: AppHandle, watch: State<'_, MdWatch>) -> Result<(), String> {
    watch.watch(&app, &path)
}

#[tauri::command]
fn unwatch_markdown(path: String, watch: State<'_, MdWatch>) {
    watch.unwatch(&path)
}

#[tauri::command]
fn load_settings(path: State<'_, SettingsPath>) -> Result<Value, String> {
    settings::load_settings(&path.0)
}

#[tauri::command]
fn save_settings(value: Value, path: State<'_, SettingsPath>) -> Result<(), String> {
    settings::save_settings(&path.0, &value)
}

#[tauri::command]
fn open_settings_file(app: AppHandle, path: State<'_, SettingsPath>) -> Result<(), String> {
    if !path.0.exists() {
        settings::save_settings(&path.0, &Value::Object(Default::default()))?;
    }
    app.opener()
        .open_path(path.0.to_string_lossy(), None::<&str>)
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn read_autostart(app: AppHandle) -> Result<bool, String> {
    app.autolaunch().is_enabled().map_err(|e| e.to_string())
}

#[tauri::command]
fn write_autostart(enabled: bool, app: AppHandle) -> Result<(), String> {
    let launcher = app.autolaunch();
    let result = if enabled { launcher.enable() } else { launcher.disable() };
    result.map_err(|e| e.to_string())
}

#[tauri::command]
fn list_profiles() -> Vec<Profile> {
    profiles::detect_profiles()
}

#[tauri::command]
async fn spawn_pty(
    profile_id: String,
    path: State<'_, SettingsPath>,
    cols: u16,
    rows: u16,
    channel: Channel<PtyEvent>,
    cwd: Option<String>,
    manager: State<'_, PtyManager>,
) -> Result<u32, String> {
    // 명령줄은 UI 에서 받지 않고, 감지된 셸이거나 저장된 설정에 있는 프로필만 실행한다
    let saved = settings::load_settings(&path.0).unwrap_or(Value::Null);
    let mut resolved = launch::resolve_launch(&saved, &profile_id)?;
    // 탭을 떼어내 연 창은 원래 탭이 있던 폴더에서 시작한다 (폴더가 아니면 프로필의 폴더를 쓴다)
    if let Some(dir) = cwd.filter(|d| std::path::Path::new(d).is_dir()) {
        resolved.cwd = Some(PathBuf::from(dir));
    }
    manager.spawn_session(&resolved, cols, rows, channel)
}

#[tauri::command]
fn read_pty_cwd(id: u32, manager: State<'_, PtyManager>) -> Option<String> {
    manager.cwd_session(id)
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct OpenEntry {
    name: String,
    is_dir: bool,
    modified: u64,
}

// 열 수 있는 확장자 목록(설정)을 화면이 알려 준다. markdown: 마크다운, json: JSON 과 JSON Lines
#[tauri::command]
fn set_open_extensions(markdown: Vec<String>, json: Vec<String>, exts: State<'_, core::open_ext::OpenExtensions>) {
    exts.set(markdown, json);
}

// 명령 팔레트 Open 용: 폴더 한 곳(하위는 읽지 않음)의 하위 폴더와, 열 수 있는 파일(마크다운·텍스트·JSON)만.
// 폴더가 먼저 이름순, 그 뒤에 파일이 최근 수정 순. 폴더가 아니거나 읽을 수 없으면 오류
#[tauri::command]
async fn list_openable(dir: String, exts: State<'_, core::open_ext::OpenExtensions>) -> Result<Vec<OpenEntry>, String> {
    let read = std::fs::read_dir(&dir).map_err(|e| e.to_string())?;
    let mut list: Vec<OpenEntry> = Vec::new();
    for entry in read.filter_map(|e| e.ok()).take(50_000) {
        let path = entry.path();
        let Ok(kind) = entry.file_type() else { continue };
        let is_dir = kind.is_dir();
        if !is_dir && !exts.is_openable(&path) { continue }
        let modified = entry.metadata().ok().and_then(|m| m.modified().ok())
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64).unwrap_or(0);
        list.push(OpenEntry { name: entry.file_name().to_string_lossy().into_owned(), is_dir, modified });
    }
    list.sort_by(|a, b| b.is_dir.cmp(&a.is_dir).then_with(|| if a.is_dir { a.name.to_lowercase().cmp(&b.name.to_lowercase()) } else { b.modified.cmp(&a.modified) }));
    Ok(list)
}

// 명령 팔레트용: PATH 의 실행 파일 이름(확장자 뗌) 중 prefix 로 시작하는 것. 읽기 전용
#[tauri::command]
async fn list_commands(prefix: String) -> Vec<String> {
    let wanted = prefix.to_lowercase();
    let exts: Vec<String> = std::env::var("PATHEXT").unwrap_or_else(|_| ".COM;.EXE;.BAT;.CMD".into())
        .split(';').filter(|e| !e.is_empty()).map(|e| e.to_lowercase()).chain([".ps1".to_string()]).collect();
    let mut seen = std::collections::HashSet::new();
    let mut found: Vec<String> = Vec::new();
    for dir in std::env::split_paths(&std::env::var_os("PATH").unwrap_or_default()) {
        let Ok(read) = std::fs::read_dir(&dir) else { continue };
        for entry in read.filter_map(|e| e.ok()) {
            let name = entry.file_name().to_string_lossy().into_owned();
            let lower = name.to_lowercase();
            let Some(ext) = exts.iter().find(|e| lower.ends_with(e.as_str())) else { continue };
            let stem = &name[..name.len() - ext.len()];
            if stem.is_empty() || !stem.to_lowercase().starts_with(&wanted) { continue }
            if seen.insert(stem.to_lowercase()) { found.push(stem.to_string()); }
        }
    }
    found.sort_by_key(|n| n.to_lowercase());
    found.truncate(300);
    found
}

#[tauri::command]
fn write_pty(id: u32, data: String, manager: State<'_, PtyManager>) -> Result<(), String> {
    manager.write_session(id, &data)
}

#[tauri::command]
fn resize_pty(id: u32, cols: u16, rows: u16, manager: State<'_, PtyManager>) -> Result<(), String> {
    manager.resize_session(id, cols, rows)
}

#[tauri::command]
fn kill_pty(id: u32, manager: State<'_, PtyManager>) {
    manager.kill_session(id)
}


pub fn run() {
    let app_dir = system::resolve_app_dir();
    let settings_file = app_dir.join("terminal-settings.json");
    let log_path = app_dir.join("log").join("family_terminal.log");

    let panic_log = log_path.clone();
    std::panic::set_hook(Box::new(move |info| {
        system::write_log(&panic_log, &format!("PANIC: {}", info));
    }));
    system::write_log(&log_path, "*************** family_terminal starting ***************");

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_autostart::Builder::new().build())
        .manage(PtyManager::default())
        .manage(SettingsPath(settings_file.clone()))
        .manage(LogPath(log_path.clone()))
        .manage(MoveTrace::default())
        .manage(AltSpaceFlag::default())
        .manage(MdWatch::default())
        .manage(core::open_ext::OpenExtensions::default())
        .on_window_event(|window, event| {
            use std::sync::atomic::Ordering;
            if !matches!(event, tauri::WindowEvent::Moved(_) | tauri::WindowEvent::Resized(_) | tauri::WindowEvent::ScaleFactorChanged { .. }) {
                return;
            }
            let Some(webview) = window.app_handle().get_webview_window(window.label()) else { return };
            let trace = window.app_handle().state::<MoveTrace>();
            let seen = trace.events.fetch_add(1, Ordering::SeqCst) + 1;
            let handle = window.app_handle().clone();
            // 끌거나 크기를 바꾸는 동안은 이벤트가 계속 오므로, 0.4초 동안 더 오지 않으면 멈춘 것으로 보고 한 번만 남긴다
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_millis(400));
                let trace = handle.state::<MoveTrace>();
                if trace.events.load(Ordering::SeqCst) != seen {
                    return;
                }
                let by_app = now_ms().saturating_sub(trace.app_move_at.load(Ordering::Relaxed)) < 2500;
                let cause = if by_app { "앱 이동 결과" } else { "Windows 키·끌기 등" };
                system::write_log(&handle.state::<LogPath>().0, &format!("[창 위치 확정/{}] {}", cause, describe_window(&webview)));
            });
        })
        .invoke_handler(tauri::generate_handler![
            list_profiles,
            spawn_pty,
            write_pty,
            resize_pty,
            kill_pty,
            load_settings,
            save_settings,
            open_settings_file,
            read_autostart,
            write_autostart,
            read_window_info,
            open_elevated,
            detach_tab,
            read_icon,
            list_dir,
            list_commands,
            list_openable,
            set_open_extensions,
            core::webview::set_alt_space_captured,
            read_pty_cwd,
            core::window::count_monitors,
            list_fonts,
            core::window::move_to_monitor,
            write_client_log,
            core::window::show_main_window,
            read_markdown,
            read_text_file,
            write_text_file,
            read_markdown_image,
            watch_markdown,
            unwatch_markdown,
        ])
        .setup(move |app| {
            // 다른 창(프로세스)이 저장한 설정을 알아차리도록 설정 파일을 지켜본다. 못 지켜봐도 앱은 그대로 쓴다
            match core::settings_watch::start_watch(app.handle(), settings_file.clone()) {
                Ok(watch) => { app.manage(watch); }
                Err(e) => eprintln!("설정 파일 감시를 시작하지 못했습니다: {}", e),
            }
            // WebView2 는 권한이 다른 프로세스끼리 데이터 폴더를 같이 쓸 수 없다
            let data_name = if elevation::is_elevated() { "webview-data-admin" } else { "webview-data" };
            let data_dir = app_dir.join(data_name);
            let _ = std::fs::create_dir_all(&data_dir);
            // 어느 쪽으로 열지 정해질 때까지 창을 숨긴다 (관리자 프로필이면 이 창은 보이지 않고 닫힌다)
            let window = tauri::WebviewWindowBuilder::new(app, "main", tauri::WebviewUrl::default())
                .title("Family Terminal")
                .visible(false)
                .focused(false)
                .inner_size(1100.0, 700.0)
                .min_inner_size(520.0, 320.0)
                .decorations(false)
                .data_directory(data_dir)
                .disable_drag_drop_handler()
                .build()?;
            allow_clipboard_read(&window);
            forward_dropped_files(&window, app.handle().clone());
            block_system_menu_key(&window, app.handle().clone(), app.state::<AltSpaceFlag>().inner().clone());
            // 화면이 끝내 준비되지 않아도 보이지 않는 프로세스로 남지 않게 한다
            std::thread::spawn(move || {
                std::thread::sleep(std::time::Duration::from_secs(30));
                let _ = window.show();
            });
            Ok(())
        })
        .build(tauri::generate_context!());

    match app {
        Ok(app) => app.run(|handle, event| {
            if let tauri::RunEvent::Exit = event {
                handle.state::<PtyManager>().kill_all_sessions();
            }
        }),
        Err(e) => system::write_log(&log_path, &format!("fatal: {}", e)),
    }
}
