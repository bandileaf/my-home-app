use std::sync::Arc;
use tauri::{AppHandle, Manager, State};
use crate::state::AppState;
use crate::core::{system::{self, Settings}, window::{Page, sep, get_page_label}, notify::{self, PendingEvents}};
use crate::modules::chat;
use crate::startup::{quit_app_gracefully, init_app_session};

#[tauri::command]
pub async fn get_settings(state: State<'_, Arc<AppState>>) -> Result<Option<Settings>, String> {
    Ok(system::read_settings(&state.settings_path))
}

#[tauri::command]
pub async fn has_settings(state: State<'_, Arc<AppState>>) -> Result<bool, String> {
    Ok(std::path::Path::new(&state.settings_path).exists())
}

#[derive(serde::Serialize)]
pub struct DbStatus {
    ready: bool,
    error: Option<String>,
}

#[tauri::command]
pub async fn get_db_status(state: State<'_, Arc<AppState>>) -> Result<DbStatus, String> {
    Ok(DbStatus {
        ready: state.db.lock().await.is_some(),
        error: state.db_error.lock().await.clone(),
    })
}

#[tauri::command]
pub async fn retry_db_init(state: State<'_, Arc<AppState>>, app: AppHandle) -> Result<(), String> {
    *state.db_error.lock().await = None;
    let state = state.inner().clone();
    tauri::async_runtime::spawn(async move {
        init_app_session(state, app).await;
    });
    Ok(())
}

#[tauri::command]
pub fn hide_window(app: AppHandle, state: State<'_, Arc<AppState>>) {
    state.log(&sep("TO TRAY", '='));
    if let Some(w) = app.get_webview_window("main") { let _ = w.hide(); }
    state.window.set_visible(false);
}

#[tauri::command]
pub async fn quit_app(app: AppHandle, state: State<'_, Arc<AppState>>) -> Result<(), String> {
    quit_app_gracefully(app, state.inner().clone()).await;
    Ok(())
}

#[tauri::command]
pub fn show_window(app: AppHandle, state: State<'_, Arc<AppState>>) {
    state.log(&sep("FROM TRAY", '='));
    if let Some(w) = app.get_webview_window("main") {
        let monitor = w.current_monitor().ok().flatten()
            .and_then(|m| m.name().map(|s| s.to_string()));
        state.window.set_monitor(monitor);
        let _ = w.show();
        let _ = w.set_focus();
    }
    state.window.set_visible(true);
}

#[tauri::command]
pub fn set_active_page(state: State<'_, Arc<AppState>>, page: String) {
    state.log(&sep(&format!("ENTER {}", get_page_label(&page)), '-'));
    state.window.set_page(Page::from_str(&page));
}

#[tauri::command]
pub fn refresh_chat_page(state: State<'_, Arc<AppState>>, app: AppHandle) {
    chat::purge_and_refresh_chat(state.inner().clone(), app);
}

#[tauri::command]
pub fn take_toast_event(window: tauri::WebviewWindow, pending: State<'_, PendingEvents>) -> Option<notify::ToastEvent> {
    pending.0.lock().unwrap().remove(window.label())
}

#[tauri::command]
pub fn notify_toast_closed(window: tauri::WebviewWindow, state: State<'_, Arc<AppState>>) {
    let label = window.label().to_string();
    state.log(&format!("toast_closed cmd: label={}", label));
    state.notify.window_closed(label);
}

#[tauri::command]
pub fn write_front_log(msg: String, state: State<'_, Arc<AppState>>) {
    state.log(&format!("[front] {}", msg));
}
