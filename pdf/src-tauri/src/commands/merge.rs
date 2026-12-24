use family_pdf_core::merge_documents;
use std::sync::Arc;
use crate::state::AS;

#[tauri::command]
pub async fn merge_pdfs(paths: Vec<String>, output: String, state: AS<'_>) -> Result<usize, String> {
    if paths.len() < 2 {
        return Err("Select at least two files to merge.".to_string());
    }
    if !output.to_lowercase().ends_with(".pdf") {
        return Err("The merged file must end with .pdf".to_string());
    }
    let normalize = |p: &str| p.replace('/', "\\").to_lowercase();
    let target = normalize(&output);
    if paths.iter().any(|p| normalize(p) == target) {
        return Err("The merged file cannot replace one of the files being merged.".to_string());
    }
    let state = Arc::clone(state.inner());
    let inputs: Vec<(String, Option<String>)> = {
        let passwords = state.passwords.lock().unwrap();
        paths.iter().map(|p| (p.clone(), passwords.get(p).cloned())).collect()
    };
    state.log(&format!("merge_pdfs: 요청 files={} output={}", inputs.len(), output));
    let log_state = Arc::clone(&state);
    let result = tauri::async_runtime::spawn_blocking(move || {
        merge_documents(&inputs, std::path::Path::new(&output)).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?;
    match &result {
        Ok(pages) => log_state.log(&format!("merge_pdfs: 완료 pages={}", pages)),
        Err(e) => log_state.log(&format!("merge_pdfs: 실패 {}", e)),
    }
    result
}
