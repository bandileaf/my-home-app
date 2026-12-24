use family_pdf_core::extract_page;
use std::sync::Arc;
use crate::state::AS;

#[tauri::command]
pub async fn save_page_pdf(path: String, page_index: u16, dest: String, state: AS<'_>) -> Result<(), String> {
    if !dest.to_lowercase().ends_with(".pdf") {
        return Err("The file name must end with .pdf".to_string());
    }
    let normalize = |p: &str| p.replace('/', "\\").to_lowercase();
    if normalize(&path) == normalize(&dest) {
        return Err("The extracted page cannot replace the original file.".to_string());
    }
    let state = Arc::clone(state.inner());
    let password = state.passwords.lock().unwrap().get(&path).cloned();
    state.log(&format!("save_page_pdf: 요청 path={} page={} dest={}", path, page_index, dest));
    let log_state = Arc::clone(&state);
    let result = tauri::async_runtime::spawn_blocking(move || {
        extract_page(&path, password.as_deref(), page_index, std::path::Path::new(&dest)).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?;
    match &result {
        Ok(()) => log_state.log("save_page_pdf: 완료"),
        Err(e) => log_state.log(&format!("save_page_pdf: 실패 {}", e)),
    }
    result
}
