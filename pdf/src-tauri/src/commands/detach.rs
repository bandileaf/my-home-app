use std::sync::Arc;
use tauri::Manager;
use crate::state::AppState;

#[tauri::command]
pub fn detach_tab(window: tauri::WebviewWindow, path: String) -> Result<(), String> {
    let pdf = std::path::Path::new(&path);
    if !pdf.is_file() || !path.to_lowercase().ends_with(".pdf") {
        return Err(format!("File not found: {}", path));
    }
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let mut command = std::process::Command::new(exe);
    command.arg("--detached");
    if let Ok(cursor) = window.cursor_position() {
        command.arg("--pos").arg(format!("{},{}", cursor.x.round() as i32, cursor.y.round() as i32));
    }
    command.arg(&path);
    command.spawn().map_err(|e| format!("Could not open a new window: {}", e))?;
    if let Some(state) = window.app_handle().try_state::<Arc<AppState>>() {
        state.log(&format!("detach_tab: 새 프로세스로 열기 path={}", path));
    }
    Ok(())
}
