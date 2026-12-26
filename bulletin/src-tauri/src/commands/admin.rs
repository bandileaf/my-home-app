use std::sync::Arc;
use tauri::{AppHandle, Manager, State};
use crate::state::AppState;
use crate::modules::admin;

#[tauri::command]
pub async fn scan_subnet(state: State<'_, Arc<AppState>>) -> Result<Vec<admin::DeviceStatus>, String> {
    admin::scan_subnet(state.port, &state.scan_prefix, None::<fn(String)>).await
}

#[tauri::command]
pub async fn fetch_client_log(state: State<'_, Arc<AppState>>, ip: String) -> Result<String, String> {
    admin::fetch_client_log(&ip, state.port).await
}

#[tauri::command]
pub async fn download_client_log(app: AppHandle, state: State<'_, Arc<AppState>>, ip: String, hostname: String) -> Result<String, String> {
    let text = admin::fetch_client_log(&ip, state.port).await?;
    let base = app.path().download_dir().map_err(|e| e.to_string())?;
    let folder: String = hostname.chars().map(|c| if r#"<>:"/\|?*"#.contains(c) { '_' } else { c }).collect();
    let dir = base.join(folder.trim());
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let name = format!("family_bulletin_{}.log", chrono::Local::now().format("%Y%m%d_%H%M%S"));
    let path = dir.join(name);
    std::fs::write(&path, text).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
pub async fn fetch_client_settings(state: State<'_, Arc<AppState>>, ip: String) -> Result<String, String> {
    admin::fetch_client_settings(&ip, state.port).await
}

#[tauri::command]
pub async fn send_client_settings(state: State<'_, Arc<AppState>>, ip: String, body: serde_json::Value) -> Result<serde_json::Value, String> {
    admin::send_settings(&ip, state.port, body).await
}

#[tauri::command]
pub async fn restart_client(state: State<'_, Arc<AppState>>, ip: String) -> Result<serde_json::Value, String> {
    admin::send_restart(&ip, state.port).await
}

#[tauri::command]
pub async fn update_client(state: State<'_, Arc<AppState>>, ip: String) -> Result<serde_json::Value, String> {
    admin::send_update(&ip, state.port).await
}

#[tauri::command]
pub async fn disable_client(state: State<'_, Arc<AppState>>, ip: String) -> Result<serde_json::Value, String> {
    admin::send_disable(&ip, state.port).await
}

#[tauri::command]
pub async fn enable_client(state: State<'_, Arc<AppState>>, ip: String) -> Result<serde_json::Value, String> {
    admin::send_enable(&ip, state.port).await
}
