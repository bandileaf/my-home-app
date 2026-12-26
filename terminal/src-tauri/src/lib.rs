mod core;

use core::profiles::{self, Profile};
use core::pty::{PtyEvent, PtyManager};
use core::elevation;
use core::launch;
use core::webview::{allow_clipboard_read, block_system_menu_key, forward_dropped_files, AltSpaceFlag};
use core::window::{describe_window, now_ms, MoveTrace};
use core::system::LogPath;
use core::args::read_arg_value;
use core::file_watch::{self, FileWatch};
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

#[tauri::command]
fn write_client_log(message: String, log: State<'_, LogPath>) {
    system::write_log(&log.0, &format!("[화면] {}", message));
}

#[tauri::command]
fn read_window_info() -> Value {
    let args: Vec<String> = std::env::args().collect();
    let profile = read_arg_value(&args, "--profile");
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

#[tauri::command]
fn detach_tab(window: tauri::WebviewWindow, kind: String, profile_id: String, path: String, cwd: String) -> Result<(), String> {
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

#[tauri::command]
async fn read_path_kinds(paths: Vec<String>) -> Result<Vec<u8>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        paths.iter().map(|p| match std::fs::metadata(p) {
            Ok(m) if m.is_dir() => 2,
            Ok(_) => 1,
            Err(_) => 0,
        }).collect()
    }).await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn open_path(path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || tauri_plugin_opener::open_path(path, None::<&str>).map_err(|e| e.to_string()))
        .await.map_err(|e| e.to_string())?
}

#[tauri::command]
async fn open_with(program: String, target: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || core::launch::spawn_program(&program, &target))
        .await.map_err(|e| e.to_string())?
}

#[tauri::command]
fn read_markdown(path: String, exts: State<'_, core::open_ext::OpenExtensions>) -> Result<String, String> {
    if !exts.is_markdown(std::path::Path::new(&path)) { return Err("설정의 마크다운 확장자 목록에 없는 파일입니다".into()) }
    file_watch::read_text(&path)
}

#[tauri::command]
fn read_text_file(path: String, encoding: Option<String>, exts: State<'_, core::open_ext::OpenExtensions>) -> Result<tauri::ipc::Response, String> {
    if !exts.is_json(std::path::Path::new(&path)) { return Err("설정의 JSON 확장자 목록에 없는 파일입니다".into()) }
    text_file::read(&path, encoding.as_deref()).map(tauri::ipc::Response::new)
}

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
    file_watch::read_image(&md_path, &src)
}

#[tauri::command]
fn watch_file(path: String, app: AppHandle, watch: State<'_, FileWatch>) -> Result<(), String> {
    watch.watch(&app, &path)
}

#[tauri::command]
fn unwatch_file(path: String, watch: State<'_, FileWatch>) {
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
    let saved = settings::load_settings(&path.0).unwrap_or(Value::Null);
    let mut resolved = launch::resolve_launch(&saved, &profile_id)?;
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

#[tauri::command]
fn set_open_extensions(markdown: Vec<String>, json: Vec<String>, exts: State<'_, core::open_ext::OpenExtensions>) {
    exts.set(markdown, json);
}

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
    let log_path = app_dir.join("Cache").join("log").join("family_terminal.log");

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
        .manage(FileWatch::default())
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
            read_path_kinds,
            open_path,
            open_with,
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
            watch_file,
            unwatch_file,
        ])
        .setup(move |app| {
            match core::settings_watch::start_watch(app.handle(), settings_file.clone()) {
                Ok(watch) => { app.manage(watch); }
                Err(e) => eprintln!("설정 파일 감시를 시작하지 못했습니다: {}", e),
            }
            let data_name = if elevation::is_elevated() { "webview-data-admin" } else { "webview-data" };
            let data_dir = get_webview_dir(&app_dir, data_name);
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

/// 모든 앱이 `<exe 폴더>\Cache\<name>` 를 공유한다.
/// 옛 위치(`<exe 폴더>\<name>`)가 있으면 옮기고, 다른 프로세스가 잡고 있어 옮기지 못하면 옛 폴더를 그대로 쓴다.
fn get_webview_dir(app_dir: &std::path::Path, name: &str) -> std::path::PathBuf {
    let new_dir = app_dir.join("Cache").join(name);
    let old_dir = app_dir.join(name);
    if !new_dir.exists() && old_dir.exists() {
        let _ = std::fs::create_dir_all(app_dir.join("Cache"));
        if std::fs::rename(&old_dir, &new_dir).is_err() {
            return old_dir;
        }
    }
    let _ = std::fs::create_dir_all(&new_dir);
    new_dir
}
