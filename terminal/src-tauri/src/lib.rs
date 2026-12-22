mod core;

use core::profiles::{self, Profile};
use core::pty::{PtyEvent, PtyManager};
use core::elevation;
use core::launch;
use core::md_watch::{self, MdWatch};
use core::text_file;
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
struct LogPath(PathBuf);

// 창 이동 기록용: 이벤트가 이어지는 동안은 기다렸다가 멈춘 뒤 한 번만 남긴다
#[derive(Default)]
struct MoveTrace {
    events: std::sync::atomic::AtomicU64,
    app_move_at: std::sync::atomic::AtomicU64, // 앱이 마지막으로 옮긴 시각 (epoch ms)
}

fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

// 창의 위치·크기·모니터·배율을 한 줄로 적는다
fn describe_window(window: &tauri::WebviewWindow) -> String {
    let pos = window.outer_position().map(|p| format!("{},{}", p.x, p.y)).unwrap_or_else(|_| "?".into());
    let outer = window.outer_size().map(|s| format!("{}x{}", s.width, s.height)).unwrap_or_else(|_| "?".into());
    let inner = window.inner_size().map(|s| format!("{}x{}", s.width, s.height)).unwrap_or_else(|_| "?".into());
    let monitor = window.current_monitor().ok().flatten().map(|m| {
        let w = m.work_area();
        format!("모니터 위치 {},{} 배율 {} 작업영역 {},{} {}x{}", m.position().x, m.position().y, m.scale_factor(), w.position.x, w.position.y, w.size.width, w.size.height)
    }).unwrap_or_else(|| "모니터 ?".into());
    let maximized = window.is_maximized().unwrap_or(false);
    format!("위치 {} 바깥 {} 안쪽 {} 최대화 {} | {}", pos, outer, inner, maximized, monitor)
}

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
fn count_monitors(window: tauri::WebviewWindow) -> Result<usize, String> {
    Ok(window.available_monitors().map_err(|e| e.to_string())?.len())
}

// 창 전체(바깥 크기)가 작업 영역 안에 들어오게 크기를 줄이고 위치를 당긴다.
// set_size 는 틀을 뺀 안쪽 크기를 받으므로, 바깥 크기가 넘친 만큼만 안쪽에서 뺀다
fn clamp_into_area(window: &tauri::WebviewWindow, area: tauri::PhysicalRect<i32, u32>) -> Result<(), String> {
    let text = |e: tauri::Error| e.to_string();
    let outer = window.outer_size().map_err(text)?;
    let over_w = outer.width.saturating_sub(area.size.width);
    let over_h = outer.height.saturating_sub(area.size.height);
    if over_w > 0 || over_h > 0 {
        let inner = window.inner_size().map_err(text)?;
        window.set_size(tauri::PhysicalSize::new(inner.width.saturating_sub(over_w), inner.height.saturating_sub(over_h))).map_err(text)?;
    }
    let size = window.outer_size().map_err(text)?;
    let pos = window.outer_position().map_err(text)?;
    let max_x = area.position.x + area.size.width.saturating_sub(size.width) as i32;
    let max_y = area.position.y + area.size.height.saturating_sub(size.height) as i32;
    let x = pos.x.clamp(area.position.x, max_x.max(area.position.x));
    let y = pos.y.clamp(area.position.y, max_y.max(area.position.y));
    if x != pos.x || y != pos.y {
        window.set_position(tauri::PhysicalPosition::new(x, y)).map_err(text)?;
    }
    Ok(())
}

// 왼쪽부터 순서대로 step 칸 옆 모니터로 옮긴다 (1: 다음, -1: 이전). 끝이면 반대편 끝으로 돌아온다.
// 모니터마다 배율(DPI)이 달라서 크기를 배율 비로 환산하고, 크기를 먼저 맞춘 뒤 위치를 정한다
#[tauri::command]
async fn move_to_monitor(window: tauri::WebviewWindow, step: i32, log: State<'_, LogPath>, trace: State<'_, MoveTrace>) -> Result<(), String> {
    let text = |e: tauri::Error| e.to_string();
    trace.app_move_at.store(now_ms(), std::sync::atomic::Ordering::Relaxed);
    let mut monitors = window.available_monitors().map_err(text)?;
    if monitors.len() < 2 {
        return Ok(());
    }
    monitors.sort_by_key(|m| (m.position().x, m.position().y));
    let current = window.current_monitor().map_err(text)?.ok_or("no monitor")?;
    let index = monitors.iter().position(|m| m.position() == current.position()).unwrap_or(0);
    let from = *monitors[index].work_area();
    let to_monitor = &monitors[(index as i32 + step).rem_euclid(monitors.len() as i32) as usize];
    let to = *to_monitor.work_area();
    let maximized = window.is_maximized().map_err(text)?;
    system::write_log(&log.0, &format!("[앱 이동] 시작({}): {}", if step >= 0 { "다음" } else { "이전" }, describe_window(&window)));
    if maximized {
        window.unmaximize().map_err(text)?;
    }
    // 새 크기를 계산으로 먼저 구해서 처음부터 최종 위치로 보낸다 (중간에 다른 곳을 거치지 않는다).
    // 안쪽 크기는 논리 크기로 옮기고, 틀 두께는 배율 비로 환산한다
    // (바깥 크기를 안쪽 크기로 넣거나 물리 픽셀을 그대로 옮기면 건널 때마다 크기가 달라진다)
    let from_scale = monitors[index].scale_factor();
    let ratio = to_monitor.scale_factor() / from_scale;
    let inner = window.inner_size().map_err(text)?;
    let position = window.outer_position().map_err(text)?;
    let old_size = window.outer_size().map_err(text)?;
    let frame_w = (old_size.width.saturating_sub(inner.width) as f64 * ratio).round() as u32;
    let frame_h = (old_size.height.saturating_sub(inner.height) as f64 * ratio).round() as u32;
    let mut inner_w = (inner.width as f64 * ratio).round() as u32;
    let mut inner_h = (inner.height as f64 * ratio).round() as u32;
    // 새 모니터 작업 영역보다 크면 넘치는 만큼만 안쪽에서 줄인다
    inner_w = inner_w.min(to.size.width.saturating_sub(frame_w));
    inner_h = inner_h.min(to.size.height.saturating_sub(frame_h));
    let (outer_w, outer_h) = (inner_w + frame_w, inner_h + frame_h);
    // 위치는 Windows 기본 동작(Win+Shift+방향키)과 같은 규칙이다: 작업 영역 왼쪽 위에서 떨어진 거리를
    // 두 작업 영역의 크기 비율로 곱해서 옮기고, 넘치면 작업 영역 안으로 당긴다 (측정으로 확인한 규칙)
    let scale_x = to.size.width as f64 / from.size.width.max(1) as f64;
    let scale_y = to.size.height as f64 / from.size.height.max(1) as f64;
    let x = to.position.x + ((position.x - from.position.x) as f64 * scale_x).round() as i32;
    let y = to.position.y + ((position.y - from.position.y) as f64 * scale_y).round() as i32;
    system::write_log(&log.0, &format!("[앱 이동] 계산 목표: 위치 {},{} 바깥 {}x{} 안쪽 {}x{} (배율 비 {:.3}, 틀 {}x{})", x, y, outer_w, outer_h, inner_w, inner_h, ratio, frame_w, frame_h));
    window.set_position(tauri::PhysicalPosition::new(x, y)).map_err(text)?;
    window.set_size(tauri::PhysicalSize::new(inner_w, inner_h)).map_err(text)?;
    // 계산이 어긋났을 때만 바로잡는다
    std::thread::sleep(std::time::Duration::from_millis(80));
    clamp_into_area(&window, to)?;
    system::write_log(&log.0, &format!("[앱 이동] 끝: {}", describe_window(&window)));
    if maximized {
        window.maximize().map_err(text)?;
    }
    trace.app_move_at.store(now_ms(), std::sync::atomic::Ordering::Relaxed);
    Ok(())
}

// 처음 보일 때: 마우스가 있는 모니터(없으면 주 모니터)의 작업 영역 안에 들어오게 크기를 줄이고 가운데에 둔다
#[tauri::command]
fn show_main_window(window: tauri::WebviewWindow) -> Result<(), String> {
    let text = |e: tauri::Error| e.to_string();
    let cursor = window.cursor_position().ok();
    let monitors = window.available_monitors().map_err(text)?;
    let under_cursor = cursor.and_then(|c| {
        monitors.iter().find(|m| {
            let (p, s) = (m.position(), m.size());
            c.x >= p.x as f64 && c.x < (p.x + s.width as i32) as f64 && c.y >= p.y as f64 && c.y < (p.y + s.height as i32) as f64
        }).cloned()
    });
    // 탭을 끌어다 놓아 만든 창은 놓은 자리에서 시작한다 (그 자리가 있는 모니터의 작업 영역 안으로 당긴다)
    let args: Vec<String> = std::env::args().collect();
    if let Some((px, py)) = read_start_position(&args) {
        let at = monitors.iter().find(|m| {
            let (p, s) = (m.position(), m.size());
            px >= p.x && px < p.x + s.width as i32 && py >= p.y && py < p.y + s.height as i32
        });
        if let Some(monitor) = at {
            window.set_position(tauri::PhysicalPosition::new(px - 80, py - 16)).map_err(text)?;
            clamp_into_area(&window, *monitor.work_area())?;
            window.show().map_err(text)?;
            return window.set_focus().map_err(text);
        }
    }
    let target = under_cursor.or(window.primary_monitor().map_err(text)?).or_else(|| monitors.first().cloned());
    if let Some(monitor) = target {
        let area = *monitor.work_area();
        window.set_position(tauri::PhysicalPosition::new(area.position.x + 20, area.position.y + 20)).map_err(text)?;
        clamp_into_area(&window, area)?;
        let size = window.outer_size().map_err(text)?;
        let x = area.position.x + (area.size.width.saturating_sub(size.width) / 2) as i32;
        let y = area.position.y + (area.size.height.saturating_sub(size.height) / 2) as i32;
        window.set_position(tauri::PhysicalPosition::new(x, y)).map_err(text)?;
    }
    window.show().map_err(text)?;
    window.set_focus().map_err(text)
}

// "--이름 값" 꼴의 실행 인수에서 값을 읽는다
fn read_arg_value(args: &[String], name: &str) -> Option<String> {
    args.iter().position(|a| a == name).and_then(|i| args.get(i + 1)).cloned()
}

// "--pos x,y": 탭을 끌어다 놓은 화면 위치(실제 픽셀)
fn read_start_position(args: &[String]) -> Option<(i32, i32)> {
    let text = read_arg_value(args, "--pos")?;
    let (x, y) = text.split_once(',')?;
    Some((x.trim().parse().ok()?, y.trim().parse().ok()?))
}

#[tauri::command]
fn read_window_info() -> Value {
    let args: Vec<String> = std::env::args().collect();
    let profile = args.iter().position(|a| a == "--profile").and_then(|i| args.get(i + 1));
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

// 창에 끌어다 놓은 파일의 경로를 화면에 알린다.
// wry 의 드롭 처리는 창을 만들 때 있던 자식 창에만 걸리는데, 이 앱은 창을 숨긴 채 만들어서 드롭이 막힌다.
// 그래서 브라우저 드롭(HTML5)을 쓰고, 화면이 postMessageWithAdditionalObjects 로 넘긴 파일 객체에서 경로를 꺼낸다.
#[cfg(windows)]
fn forward_dropped_files(window: &tauri::WebviewWindow, app: AppHandle) {
    use tauri::Emitter;
    use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2File, ICoreWebView2WebMessageReceivedEventArgs2};
    use webview2_com::{take_pwstr, WebMessageReceivedEventHandler};
    use windows_core::{Interface, PWSTR};
    let _ = window.with_webview(move |webview| unsafe {
        let Ok(core) = webview.controller().CoreWebView2() else { return };
        let handler = WebMessageReceivedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()) };
            let Ok(args2) = args.cast::<ICoreWebView2WebMessageReceivedEventArgs2>() else { return Ok(()) };
            let Ok(objects) = args2.AdditionalObjects() else { return Ok(()) };
            let mut count = 0u32;
            objects.Count(&mut count)?;
            let mut paths: Vec<String> = Vec::new();
            for i in 0..count {
                let Ok(object) = objects.GetValueAtIndex(i) else { continue };
                let Ok(file) = object.cast::<ICoreWebView2File>() else { continue };
                let mut path = PWSTR::null();
                if file.Path(&mut path).is_ok() {
                    paths.push(take_pwstr(path));
                }
            }
            if !paths.is_empty() {
                let _ = app.emit("files-dropped", paths);
            }
            Ok(())
        }));
        let mut token = Default::default();
        let _ = core.add_WebMessageReceived(&handler, &mut token);
    });
}
#[cfg(not(windows))]
fn forward_dropped_files(_window: &tauri::WebviewWindow, _app: AppHandle) {}

// Alt+Space 는 Windows 가 창 시스템 메뉴(이전 크기로/이동/닫기...)를 여는 키다. 앱이 이 키를 쓰는 동안에는 그 메뉴를 막는다.
// 화면이 키 바인딩을 보고 켜고 끈다. 창 프로시저가 읽을 수 있도록 같은 플래그를 관리 상태(AltSpaceFlag)와 창 프로시저의 사용자 데이터가 함께 가진다
#[derive(Clone, Default)]
struct AltSpaceFlag(std::sync::Arc<std::sync::atomic::AtomicBool>);

#[tauri::command]
fn set_alt_space_captured(on: bool, flag: State<'_, AltSpaceFlag>) {
    flag.0.store(on, std::sync::atomic::Ordering::Relaxed);
}

#[cfg(windows)]
fn block_system_menu_key(window: &tauri::WebviewWindow, app: AppHandle, flag: AltSpaceFlag) {
    // 창 프로시저로 넘기는 데이터: 화면에 알릴 핸들(WebView2 는 Alt+Space 키 입력을 화면에 주지 않고 Windows 가 시스템 메뉴로 처리한다)과 켜짐 플래그
    struct AltSpaceHook { app: AppHandle, flag: AltSpaceFlag }
    use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
    use windows_sys::Win32::UI::Shell::{DefSubclassProc, SetWindowSubclass};
    const WM_SYSCOMMAND: u32 = 0x0112;
    const SC_KEYMENU: usize = 0xF100;

    unsafe extern "system" fn proc(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM, _id: usize, data: usize) -> LRESULT {
        // 키보드로 연 시스템 메뉴(SC_KEYMENU)이고 lParam 이 공백(' ')이면 Alt+Space
        if msg == WM_SYSCOMMAND && (wparam & 0xFFF0) == SC_KEYMENU && lparam == 0x20
            && (*(data as *const AltSpaceHook)).flag.0.load(std::sync::atomic::Ordering::Relaxed) {
            use tauri::Emitter;
            let _ = (*(data as *const AltSpaceHook)).app.emit("alt-space", ());
            return 0;
        }
        DefSubclassProc(hwnd, msg, wparam, lparam)
    }

    if let Ok(hwnd) = window.hwnd() {
        // 창이 사는 동안 계속 쓰이므로 돌려받지 않고 둔다 (창마다 하나)
        let hook = Box::into_raw(Box::new(AltSpaceHook { app, flag })) as usize;
        unsafe { SetWindowSubclass(hwnd.0 as HWND, Some(proc), 1, hook); }
    }
}
#[cfg(not(windows))]
fn block_system_menu_key(_window: &tauri::WebviewWindow, _app: AppHandle, _flag: AltSpaceFlag) {}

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
            set_alt_space_captured,
            read_pty_cwd,
            count_monitors,
            list_fonts,
            move_to_monitor,
            write_client_log,
            show_main_window,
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
