use crate::modules::admin;

#[tauri::command]
pub async fn scan_subnet() -> Result<Vec<admin::DeviceStatus>, String> {
    admin::scan_subnet(None::<fn(String)>).await
}

#[tauri::command]
pub async fn fetch_client_log(ip: String) -> Result<String, String> {
    admin::fetch_client_log(&ip).await
}

#[tauri::command]
pub async fn fetch_client_settings(ip: String) -> Result<String, String> {
    admin::fetch_client_settings(&ip).await
}

#[tauri::command]
pub async fn send_client_settings(ip: String, body: serde_json::Value) -> Result<serde_json::Value, String> {
    admin::send_settings(&ip, body).await
}

#[tauri::command]
pub async fn restart_client(ip: String) -> Result<serde_json::Value, String> {
    admin::send_restart(&ip).await
}

#[tauri::command]
pub async fn update_client(ip: String) -> Result<serde_json::Value, String> {
    admin::send_update(&ip).await
}

#[tauri::command]
pub async fn disable_client(ip: String) -> Result<serde_json::Value, String> {
    admin::send_disable(&ip).await
}

#[tauri::command]
pub async fn enable_client(ip: String) -> Result<serde_json::Value, String> {
    admin::send_enable(&ip).await
}
