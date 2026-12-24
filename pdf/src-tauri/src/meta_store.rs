use crate::sidecar::{self, SidecarData};
use crate::state::AppState;
use family_pdf_core::Document;
use std::path::Path;

pub fn is_embedded(state: &AppState) -> bool {
    *state.embedded_meta.lock().unwrap()
}

pub fn read(state: &AppState, pdf_path: &Path) -> SidecarData {
    let key = pdf_path.to_string_lossy().to_string();
    let cached = state.meta_cache.lock().unwrap().get(&key).cloned();
    cached.unwrap_or_else(|| sidecar::read(pdf_path))
}

pub fn write(state: &AppState, pdf_path: &Path, data: &SidecarData) -> std::io::Result<()> {
    let key = pdf_path.to_string_lossy().to_string();
    state.meta_cache.lock().unwrap().insert(key.clone(), data.clone());
    state.meta_dirty.lock().unwrap().insert(key.clone());
    state.meta_touched.lock().unwrap().insert(key);
    Ok(())
}

pub fn load_into_cache(state: &AppState, path: &str, doc: &Document) {
    let data = doc
        .get_meta()
        .and_then(|json| serde_json::from_str::<SidecarData>(&json).ok())
        .unwrap_or_else(|| sidecar::read(Path::new(path)));
    state.meta_cache.lock().unwrap().insert(path.to_string(), data);
}

pub fn json_for(state: &AppState, path: &str) -> Option<String> {
    let cache = state.meta_cache.lock().unwrap();
    let data = cache.get(path)?;
    let touched = state.meta_touched.lock().unwrap().contains(path);
    let empty = data.chat_history.is_none() && data.custom_outline.is_none() && data.annotations.is_empty() && data.marks.is_empty();
    if empty && !touched {
        return None;
    }
    serde_json::to_string(data).ok()
}

pub fn forget_path(state: &AppState, path: &str) {
    state.meta_cache.lock().unwrap().remove(path);
    state.meta_dirty.lock().unwrap().remove(path);
    state.meta_touched.lock().unwrap().remove(path);
    state.pdf_dirty.lock().unwrap().remove(path);
}

pub fn mark_pdf_dirty(state: &AppState, path: &str) {
    state.pdf_dirty.lock().unwrap().insert(path.to_string());
}
