use family_pdf_core::SelectedText;
use std::sync::Arc;
use crate::state::AS;
use crate::sidecar;
use crate::meta_store;

#[tauri::command]
pub async fn select_page_text(path: String, page_index: usize, x1: f32, y1: f32, x2: f32, y2: f32, state: AS<'_>) -> Result<SelectedText, String> {
    let state = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let guard = state.docs.lock().unwrap();
        let doc = guard.get(&path).ok_or("No document is open")?;
        let (ox, oy) = doc.page_origin(page_index).map_err(|e| e.to_string())?;
        let mut selected = doc.select_text(page_index, (x1 + ox, y1 + oy), (x2 + ox, y2 + oy)).map_err(|e| e.to_string())?;
        for r in selected.rects.iter_mut() {
            *r = (r.0 - ox, r.1 - oy, r.2 - ox, r.3 - oy);
        }
        Ok(selected)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn add_text_highlight(
    path: String, page_index: usize, x1: f32, y1: f32, x2: f32, y2: f32,
    color: (u8, u8, u8), state: AS<'_>,
) -> Result<(), String> {
    let state = Arc::clone(state.inner());
    let log_state = Arc::clone(&state);
    let embedded_meta = meta_store::is_embedded(&state);
    let path_for_task = path.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let guard = state.docs.lock().unwrap();
        let doc = guard.get(&path_for_task).ok_or("No document is open")?;
        let (ox, oy) = doc.page_origin(page_index).map_err(|e| e.to_string())?;
        let (ax1, ay1, ax2, ay2) = (x1 + ox, y1 + oy, x2 + ox, y2 + oy);
        let selected = doc.select_text(page_index, (ax1, ay1), (ax2, ay2)).map_err(|e| e.to_string())?;
        let rects = if selected.rects.is_empty() {
            vec![(ax1.min(ax2), ay1.min(ay2), ax1.max(ax2), ay1.max(ay2))]
        } else {
            selected.rects
        };
        if embedded_meta {
            let rects: Vec<(f32, f32, f32, f32)> = rects.iter().map(|r| (r.0 - ox, r.1 - oy, r.2 - ox, r.3 - oy)).collect();
            let pdf_path = std::path::Path::new(&path_for_task);
            let mut data = meta_store::read(&state, pdf_path);
            data.marks.push(sidecar::SidecarMark {
                id: sidecar::new_id(),
                page_index,
                kind: "highlight".to_string(),
                rects,
                points: Vec::new(),
                color,
                width_pt: None,
                created_at: Some(chrono::Utc::now().timestamp()),
            });
            meta_store::write(&state, pdf_path, &data).map_err(|e| e.to_string())
        } else {
            for rect in rects {
                doc.add_highlight(page_index, rect, color).map_err(|e| e.to_string())?;
            }
            Ok(())
        }
    })
    .await
    .map_err(|e| e.to_string())?;
    match &result {
        Ok(()) => log_state.log(&format!("add_text_highlight: 성공 path={} page_index={}", path, page_index)),
        Err(e) => log_state.log(&format!("add_text_highlight: 실패 path={} page_index={} err={}", path, page_index, e)),
    }
    result
}
