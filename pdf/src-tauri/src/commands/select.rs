use family_pdf_core::SelectedText;
use serde::Serialize;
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

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TextMarkInfo {
    page_index: usize,
    char_index: usize,
    rect: (f32, f32, f32, f32),
}

#[tauri::command]
pub async fn locate_text_mark(path: String, page_index: usize, x: f32, y: f32, state: AS<'_>) -> Result<Option<TextMarkInfo>, String> {
    let state = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let guard = state.docs.lock().unwrap();
        let doc = guard.get(&path).ok_or("No document is open")?;
        let (ox, oy) = doc.page_origin(page_index).map_err(|e| e.to_string())?;
        let mark = doc.locate_text_mark(page_index, (x + ox, y + oy)).map_err(|e| e.to_string())?;
        Ok(mark.map(|m| TextMarkInfo {
            page_index: m.page_index,
            char_index: m.char_index,
            rect: (m.rect.0 - ox, m.rect.1 - oy, m.rect.2 - ox, m.rect.3 - oy),
        }))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn select_range_page(
    path: String, page_index: usize, from_page: usize, from_char: usize, to_page: usize, to_char: usize, state: AS<'_>,
) -> Result<Vec<(f32, f32, f32, f32)>, String> {
    let state = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || {
        if page_index < from_page || page_index > to_page {
            return Ok(Vec::new());
        }
        let guard = state.docs.lock().unwrap();
        let doc = guard.get(&path).ok_or("No document is open")?;
        let (ox, oy) = doc.page_origin(page_index).map_err(|e| e.to_string())?;
        let first = if page_index == from_page { Some(from_char) } else { None };
        let last = if page_index == to_page { Some(to_char) } else { None };
        let selected = doc.select_char_range(page_index, first, last).map_err(|e| e.to_string())?;
        Ok(selected.rects.into_iter().map(|r| (r.0 - ox, r.1 - oy, r.2 - ox, r.3 - oy)).collect())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn copy_range_text(
    path: String, from_page: usize, from_char: usize, to_page: usize, to_char: usize, state: AS<'_>,
) -> Result<String, String> {
    let state = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let mut out = String::new();
        for page_index in from_page..=to_page {
            let guard = state.docs.lock().unwrap();
            let doc = guard.get(&path).ok_or("No document is open")?;
            let first = if page_index == from_page { Some(from_char) } else { None };
            let last = if page_index == to_page { Some(to_char) } else { None };
            let selected = doc.select_char_range(page_index, first, last).map_err(|e| e.to_string())?;
            if !out.is_empty() && !selected.text.is_empty() {
                out.push_str("\r\n");
            }
            out.push_str(&selected.text);
        }
        Ok(out)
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
