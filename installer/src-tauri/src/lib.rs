mod core;

use core::github::{fetch_releases, pick_latest, Remote};
use core::install::{self, is_installed};
use core::registry::{find_app, list_apps};
use core::settings::{load_settings, save_settings, Settings};
use core::version::{is_newer_tag, show_tag};
use serde::Serialize;
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::Duration;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, State};

const LOG_MAX_BYTES: u64 = 1_048_576;

pub struct AppState {
    exe_dir: PathBuf,
    settings_path: PathBuf,
    settings: Mutex<Settings>,
    remote: Mutex<HashMap<String, Remote>>,
    last_checked: Mutex<String>,
    busy: Mutex<HashSet<String>>,
    cancel: Mutex<HashSet<String>>,
    log_path: PathBuf,
}

#[derive(Serialize)]
struct AppStatus {
    key: String,
    name: String,
    exe: String,
    color: String,
    installed: Option<String>,
    /// 설치되어 있는데 어떤 태그를 설치했는지 기록이 없으면 false (알 수 없음)
    installed_known: bool,
    latest: Option<String>,
    /// latest | update | missing | unknown
    state: String,
    busy: bool,
    auto: bool,
}

#[derive(Serialize)]
struct Overview {
    apps: Vec<AppStatus>,
    repo: String,
    last_checked: String,
    install_dir: String,
    interval_min: u32,
    auto_count: usize,
}

#[derive(Serialize, Clone)]
struct ProgressEvent {
    key: String,
    pct: u8,
    status: String,
    detail: String,
}

fn get_install_dir(state: &AppState) -> PathBuf {
    let dir = state.settings.lock().unwrap().install_dir.clone();
    if dir.trim().is_empty() { state.exe_dir.clone() } else { PathBuf::from(dir) }
}

fn push_log(_app: &AppHandle, state: &AppState, msg: &str) {
    use std::io::Write;
    let line = format!("[{}] {}\n", chrono::Local::now().format("%Y-%m-%d %H:%M:%S"), msg);
    if let Some(dir) = state.log_path.parent() { let _ = std::fs::create_dir_all(dir); }
    if std::fs::metadata(&state.log_path).map(|m| m.len() > LOG_MAX_BYTES).unwrap_or(false) {
        let _ = std::fs::rename(&state.log_path, state.log_path.with_extension("log.old"));
    }
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(&state.log_path) {
        let _ = f.write_all(line.as_bytes());
    }
}

fn build_overview(state: &AppState) -> Overview {
    let settings = state.settings.lock().unwrap().clone();
    let dir = get_install_dir(state);
    let remote = state.remote.lock().unwrap().clone();
    let busy = state.busy.lock().unwrap().clone();

    let apps: Vec<AppStatus> = list_apps()
        .into_iter()
        .map(|def| {
            let present = def.key == "installer" || is_installed(&def, &dir);
            let recorded = settings.installed_tags.get(&def.key).map(|t| t.as_str());
            let installed = if present {
                Some(recorded.map(show_tag).unwrap_or_else(|| "Unknown".to_string()))
            } else {
                None
            };
            let latest = remote.get(&def.key).map(|r| show_tag(&r.tag));
            let state_name = match (present, remote.get(&def.key)) {
                (false, _) => "missing",
                (true, None) => "unknown",
                (true, Some(r)) => if is_newer_tag(recorded, &r.tag) { "update" } else { "latest" },
            };
            AppStatus {
                busy: busy.contains(&def.key),
                auto: settings.auto_update.get(&def.key).copied().unwrap_or(false),
                key: def.key,
                name: def.name,
                exe: def.exe,
                color: def.color,
                installed,
                installed_known: recorded.is_some(),
                latest,
                state: state_name.to_string(),
            }
        })
        .collect();

    let auto_count = apps.iter().filter(|a| a.auto).count();
    Overview {
        apps,
        repo: settings.repo,
        last_checked: state.last_checked.lock().unwrap().clone(),
        install_dir: dir.to_string_lossy().to_string(),
        interval_min: settings.check_interval_min,
        auto_count,
    }
}

async fn check_remote(app: &AppHandle, state: &AppState) -> Result<(), String> {
    let (repo, include_pre) = {
        let s = state.settings.lock().unwrap();
        (s.repo.clone(), s.include_prerelease)
    };
    push_log(app, state, &format!("Checking releases: {}", repo));
    let releases = fetch_releases(&repo).await?;
    let mut found = 0;
    {
        let mut remote = state.remote.lock().unwrap();
        remote.clear();
        for def in list_apps() {
            if let Some(r) = pick_latest(&releases, &def.key, include_pre) {
                remote.insert(def.key, r);
                found += 1;
            }
        }
    }
    *state.last_checked.lock().unwrap() = chrono::Local::now().format("%H:%M").to_string();
    push_log(app, state, &format!("{} releases found, latest tag known for {} apps", releases.len(), found));
    let _ = app.emit("installer://overview", ());
    Ok(())
}

async fn run_install(app: &AppHandle, state: &AppState, key: &str) -> Result<(), String> {
    let def = find_app(key).ok_or("Unknown app")?;
    let remote = state
        .remote
        .lock()
        .unwrap()
        .get(key)
        .cloned()
        .ok_or("No release info. Check for updates first")?;
    if !state.busy.lock().unwrap().insert(key.to_string()) {
        return Err("Already in progress".to_string());
    }
    state.cancel.lock().unwrap().remove(key);
    let _ = app.emit("installer://overview", ());

    // installer 자신은 항상 지금 실행 중인 exe 가 있는 폴더를 교체한다
    let dir = if key == "installer" { state.exe_dir.clone() } else { get_install_dir(state) };
    push_log(app, state, &format!("Install started: {} {}", def.name, remote.tag));

    let report = |pct: u8, status: &str, detail: &str| {
        let _ = app.emit(
            "installer://progress",
            ProgressEvent { key: key.to_string(), pct, status: status.to_string(), detail: detail.to_string() },
        );
    };
    let cancelled = || state.cancel.lock().unwrap().contains(key);

    let result = install::install_app(&def, &remote, &dir, &report, &cancelled).await;
    state.busy.lock().unwrap().remove(key);
    state.cancel.lock().unwrap().remove(key);

    match result {
        Ok(outcome) => {
            let note = if outcome.was_running { " (restarted)" } else { "" };
            {
                let mut s = state.settings.lock().unwrap();
                s.installed_tags.insert(key.to_string(), remote.tag.clone());
                let _ = save_settings(&state.settings_path, &s);
            }
            push_log(app, state, &format!("Install finished: {} {}{}", def.name, remote.tag, note));
            let _ = app.emit("installer://overview", ());
            if key == "installer" {
                install::launch_exe_later(&dir.join(&def.exe));
                app.exit(0);
            }
            Ok(())
        }
        Err(e) => {
            push_log(app, state, &format!("{} failed: {}", def.name, e));
            let _ = app.emit("installer://overview", ());
            Err(e)
        }
    }
}

async fn run_update_all(app: &AppHandle, state: &AppState) {
    let keys: Vec<String> = build_overview(state)
        .apps
        .into_iter()
        .filter(|a| a.state == "update" && !a.busy && a.key != "installer")
        .map(|a| a.key)
        .collect();
    for key in keys {
        let _ = run_install(app, state, &key).await;
    }
    // installer 자신은 마지막에 (교체 후 재시작되므로)
    let self_update = build_overview(state)
        .apps
        .iter()
        .any(|a| a.key == "installer" && a.state == "update" && !a.busy);
    if self_update {
        let _ = run_install(app, state, "installer").await;
    }
}

#[tauri::command]
fn get_overview(state: State<'_, AppState>) -> Overview {
    build_overview(&state)
}

#[tauri::command]
async fn check_updates(app: AppHandle, state: State<'_, AppState>) -> Result<Overview, String> {
    if let Err(e) = check_remote(&app, &state).await {
        push_log(&app, &state, &e);
        return Err(e);
    }
    Ok(build_overview(&state))
}

#[tauri::command]
async fn install_app(app: AppHandle, state: State<'_, AppState>, key: String) -> Result<(), String> {
    run_install(&app, &state, &key).await
}

#[tauri::command]
async fn update_all(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    run_update_all(&app, &state).await;
    Ok(())
}

#[tauri::command]
fn cancel_install(state: State<'_, AppState>, key: String) {
    state.cancel.lock().unwrap().insert(key);
}

#[tauri::command]
fn remove_app(app: AppHandle, state: State<'_, AppState>, key: String) -> Result<(), String> {
    let def = find_app(&key).ok_or("Unknown app")?;
    let dir = get_install_dir(&state);
    install::remove_app(&def, &dir)?;
    {
        let mut s = state.settings.lock().unwrap();
        s.installed_tags.remove(&key);
        let _ = save_settings(&state.settings_path, &s);
    }
    push_log(&app, &state, &format!("Removed {}", def.name));
    let _ = app.emit("installer://overview", ());
    Ok(())
}

#[tauri::command]
fn get_settings(state: State<'_, AppState>) -> Settings {
    state.settings.lock().unwrap().clone()
}

#[tauri::command]
fn save_app_settings(app: AppHandle, state: State<'_, AppState>, settings: Settings) -> Result<(), String> {
    save_settings(&state.settings_path, &settings)?;
    let autostart = settings.autostart;
    *state.settings.lock().unwrap() = settings;
    apply_autostart(&state.exe_dir, autostart);
    let _ = app.emit("installer://overview", ());
    Ok(())
}

fn apply_autostart(exe_dir: &std::path::Path, enable: bool) {
    use winreg::enums::{HKEY_CURRENT_USER, KEY_SET_VALUE};
    use winreg::RegKey;
    let run = RegKey::predef(HKEY_CURRENT_USER)
        .open_subkey_with_flags("Software\\Microsoft\\Windows\\CurrentVersion\\Run", KEY_SET_VALUE);
    let Ok(run) = run else { return };
    if enable {
        let exe = exe_dir.join("family_installer.exe");
        let _ = run.set_value("family_installer", &format!("\"{}\" --hidden", exe.display()));
    } else {
        let _ = run.delete_value("family_installer");
    }
}

/// 모든 앱이 `<exe 폴더>\Cache\webview-data` 를 공유한다.
/// 옛 위치(`<exe 폴더>\webview-data`)가 있으면 옮기고, 다른 프로세스가 잡고 있어 옮기지 못하면 옛 폴더를 그대로 쓴다.
fn get_webview_dir(app_dir: &std::path::Path) -> PathBuf {
    let new_dir = app_dir.join("Cache").join("webview-data");
    let old_dir = app_dir.join("webview-data");
    if !new_dir.exists() && old_dir.exists() {
        let _ = std::fs::create_dir_all(app_dir.join("Cache"));
        if std::fs::rename(&old_dir, &new_dir).is_err() {
            return old_dir;
        }
    }
    let _ = std::fs::create_dir_all(&new_dir);
    new_dir
}

fn show_main_window(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.show();
        let _ = w.unminimize();
        let _ = w.set_focus();
    }
}

fn start_auto_check(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(3)).await;
        let mut elapsed_min: u64 = u64::MAX;
        loop {
            let interval = {
                let state = app.state::<AppState>();
                let v = state.settings.lock().unwrap().check_interval_min as u64;
                v
            };
            if interval > 0 && elapsed_min >= interval {
                elapsed_min = 0;
                let state = app.state::<AppState>();
                if check_remote(&app, &state).await.is_ok() {
                    let targets: Vec<String> = build_overview(&state)
                        .apps
                        .into_iter()
                        .filter(|a| a.state == "update" && a.auto && !a.busy)
                        .map(|a| a.key)
                        .collect();
                    for key in targets {
                        let _ = run_install(&app, &state, &key).await;
                    }
                }
            }
            tokio::time::sleep(Duration::from_secs(60)).await;
            elapsed_min = elapsed_min.saturating_add(1);
        }
    });
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_main_window(app)))
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            get_overview,
            check_updates,
            install_app,
            update_all,
            cancel_install,
            remove_app,
            get_settings,
            save_app_settings,
        ])
        .setup(|app| {
            let exe_dir = std::env::current_exe()
                .ok()
                .and_then(|p| p.parent().map(|d| d.to_path_buf()))
                .unwrap_or_else(|| PathBuf::from("."));
            let settings_path = exe_dir.join("installer-settings.json");
            let settings = load_settings(&settings_path);
            if !settings_path.exists() {
                let _ = save_settings(&settings_path, &settings);
            }
            // 이전 자기 교체에서 남은 파일 정리
            let _ = std::fs::remove_file(exe_dir.join("family_installer.exe.bak"));

            app.manage(AppState {
                exe_dir: exe_dir.clone(),
                settings_path,
                settings: Mutex::new(settings),
                remote: Mutex::new(HashMap::new()),
                last_checked: Mutex::new(String::new()),
                busy: Mutex::new(HashSet::new()),
                cancel: Mutex::new(HashSet::new()),
                log_path: exe_dir.join("Cache").join("log").join("family_installer.log"),
            });

            let hidden = std::env::args().any(|a| a == "--hidden");
            tauri::WebviewWindowBuilder::new(app, "main", tauri::WebviewUrl::App("index.html".into()))
                .title("Family Installer")
                .inner_size(1040.0, 680.0)
                .min_inner_size(860.0, 560.0)
                .decorations(false)
                .visible(!hidden)
                .data_directory(get_webview_dir(&exe_dir))
                .build()?;

            let open_item = MenuItem::with_id(app, "open", "Open", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open_item, &quit_item])?;
            let mut tray = TrayIconBuilder::new()
                .tooltip("Family Installer")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "open" => show_main_window(app),
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                        show_main_window(tray.app_handle());
                    }
                });
            if let Some(icon) = app.default_window_icon() {
                tray = tray.icon(icon.clone());
            }
            tray.build(app)?;

            start_auto_check(app.handle().clone());
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running family_installer");
}
