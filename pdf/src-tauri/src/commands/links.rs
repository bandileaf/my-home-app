use family_pdf_core::PageLink;
use std::sync::Arc;
use crate::state::AS;

#[tauri::command]
pub async fn list_page_links(path: String, page_index: usize, state: AS<'_>) -> Result<Vec<PageLink>, String> {
    let state = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let guard = state.docs.lock().unwrap();
        let doc = guard.get(&path).ok_or("No document is open")?;
        doc.list_page_links(page_index).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn open_link(uri: String) -> Result<(), String> {
    let lower = uri.to_lowercase();
    if !(lower.starts_with("http://") || lower.starts_with("https://")) {
        return Err("Only http and https links can be opened.".to_string());
    }
    std::process::Command::new("rundll32")
        .arg("url.dll,FileProtocolHandler")
        .arg(&uri)
        .spawn()
        .map(|_| ())
        .map_err(|e| e.to_string())
}
