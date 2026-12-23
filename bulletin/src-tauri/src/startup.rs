use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager};
use crate::state::AppState;
use crate::core::{db::DbClient, system::{self}, update};
use crate::modules::user;

pub async fn do_quit(app: AppHandle, state: Arc<AppState>) {
    if let Some(w) = app.get_webview_window("main") {
        if let Ok(size) = w.inner_size() {
            persist_window_bounds(&state, size.width, size.height).await;
        }
    }
    let guard = state.db.lock().await;
    let session_guard = state.session.lock().await;
    if let (Some(db), Some(session)) = (guard.as_ref(), session_guard.as_ref()) {
        let _ = user::set_offline(db, &session.user_id).await;
    }
    app.exit(0);
}

pub async fn persist_window_bounds(state: &Arc<AppState>, width: u32, height: u32) {
    let guard = state.db.lock().await;
    let session_guard = state.session.lock().await;
    if let (Some(db), Some(session)) = (guard.as_ref(), session_guard.as_ref()) {
        let _ = user::save_window_bounds(db, &session.user_id, width, height).await;
        state.log(&format!("win: bounds saved {}x{}", width, height));
    }
}

pub const KEEPALIVE_INTERVAL: std::time::Duration = std::time::Duration::from_secs(4 * 60 * 60);

pub async fn run_keepalive(state: Arc<AppState>) {
    loop {
        let settings = system::read_settings(&state.settings_path);
        if let Some(s) = settings {
            if s.admin && !s.supabase_web_url.is_empty() && !s.supabase_web_key.is_empty() {
                let url = format!("{}/rest/v1/", s.supabase_web_url.trim_end_matches('/'));
                match crate::core::http::http_get_with_apikey_status(&url, &s.supabase_web_key, 10_000).await {
                    Ok(code) => state.log(&format!("keepalive: ping {} -> {}", url, code)),
                    Err(e)   => state.log(&format!("keepalive: ping {} failed: {}", url, e)),
                }
            }
        }
        tokio::time::sleep(KEEPALIVE_INTERVAL).await;
    }
}

pub async fn init_db_and_session(state: Arc<AppState>, app: AppHandle) {
    let settings = match system::read_settings(&state.settings_path) {
        Some(s) if !s.supabase_url.is_empty() && !s.supabase_key.is_empty() => s,
        _ => { state.log("init: no supabase settings"); return; }
    };

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        let exe = std::env::current_exe().unwrap_or_default().to_string_lossy().to_string();
        if settings.autostart {
            let _ = std::process::Command::new("reg")
                .args(["add", "HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run",
                    "/v", "family_bulletin", "/t", "REG_SZ",
                    "/d", &format!("\"{}\" --autostart", exe), "/f"])
                .creation_flags(0x08000000).output();
        } else {
            let _ = std::process::Command::new("reg")
                .args(["delete", "HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run",
                    "/v", "family_bulletin", "/f"])
                .creation_flags(0x08000000).output();
        }
        state.log(&format!("autostart: {}", settings.autostart));
    }

    let db = DbClient::new(&settings.supabase_url, &settings.supabase_key);

    let ip = system::get_local_ip();
    let version = env!("CARGO_PKG_VERSION");

    let device_id = if !settings.device_id.is_empty() {
        settings.device_id.clone()
    } else {
        system::get_device_id().unwrap_or_else(|| "unknown".to_string())
    };

    const MAX_ATTEMPTS: u32 = 4;
    const RETRY_DELAY: std::time::Duration = std::time::Duration::from_secs(4);
    let mut last_err = String::new();
    let mut session_result = None;
    for attempt in 1..=MAX_ATTEMPTS {
        let net = system::describe_network_environment(&settings.supabase_url).await;
        state.log(&format!("network (attempt {}/{}): {}", attempt, MAX_ATTEMPTS, net));
        match user::upsert_user(&db, &state.hostname, ip.as_deref(), &device_id, Some(version)).await {
            Ok(session) => { session_result = Some(session); break; }
            Err(e) => {
                state.log(&format!("user upsert failed (attempt {}/{}): {}", attempt, MAX_ATTEMPTS, e));
                last_err = e;
                if attempt < MAX_ATTEMPTS {
                    tokio::time::sleep(RETRY_DELAY).await;
                }
            }
        }
    }

    match session_result {
        Some(session) => {
            state.log(&format!("user upsert 완료. userId={} alias={}", session.user_id, session.alias.as_deref().unwrap_or("null")));
            if let (Some(w), Some(win)) = (session.width, app.get_webview_window("main")) {
                if let Some(h) = session.height {
                    let _ = win.set_size(tauri::Size::Physical(tauri::PhysicalSize { width: w, height: h }));
                    state.log(&format!("win: restore size {}x{}", w, h));
                }
            }
            *state.session.lock().await = Some(session);
        }
        None => {
            state.log(&format!("user upsert giving up after {} attempts: {}", MAX_ATTEMPTS, last_err));
            *state.db_error.lock().await = Some(last_err);
            app.emit("refresh", ()).ok();
            return;
        }
    }

    *state.db.lock().await = Some(db);
    state.log("init: db ready");
    app.emit("refresh", ()).ok();

    let sp = state.settings_path.clone();
    let exe = std::env::current_exe().unwrap_or_default();
    let base_dir = exe.parent().unwrap_or(std::path::Path::new(".")).to_string_lossy().to_string();
    let log_fn = {
        let state = state.clone();
        move |msg: &str| state.log(msg)
    };
    let should_quit = update::run_update_check(&sp, &base_dir, &state.notify, log_fn).await;
    if should_quit {
        state.log("update: quitting for update");
        tokio::time::sleep(tokio::time::Duration::from_millis(1800)).await;
        app.exit(0);
    }
}
