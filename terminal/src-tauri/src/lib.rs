mod core;

use core::profiles::{self, Profile};
use core::pty::{PtyEvent, PtyManager};
use core::elevation;
use core::launch;
use core::settings;
use base64::{engine::general_purpose::STANDARD, Engine};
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
fn count_monitors(window: tauri::WebviewWindow) -> Result<usize, String> {
    Ok(window.available_monitors().map_err(|e| e.to_string())?.len())
}

// 왼쪽부터 순서대로 다음 모니터로 옮긴다. 끝이면 처음으로 돌아온다
#[tauri::command]
async fn move_to_next_monitor(window: tauri::WebviewWindow) -> Result<(), String> {
    let text = |e: tauri::Error| e.to_string();
    let mut monitors = window.available_monitors().map_err(text)?;
    if monitors.len() < 2 {
        return Ok(());
    }
    monitors.sort_by_key(|m| (m.position().x, m.position().y));
    let current = window.current_monitor().map_err(text)?.ok_or("no monitor")?;
    let index = monitors.iter().position(|m| m.position() == current.position()).unwrap_or(0);
    let from = *monitors[index].work_area();
    let to = *monitors[(index + 1) % monitors.len()].work_area();

    let maximized = window.is_maximized().map_err(text)?;
    if maximized {
        window.unmaximize().map_err(text)?;
    }
    let position = window.outer_position().map_err(text)?;
    let size = window.outer_size().map_err(text)?;
    let width = size.width.min(to.size.width);
    let height = size.height.min(to.size.height);
    let place = |pos: i32, start: i32, old_span: u32, new_start: i32, new_span: u32, length: u32, old_length: u32| {
        let room = old_span.saturating_sub(old_length).max(1) as f64;
        let ratio = ((pos - start) as f64 / room).clamp(0.0, 1.0);
        new_start + (ratio * new_span.saturating_sub(length) as f64) as i32
    };
    let x = place(position.x, from.position.x, from.size.width, to.position.x, to.size.width, width, size.width);
    let y = place(position.y, from.position.y, from.size.height, to.position.y, to.size.height, height, size.height);
    window.set_position(tauri::PhysicalPosition::new(x, y)).map_err(text)?;
    if width != size.width || height != size.height {
        window.set_size(tauri::PhysicalSize::new(width, height)).map_err(text)?;
    }
    if maximized {
        window.maximize().map_err(text)?;
    }
    Ok(())
}

#[tauri::command]
fn read_window_info() -> Value {
    let args: Vec<String> = std::env::args().collect();
    let profile = args.iter().position(|a| a == "--profile").and_then(|i| args.get(i + 1));
    serde_json::json!({ "elevated": elevation::is_elevated(), "profile": profile })
}

#[tauri::command]
fn open_elevated(profile_id: String) -> Result<(), String> {
    elevation::launch_elevated(&profile_id)
}

#[tauri::command]
fn read_icon(path: String) -> Result<String, String> {
    let file = PathBuf::from(&path);
    let ext = file.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
    let mime = match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "ico" => "image/x-icon",
        "svg" => "image/svg+xml",
        _ => return Err("지원하지 않는 이미지 형식".into()),
    };
    let size = std::fs::metadata(&file).map_err(|e| e.to_string())?.len();
    if size > 2 * 1024 * 1024 {
        return Err("이미지가 2MB 를 넘습니다".into());
    }
    let bytes = std::fs::read(&file).map_err(|e| e.to_string())?;
    Ok(format!("data:{};base64,{}", mime, STANDARD.encode(bytes)))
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
    manager: State<'_, PtyManager>,
) -> Result<u32, String> {
    // 명령줄은 UI 에서 받지 않고, 감지된 셸이거나 저장된 설정에 있는 프로필만 실행한다
    let saved = settings::load_settings(&path.0).unwrap_or(Value::Null);
    let resolved = launch::resolve_launch(&saved, &profile_id)?;
    manager.spawn_session(&resolved, cols, rows, channel)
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

/// 오른쪽 클릭 붙여넣기가 클립보드를 읽을 때 WebView2 가 묻는 "허용하시겠습니까" 창을 없앤다.
/// 클립보드 읽기 요청만 자동 허용하고, 다른 권한은 기본 동작(묻기)을 그대로 둔다.
#[cfg(windows)]
fn allow_clipboard_read(window: &tauri::WebviewWindow) {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        COREWEBVIEW2_PERMISSION_KIND, COREWEBVIEW2_PERMISSION_KIND_CLIPBOARD_READ,
        COREWEBVIEW2_PERMISSION_STATE_ALLOW,
    };
    use webview2_com::PermissionRequestedEventHandler;
    let _ = window.with_webview(|webview| unsafe {
        let Ok(core) = webview.controller().CoreWebView2() else { return };
        let handler = PermissionRequestedEventHandler::create(Box::new(|_, args| {
            if let Some(args) = args {
                let mut kind = COREWEBVIEW2_PERMISSION_KIND::default();
                if args.PermissionKind(&mut kind).is_ok() && kind == COREWEBVIEW2_PERMISSION_KIND_CLIPBOARD_READ {
                    args.SetState(COREWEBVIEW2_PERMISSION_STATE_ALLOW)?;
                }
            }
            Ok(())
        }));
        let mut token = Default::default();
        let _ = core.add_PermissionRequested(&handler, &mut token);
    });
}
#[cfg(not(windows))]
fn allow_clipboard_read(_window: &tauri::WebviewWindow) {}

pub fn run() {
    let app_dir = system::resolve_app_dir();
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
        .manage(SettingsPath(app_dir.join("terminal-settings.json")))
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
            read_icon,
            count_monitors,
            list_fonts,
            move_to_next_monitor,
        ])
        .setup(move |app| {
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
