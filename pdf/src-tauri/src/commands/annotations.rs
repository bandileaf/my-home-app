use family_pdf_core::{AnnotationInfo, HighlightInfo};
use serde::Serialize;
use std::collections::HashMap;
use std::sync::Arc;
use crate::state::AS;
use crate::sidecar;
use crate::meta_store;

// x/y are in that page's own PDF coordinates (rotation not applied) — the
// frontend inverts whatever rotation/dpi it's currently viewing at before
// sending this. Only changes the in-memory document — the frontend marks the
// tab modified and the actual file write waits for an explicit Save.
#[tauri::command]
pub async fn add_sticky_note(path: String, page_index: usize, x: f32, y: f32, text: String, state: AS<'_>) -> Result<(), String> {
    let state = Arc::clone(state.inner());
    let log_state = Arc::clone(&state);
    let embedded_meta = meta_store::is_embedded(&state);

    let path_for_task = path.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let guard = state.docs.lock().unwrap();
        let doc = guard.get(&path_for_task).ok_or("No document is open")?;
        if embedded_meta {
            let (left, bottom) = doc.clamp_mark_bounds(page_index, x, y).map_err(|e| e.to_string())?;
            let pdf_path = std::path::Path::new(&path_for_task);
            let mut data = meta_store::read(&state, pdf_path);
            data.annotations.push(sidecar::SidecarAnnotation {
                id: sidecar::new_id(),
                page_index,
                kind: "note".to_string(),
                text,
                x_pt: left,
                y_pt: bottom,
                created_at: Some(chrono::Utc::now().timestamp()),
            });
            meta_store::write(&state, pdf_path, &data).map_err(|e| e.to_string())
        } else {
            doc.add_text_annotation(page_index, x, y, &text).map_err(|e| e.to_string())
        }
    })
    .await
    .map_err(|e| e.to_string())?;

    match &result {
        Ok(()) => log_state.log(&format!("add_sticky_note: 성공 path={} page_index={}", path, page_index)),
        Err(e) => log_state.log(&format!("add_sticky_note: 실패 path={} page_index={} err={}", path, page_index, e)),
    }
    result
}

// y uses the same coordinate system as add_text_annotation — core pulls the
// text of the right-clicked line for the label and places the icon at that
// line's right-hand page edge. On success, returns that label text (so it can
// go straight into a toast, etc). Only changes the in-memory document — see
// add_sticky_note's comment on why there's no save() here.
#[tauri::command]
pub async fn add_bookmark(path: String, page_index: usize, y: f32, state: AS<'_>) -> Result<String, String> {
    let state = Arc::clone(state.inner());
    let log_state = Arc::clone(&state);
    let embedded_meta = meta_store::is_embedded(&state);

    let path_for_task = path.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let guard = state.docs.lock().unwrap();
        let doc = guard.get(&path_for_task).ok_or("No document is open")?;
        if embedded_meta {
            let text = doc.line_text_near(page_index, y).map_err(|e| e.to_string())?;
            let width_pt = doc.page_size(page_index).map_err(|e| e.to_string())?.width;
            // Same "icon at the right edge of this line" placement as the
            // real-pdfium path: add_bookmark passes width_pt as the icon's x
            // so add_text_annotation's own clamp pins it to the right edge.
            let (left, bottom) = doc.clamp_mark_bounds(page_index, width_pt, y).map_err(|e| e.to_string())?;
            let pdf_path = std::path::Path::new(&path_for_task);
            let mut data = meta_store::read(&state, pdf_path);
            data.annotations.push(sidecar::SidecarAnnotation {
                id: sidecar::new_id(),
                page_index,
                kind: "bookmark".to_string(),
                text: text.clone(),
                x_pt: left,
                y_pt: bottom,
                created_at: Some(chrono::Utc::now().timestamp()),
            });
            meta_store::write(&state, pdf_path, &data).map_err(|e| e.to_string())?;
            Ok(text)
        } else {
            doc.add_bookmark(page_index, y).map_err(|e| e.to_string())
        }
    })
    .await
    .map_err(|e| e.to_string())?;

    match &result {
        Ok(label) => log_state.log(&format!("add_bookmark: 성공 path={} page_index={} label={:?}", path, page_index, label)),
        Err(e) => log_state.log(&format!("add_bookmark: 실패 path={} page_index={} err={}", path, page_index, e)),
    }
    result
}

// left/bottom/right/top are that page's own PDF coordinates (rotation not
// applied, same system as add_sticky_note) — the raw drag rect, always
// narrowed down to the text lines it actually touches (core's add_highlight
// decides that, falling back to the raw rect if there's no text there).
// Only changes the in-memory document — same buffer-until-Save pattern as
// every other annotation command.
#[tauri::command]
pub async fn add_highlight(
    path: String, page_index: usize, left: f32, bottom: f32, right: f32, top: f32,
    color: (u8, u8, u8), state: AS<'_>,
) -> Result<(), String> {
    let state = Arc::clone(state.inner());
    let log_state = Arc::clone(&state);
    let embedded_meta = meta_store::is_embedded(&state);

    let path_for_task = path.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let guard = state.docs.lock().unwrap();
        let doc = guard.get(&path_for_task).ok_or("No document is open")?;
        if embedded_meta {
            // Same per-line narrowing add_highlight itself does, without
            // touching the page at all.
            let found = doc.text_line_rects_in_rect(page_index, (left, bottom, right, top)).map_err(|e| e.to_string())?;
            let rects = if found.is_empty() { vec![(left, bottom, right, top)] } else { found };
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
            doc.add_highlight(page_index, (left, bottom, right, top), color).map_err(|e| e.to_string())
        }
    })
    .await
    .map_err(|e| e.to_string())?;

    match &result {
        Ok(()) => log_state.log(&format!("add_highlight: 성공 path={} page_index={}", path, page_index)),
        Err(e) => log_state.log(&format!("add_highlight: 실패 path={} page_index={} err={}", path, page_index, e)),
    }
    result
}

// points are already in that page's own PDF coordinates (same system as
// add_highlight's rect) — the frontend samples and converts the drag's
// mousemove points before sending them. Only changes the in-memory
// document — same buffer-until-Save pattern as every other annotation
// command.
#[tauri::command]
pub async fn add_drawing(
    path: String, page_index: usize, points: Vec<(f32, f32)>,
    color: (u8, u8, u8), width_pt: f32, state: AS<'_>,
) -> Result<(), String> {
    let state = Arc::clone(state.inner());
    let log_state = Arc::clone(&state);
    let embedded_meta = meta_store::is_embedded(&state);

    let path_for_task = path.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        if embedded_meta {
            // Same length check core::Document::add_drawing itself makes —
            // no need to touch the page at all, a stroke is pure geometry.
            if points.len() < 2 {
                return Err("Not enough points to draw".to_string());
            }
            let pdf_path = std::path::Path::new(&path_for_task);
            let mut data = meta_store::read(&state, pdf_path);
            data.marks.push(sidecar::SidecarMark {
                id: sidecar::new_id(),
                page_index,
                kind: "drawing".to_string(),
                rects: Vec::new(),
                points,
                color,
                width_pt: Some(width_pt),
                created_at: Some(chrono::Utc::now().timestamp()),
            });
            meta_store::write(&state, pdf_path, &data).map_err(|e| e.to_string())
        } else {
            let guard = state.docs.lock().unwrap();
            let doc = guard.get(&path_for_task).ok_or("No document is open")?;
            let (ox, oy) = doc.page_origin(page_index).map_err(|e| e.to_string())?;
            let shifted: Vec<(f32, f32)> = points.iter().map(|&(px, py)| (px + ox, py + oy)).collect();
            doc.add_drawing(page_index, &shifted, color, width_pt).map_err(|e| e.to_string())
        }
    })
    .await
    .map_err(|e| e.to_string())?;

    match &result {
        Ok(()) => log_state.log(&format!("add_drawing: 성공 path={} page_index={}", path, page_index)),
        Err(e) => log_state.log(&format!("add_drawing: 실패 path={} page_index={} err={}", path, page_index, e)),
    }
    result
}

// Edit mode's dashed-outline overlay fetches this per visible page — purely
// reads the in-memory registry core's add_highlight built up, no pdfium work.
#[tauri::command]
pub async fn list_highlights(path: String, page_index: usize, state: AS<'_>) -> Result<Vec<HighlightInfo>, String> {
    let state = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let guard = state.docs.lock().unwrap();
        let doc = guard.get(&path).ok_or("No document is open")?;
        let (ox, oy) = doc.page_origin(page_index).unwrap_or((0.0, 0.0));
        let mut list = doc.list_highlights(page_index);
        for item in list.iter_mut() {
            item.left_pt -= ox;
            item.right_pt -= ox;
            item.bottom_pt -= oy;
            item.top_pt -= oy;
        }
        // Sidecar-backed marks (embedded_meta) are always merged in after
        // the legacy ones, regardless of the flag's current value — it only
        // ever controls where a *new* highlight/stroke is written, not which
        // existing ones are visible. highlight_index continuing from the
        // legacy count keeps the same "position in this call's own list, not
        // a stable id" contract delete_highlight already relies on.
        let sidecar_data = meta_store::read(&state, std::path::Path::new(&path));
        for mark in sidecar_data.marks.iter().filter(|m| m.page_index == page_index) {
            let (left_pt, bottom_pt, right_pt, top_pt) = mark.bounds();
            let highlight_index = list.len();
            list.push(HighlightInfo { page_index, highlight_index, left_pt, bottom_pt, right_pt, top_pt, color: Some(mark.color) });
        }
        Ok(list)
    })
    .await
    .map_err(|e| e.to_string())?
}

// highlight_index must be from the same list_highlights call the frontend is
// currently showing — always refetch after this succeeds rather than
// reusing stale indices, since every later highlight on that page shifts
// down by one. Only changes the in-memory document.
#[tauri::command]
pub async fn delete_highlight(path: String, page_index: usize, highlight_index: usize, state: AS<'_>) -> Result<(), String> {
    let state = Arc::clone(state.inner());
    let log_state = Arc::clone(&state);

    let path_for_task = path.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let guard = state.docs.lock().unwrap();
        let doc = guard.get(&path_for_task).ok_or("No document is open")?;
        // highlight_index addresses the same merged legacy-then-sidecar list
        // list_highlights just returned — resolve which half it falls in the
        // same way, by recomputing the legacy count.
        let legacy_count = doc.list_highlights(page_index).len();
        if highlight_index < legacy_count {
            meta_store::mark_pdf_dirty(&state, &path_for_task);
            doc.delete_highlight(page_index, highlight_index).map_err(|e| e.to_string())
        } else {
            let pdf_path = std::path::Path::new(&path_for_task);
            let mut data = meta_store::read(&state, pdf_path);
            let target = highlight_index - legacy_count;
            let real_index = data
                .marks
                .iter()
                .enumerate()
                .filter(|(_, m)| m.page_index == page_index)
                .nth(target)
                .map(|(i, _)| i)
                .ok_or_else(|| "No highlight at that index".to_string())?;
            data.marks.remove(real_index);
            meta_store::write(&state, pdf_path, &data).map_err(|e| e.to_string())
        }
    })
    .await
    .map_err(|e| e.to_string())?;

    match &result {
        Ok(()) => log_state.log(&format!("delete_highlight: 성공 path={} page_index={} highlight_index={}", path, page_index, highlight_index)),
        Err(e) => log_state.log(&format!("delete_highlight: 실패 path={} page_index={} highlight_index={} err={}", path, page_index, highlight_index, e)),
    }
    result
}

// Erase mode's fallback for a click that didn't land on a tracked
// highlight/drawing outline — x/y are that page's own PDF coordinates (same
// system as add_highlight's rect). Returns false (not an error) when
// nothing was under the point, so the frontend knows not to bother
// refreshing anything. Only changes the in-memory document.
#[tauri::command]
pub async fn delete_object_at(path: String, page_index: usize, x: f32, y: f32, state: AS<'_>) -> Result<bool, String> {
    let state = Arc::clone(state.inner());
    let log_state = Arc::clone(&state);

    let path_for_task = path.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let hit = {
            let guard = state.docs.lock().unwrap();
            let doc = guard.get(&path_for_task).ok_or("No document is open")?;
            let (ox, oy) = doc.page_origin(page_index).map_err(|e| e.to_string())?;
            doc.delete_object_at(page_index, x + ox, y + oy).map_err(|e| e.to_string())?
        };
        if hit {
            meta_store::mark_pdf_dirty(&state, &path_for_task);
            return Ok(true);
        }
        // Not a legacy hit — fall back to a sidecar-backed mark on this page,
        // same tolerance core::Document::delete_object_at uses, topmost
        // (most recently added) first.
        const CLICK_TOLERANCE_PT: f32 = 3.0;
        let pdf_path = std::path::Path::new(&path_for_task);
        let mut data = meta_store::read(&state, pdf_path);
        let hit_index = data
            .marks
            .iter()
            .enumerate()
            .rev()
            .find(|(_, m)| {
                m.page_index == page_index
                    && match m.kind.as_str() {
                        "highlight" => m.rects.iter().any(|&(l, b, r, t)| {
                            x >= l - CLICK_TOLERANCE_PT && x <= r + CLICK_TOLERANCE_PT && y >= b - CLICK_TOLERANCE_PT && y <= t + CLICK_TOLERANCE_PT
                        }),
                        "drawing" => sidecar::point_near_polyline(x, y, &m.points, CLICK_TOLERANCE_PT),
                        _ => false,
                    }
            })
            .map(|(i, _)| i);
        match hit_index {
            Some(i) => {
                data.marks.remove(i);
                meta_store::write(&state, pdf_path, &data).map_err(|e| e.to_string())?;
                Ok(true)
            }
            None => Ok(false),
        }
    })
    .await
    .map_err(|e| e.to_string())?;

    match &result {
        Ok(hit) => log_state.log(&format!("delete_object_at: 성공 path={} page_index={} hit={}", path, page_index, hit)),
        Err(e) => log_state.log(&format!("delete_object_at: 실패 path={} page_index={} err={}", path, page_index, e)),
    }
    result
}

// Full detail (not just a bbox, unlike HighlightInfo) of a sidecar-backed
// highlight/stroke on one page — this is the only thing a legacy, real-PDF
// highlight/stroke doesn't need: pdfium already baked its appearance into
// the page bitmap, so render_page_png shows it with no extra data required.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MetaMarkInfo {
    page_index: usize,
    kind: String,
    rects: Vec<(f32, f32, f32, f32)>,
    points: Vec<(f32, f32)>,
    color: (u8, u8, u8),
    width_pt: Option<f32>,
}

// Fetched unconditionally (not just in edit/erase mode, unlike
// list_highlights) by the viewer's normal render path, so a sidecar-backed
// highlight/stroke actually shows up on screen in plain viewing too.
#[tauri::command]
pub async fn list_meta_marks(path: String, page_index: usize, state: AS<'_>) -> Result<Vec<MetaMarkInfo>, String> {
    let state = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let data = meta_store::read(&state, std::path::Path::new(&path));
        Ok(data
            .marks
            .into_iter()
            .filter(|m| m.page_index == page_index)
            .map(|m| MetaMarkInfo { page_index: m.page_index, kind: m.kind, rects: m.rects, points: m.points, color: m.color, width_pt: m.width_pt })
            .collect())
    })
    .await
    .map_err(|e| e.to_string())?
}

// Used by the sticky-note/bookmark list panels — both are Text annotations,
// told apart by `kind` (see core's "[!mark]" prefix handling).
#[tauri::command]
pub async fn list_annotations(path: String, state: AS<'_>) -> Result<Vec<AnnotationInfo>, String> {
    let state = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let guard = state.docs.lock().unwrap();
        let doc = guard.get(&path).ok_or("No document is open")?;
        let mut list = doc.list_annotations();
        // Sidecar-backed annotations (embedded_meta) are always merged in
        // after that page's legacy ones, regardless of the flag's current
        // value — same policy as list_highlights. annotation_index per page
        // continues from that page's own legacy count, in the sidecar's own
        // stored (insertion) order.
        let mut legacy_counts: HashMap<usize, usize> = HashMap::new();
        for a in &list {
            *legacy_counts.entry(a.page_index).or_insert(0) += 1;
        }
        let sidecar_data = meta_store::read(&state, std::path::Path::new(&path));
        for ann in &sidecar_data.annotations {
            let count = legacy_counts.entry(ann.page_index).or_insert(0);
            list.push(AnnotationInfo {
                page_index: ann.page_index,
                annotation_index: *count,
                kind: ann.kind.clone(),
                text: ann.text.clone(),
                x_pt: ann.x_pt,
                y_pt: ann.y_pt,
                created_at: ann.created_at,
            });
            *count += 1;
        }
        Ok(list)
    })
    .await
    .map_err(|e| e.to_string())?
}

// Called when the panel's [Delete] is clicked — annotation_index must be the
// same index list_annotations assigned it within that page. Only changes the
// in-memory document — see add_sticky_note's comment on why there's no save() here.
#[tauri::command]
pub async fn delete_annotation(path: String, page_index: usize, annotation_index: usize, state: AS<'_>) -> Result<(), String> {
    let state = Arc::clone(state.inner());
    let log_state = Arc::clone(&state);

    let path_for_task = path.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let guard = state.docs.lock().unwrap();
        let doc = guard.get(&path_for_task).ok_or("No document is open")?;
        // annotation_index addresses the same merged legacy-then-sidecar
        // list list_annotations just returned for this page — resolve which
        // half it falls in the same way, by recomputing that page's legacy count.
        let legacy_count = doc.list_annotations().into_iter().filter(|a| a.page_index == page_index).count();
        if annotation_index < legacy_count {
            meta_store::mark_pdf_dirty(&state, &path_for_task);
            doc.delete_annotation(page_index, annotation_index).map_err(|e| e.to_string())
        } else {
            let pdf_path = std::path::Path::new(&path_for_task);
            let mut data = meta_store::read(&state, pdf_path);
            let target = annotation_index - legacy_count;
            let real_index = data
                .annotations
                .iter()
                .enumerate()
                .filter(|(_, a)| a.page_index == page_index)
                .nth(target)
                .map(|(i, _)| i)
                .ok_or_else(|| "No annotation at that index".to_string())?;
            data.annotations.remove(real_index);
            meta_store::write(&state, pdf_path, &data).map_err(|e| e.to_string())
        }
    })
    .await
    .map_err(|e| e.to_string())?;

    match &result {
        Ok(()) => log_state.log(&format!("delete_annotation: 성공 path={} page_index={} annotation_index={}", path, page_index, annotation_index)),
        Err(e) => log_state.log(&format!("delete_annotation: 실패 path={} page_index={} annotation_index={} err={}", path, page_index, annotation_index, e)),
    }
    result
}

// Called on double-clicking a mark/note icon — kind must match what
// list_annotations reported so a bookmark's "[!mark]" prefix survives the
// edit. Only changes the in-memory document — see add_sticky_note's comment
// on why there's no save() here.
#[tauri::command]
pub async fn update_annotation(path: String, page_index: usize, annotation_index: usize, kind: String, text: String, state: AS<'_>) -> Result<(), String> {
    let state = Arc::clone(state.inner());
    let log_state = Arc::clone(&state);

    let path_for_task = path.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let guard = state.docs.lock().unwrap();
        let doc = guard.get(&path_for_task).ok_or("No document is open")?;
        let legacy_count = doc.list_annotations().into_iter().filter(|a| a.page_index == page_index).count();
        if annotation_index < legacy_count {
            meta_store::mark_pdf_dirty(&state, &path_for_task);
            doc.update_annotation(page_index, annotation_index, &kind, &text).map_err(|e| e.to_string())
        } else {
            let pdf_path = std::path::Path::new(&path_for_task);
            let mut data = meta_store::read(&state, pdf_path);
            let target = annotation_index - legacy_count;
            let real_index = data
                .annotations
                .iter()
                .enumerate()
                .filter(|(_, a)| a.page_index == page_index)
                .nth(target)
                .map(|(i, _)| i)
                .ok_or_else(|| "No annotation at that index".to_string())?;
            data.annotations[real_index].kind = kind;
            data.annotations[real_index].text = text;
            meta_store::write(&state, pdf_path, &data).map_err(|e| e.to_string())
        }
    })
    .await
    .map_err(|e| e.to_string())?;

    match &result {
        Ok(()) => log_state.log(&format!("update_annotation: 성공 path={} page_index={} annotation_index={}", path, page_index, annotation_index)),
        Err(e) => log_state.log(&format!("update_annotation: 실패 path={} page_index={} annotation_index={} err={}", path, page_index, annotation_index, e)),
    }
    result
}
