mod core;
mod modules;
mod commands;
mod state;
mod startup;
mod control;
mod test_control;

use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::Mutex;
use tauri::Manager;
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::menu::{Menu, MenuItem};

pub use state::{AppState, TestHandle};
use core::{system::{self}, window::{WindowState, sep}, notify::{self, PendingEvents}, scheduler::{self}};
use startup::{quit_app_gracefully, init_app_session, save_window_size, ping_supabase_loop};
use control::serve_control_http;
use test_control::serve_test_control_http;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let webview_data_dir = {
        let exe = std::env::current_exe().unwrap_or_default();
        let dir = exe.parent().unwrap_or(std::path::Path::new(".")).to_path_buf();
        prepare_webview_dir(&dir, "webview-data")
    };
    let settings_path = {
        let exe = std::env::current_exe().unwrap_or_default();
        let dir = exe.parent().unwrap_or(std::path::Path::new("."));
        system::rename_settings_file(dir);
        dir.join("bulletin-settings.json").to_string_lossy().to_string()
    };
    let log_path = {
        let exe = std::env::current_exe().unwrap_or_default();
        let dir = exe.parent().unwrap_or(std::path::Path::new("."));
        let log_dir = dir.join("Cache").join("log");
        let _ = std::fs::create_dir_all(&log_dir);
        log_dir.join(format!("{}.log", env!("CARGO_PKG_NAME"))).to_string_lossy().to_string()
    };
    let cli_args: Vec<String> = std::env::args().collect();
    if cli_args.iter().any(|a| a == "--update_ver" || a.starts_with("--update_ver=")) {
        let tag = system::read_arg_value(&cli_args, "--update_ver").unwrap_or_default();
        let code = match system::write_release_tag(&settings_path, &tag) {
            Ok(()) => { system::log(&log_path, &format!("update_ver: hub.tag set to {}", tag.trim())); 0 }
            Err(e) => { system::log(&log_path, &format!("update_ver: failed — {}", e)); 1 }
        };
        std::process::exit(code);
    }
    let hostname = system::get_hostname();
    let device_id = system::get_device_id().unwrap_or_else(|| "unknown".to_string());

    let reason_path = {
        let exe = std::env::current_exe().unwrap_or_default();
        let dir = exe.parent().unwrap_or(std::path::Path::new("."));
        dir.join(".restart_reason").to_string_lossy().to_string()
    };
    let startup_reason = if let Ok(r) = std::fs::read_to_string(&reason_path) {
        let _ = std::fs::remove_file(&reason_path);
        match r.trim() {
            "admin-reboot" => "원격 재시작".to_string(),
            "update"       => "원격 업데이트 재시작".to_string(),
            other          => other.to_string(),
        }
    } else {
        let args: Vec<String> = std::env::args().collect();
        let reason_flag = args.iter().find(|a| a.starts_with("--reason=")).map(|a| a.trim_start_matches("--reason="));
        if args.contains(&"--autostart".to_string())       { "PC 부팅 자동 실행".to_string() }
        else if args.contains(&"--post-update".to_string()) { "업데이트 완료 재시작".to_string() }
        else if args.contains(&"--post-restart".to_string()){ "재시작".to_string() }
        else if reason_flag == Some("remote-restart")       { "원격 재시작".to_string() }
        else if reason_flag == Some("remote-update")        { "원격 업데이트 재시작".to_string() }
        else                                                { "수동 실행".to_string() }
    };

    let tag = system::read_settings(&settings_path).and_then(|s| s.tag).unwrap_or_else(|| "(none)".to_string());
    system::log(&log_path, &format!("SESSION START pid={} tag={} reason={} build={}", std::process::id(), tag, startup_reason, env!("GIT_DESCRIBE")));

    let (notify_queue, notify_rx) = notify::create();
    let sched = scheduler::create(log_path.clone());

    let net = system::read_settings(&settings_path).unwrap_or_else(system::default_settings);
    let state = Arc::new(AppState {
        settings_path,
        log_path,
        device_id,
        port: net.port,
        bind: net.bind,
        scan_prefix: net.scan_prefix,
        hostname,
        db: Mutex::new(None),
        db_error: Mutex::new(None),
        session: Mutex::new(None),
        window: WindowState::new(),
        notify: notify_queue,
        sched: sched.clone(),
        shared_files: Mutex::new(HashMap::new()),
    });

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.show();
                let _ = win.set_focus();
            }
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(state.clone())
        .manage(PendingEvents(std::sync::Mutex::new(std::collections::HashMap::new())))
        .manage(TestHandle(std::sync::Mutex::new(None)))
        .setup(move |app| {
            let handle = app.handle().clone();

            app.manage(sched.clone());

            tauri::async_runtime::spawn(notify::consume_notify_queue(
                notify_rx, handle.clone(), state.log_path.clone(), webview_data_dir.clone(),
            ));

            let macs = system::get_mac_addresses();
            let ip = system::get_local_ip().unwrap_or_else(|| "null".to_string());
            state.log(&format!("identity: deviceId={} hostname={} mac=[{}] ip={}", state.device_id, state.hostname, macs.join(", "), ip));
            let has_settings = std::path::Path::new(&state.settings_path).exists();
            state.log(&format!("bulletin-settings.json: {}", if has_settings { "있음" } else { "없음 — 관리자 대기 모드" }));

            let state_init = state.clone();
            let state_ctrl = state.clone();
            let handle_ctrl = handle.clone();
            let state_test_ctrl = state.clone();
            let handle_test_ctrl = handle.clone();

            let open_item = MenuItem::with_id(app, "open", "열기", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "종료", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open_item, &quit_item])?;
            TrayIconBuilder::new()
                .icon(app.default_window_icon().unwrap().clone())
                .tooltip("Family Bulletin")
                .menu(&menu)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "open" => {
                        if let Some(w) = app.get_webview_window("main") { let _ = w.show(); let _ = w.set_focus(); }
                        if let Some(s) = app.try_state::<Arc<AppState>>() { s.window.set_visible(true); }
                    }
                    "quit" => {
                        let app = app.clone();
                        tauri::async_runtime::spawn(async move {
                            let state = app.try_state::<Arc<AppState>>().map(|s| s.inner().clone());
                            match state {
                                Some(state) => quit_app_gracefully(app, state).await,
                                None => app.exit(0),
                            }
                        });
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                        let app = tray.app_handle();
                        if let Some(w) = app.get_webview_window("main") { let _ = w.show(); let _ = w.set_focus(); }
                        if let Some(s) = app.try_state::<Arc<AppState>>() { s.window.set_visible(true); }
                    }
                })
                .build(app)?;

            tauri::WebviewWindowBuilder::new(app, "main", tauri::WebviewUrl::default())
                .title("family_bulletin")
                .inner_size(800.0, 600.0)
                .decorations(false)
                .visible(false)
                .data_directory(webview_data_dir)
                .build()?;

            if let Some(w) = app.get_webview_window("main") {
                let w2 = w.clone();
                let state_win = state.clone();
                w.on_window_event(move |event| {
                    if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                        api.prevent_close();
                        state_win.log(&sep("TO TRAY", '='));
                        if let Ok(size) = w2.inner_size() {
                            let state = state_win.clone();
                            tauri::async_runtime::spawn(async move {
                                save_window_size(&state, size.width, size.height).await;
                            });
                        }
                        let _ = w2.hide();
                        state_win.window.set_visible(false);
                    }
                });
                if !has_settings {
                    let _ = w.show();
                    state.window.set_visible(true);
                }
            }

            tauri::async_runtime::spawn(async move {
                init_app_session(state_init, handle.clone()).await;
            });

            tauri::async_runtime::spawn(async move {
                serve_control_http(state_ctrl, handle_ctrl).await;
            });

            tauri::async_runtime::spawn(async move {
                serve_test_control_http(state_test_ctrl, handle_test_ctrl).await;
            });

            let state_keepalive = state.clone();
            tauri::async_runtime::spawn(async move {
                ping_supabase_loop(state_keepalive).await;
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::notice::list_notices,
            commands::notice::create_notice,
            commands::notice::create_notice_reply,
            commands::notice::cast_notice_vote,
            commands::notice::update_notice,
            commands::notice::delete_notice,
            commands::files::share_notice_files,
            commands::files::add_notice_files,
            commands::files::mark_notice_downloaded,
            commands::liar::get_liar_room,
            commands::liar::join_liar_room,
            commands::liar::leave_liar_room,
            commands::liar::toggle_liar_ready,
            commands::liar::open_liar_voting,
            commands::liar::cast_liar_vote,
            commands::liar::list_liar_messages,
            commands::liar::send_liar_message,
            commands::liar::reset_liar_game,
            commands::chat::list_chat_messages,
            commands::chat::send_chat_message,
            commands::chat::delete_chat_message,
            commands::chat::mark_messages_read,
            commands::system::refresh_chat_page,
            commands::files::share_chat_file,
            commands::files::download_shared_file,
            commands::calendar::list_schedules,
            commands::calendar::create_schedule,
            commands::calendar::delete_schedule,
            commands::user::get_session,
            commands::user::list_users,
            commands::user::save_alias,
            commands::user::save_avatar,
            commands::system::hide_window,
            commands::system::show_window,
            commands::system::quit_app,
            commands::system::set_active_page,
            commands::system::take_toast_event,
            commands::system::notify_toast_closed,
            commands::system::write_front_log,
            commands::system::get_settings,
            commands::system::has_settings,
            commands::system::get_db_status,
            commands::system::retry_db_init,
            commands::admin::scan_subnet,
            commands::admin::fetch_client_log,
            commands::admin::download_client_log,
            commands::admin::fetch_client_settings,
            commands::admin::send_client_settings,
            commands::admin::restart_client,
            commands::admin::update_client,
            commands::admin::disable_client,
            commands::admin::enable_client,
        ])
        .run(tauri::generate_context!())
        .expect("error running app");
}

fn prepare_webview_dir(app_dir: &std::path::Path, name: &str) -> std::path::PathBuf {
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
