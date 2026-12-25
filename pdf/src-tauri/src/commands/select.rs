use family_pdf_core::SelectedText;
use std::sync::Arc;
use crate::state::AS;

#[tauri::command]
pub async fn select_page_text(path: String, page_index: usize, x1: f32, y1: f32, x2: f32, y2: f32, state: AS<'_>) -> Result<SelectedText, String> {
    let state = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let guard = state.docs.lock().unwrap();
        let doc = guard.get(&path).ok_or("No document is open")?;
        doc.select_text(page_index, (x1, y1), (x2, y2)).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}
