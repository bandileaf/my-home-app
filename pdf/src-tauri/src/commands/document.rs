use base64::Engine;
use family_pdf_core::{embed_attachment, extract_text_boxes, Document, Metadata, OutlineNode, PageSize, META_ATTACHMENT_NAME};
use std::io::Write;
use std::sync::Arc;
use std::time::Instant;
use tauri::Manager;
#[cfg(windows)]
use windows::Win32::Foundation::HWND;
use crate::state::{AS, DocumentSearchResult};
use crate::printing;
use crate::meta_store;
use crate::commands::textbox::{load_text_font, text_boxes_of, may_have_text_boxes};

// Pdfium work (opening/rendering/searching) is synchronous, so leaving a
// command plain-sync would run it on Tauri's main thread and freeze the
// window ("not responding") on large PDFs. spawn_blocking hands it off to a
// separate thread so the UI event loop stays responsive.
#[tauri::command]
pub async fn open_pdf(path: String, password: Option<String>, state: AS<'_>) -> Result<Metadata, String> {
    let state = Arc::clone(state.inner());
    let log_state = Arc::clone(&state);
    log_state.log(&format!("open_pdf: 요청 path={}", path));
    let started = Instant::now();

    let path_for_task = path.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let bytes = std::fs::read(&path_for_task).map_err(|e| e.to_string())?;
        let extracted = if may_have_text_boxes(&bytes) { extract_text_boxes(&bytes, password.as_deref()).ok().flatten() } else { None };
        let (doc_bytes, adopted) = match extracted {
            Some(found) => (found.stripped, Some(found.boxes)),
            None => (bytes, None),
        };
        let doc = Document::open_bytes(doc_bytes, password.as_deref()).map_err(|e| e.to_string())?;
        let meta = doc.metadata();
        if let Some(password) = password {
            state.passwords.lock().unwrap().insert(path_for_task.clone(), password);
        }
        meta_store::load_into_cache(&state, &path_for_task, &doc);
        if let Some(boxes) = adopted {
            meta_store::adopt_text_boxes(&state, &path_for_task, boxes);
            meta_store::mark_pdf_dirty(&state, &path_for_task);
        }
        state.docs.lock().unwrap().insert(path_for_task, doc);
        Ok(meta)
    })
    .await
    .map_err(|e| e.to_string())?;

    let elapsed_ms = started.elapsed().as_millis();
    match &result {
        Ok(meta) => log_state.log(&format!(
            "open_pdf: 성공 path={} pages={} elapsed_ms={}",
            path, meta.page_count, elapsed_ms
        )),
        Err(e) => log_state.log(&format!("open_pdf: 실패 path={} err={} elapsed_ms={}", path, e, elapsed_ms)),
    }
    result
}

// So the continuous-scroll viewer can compute the scrollable area's total
// height before it has actually fetched every page, we fetch page 0's size
// once and reuse it for the whole document.
#[tauri::command]
pub async fn get_page_size(path: String, page_index: usize, state: AS<'_>) -> Result<PageSize, String> {
    let state = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let guard = state.docs.lock().unwrap();
        let doc = guard.get(&path).ok_or("No document is open")?;
        doc.page_size(page_index).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

// Called very frequently (every page turn, including thumbnails), so we only
// log on failure — other commands are called rarely enough to log success too.
#[tauri::command]
pub async fn render_page(path: String, page_index: usize, dpi: f32, rotation: u16, state: AS<'_>) -> Result<String, String> {
    let state = Arc::clone(state.inner());
    let log_state = Arc::clone(&state);
    let path_for_log = path.clone();

    let result = tauri::async_runtime::spawn_blocking(move || {
        let guard = state.docs.lock().unwrap();
        let doc = guard.get(&path).ok_or("No document is open".to_string())?;
        doc.render_page_png(page_index, dpi, rotation)
            .map(|png| base64::engine::general_purpose::STANDARD.encode(png))
            // Include the document's own live page count so a logged failure
            // says outright whether this was really out of range, or pdfium
            // just failed to load a page that should have been in range.
            .map_err(|e| format!("{e} (doc.page_count()={})", doc.page_count()))
    })
    .await
    .map_err(|e| e.to_string())?;

    if let Err(e) = &result {
        log_state.log(&format!("render_page: 실패 path={} page_index={} dpi={} err={}", path_for_log, page_index, dpi, e));
    }
    result
}

#[tauri::command]
pub async fn get_outline(path: String, state: AS<'_>) -> Result<Vec<OutlineNode>, String> {
    let state = Arc::clone(state.inner());
    let log_state = Arc::clone(&state);
    let started = Instant::now();

    let result: Result<Vec<OutlineNode>, String> = tauri::async_runtime::spawn_blocking(move || {
        let guard = state.docs.lock().unwrap();
        let doc = guard.get(&path).ok_or("No document is open")?;
        Ok(doc.outline())
    })
    .await
    .map_err(|e| e.to_string())?;

    let elapsed_ms = started.elapsed().as_millis();
    match &result {
        Ok(nodes) => log_state.log(&format!("get_outline: 성공 top_level={} elapsed_ms={}", nodes.len(), elapsed_ms)),
        Err(e) => log_state.log(&format!("get_outline: 실패 err={} elapsed_ms={}", e, elapsed_ms)),
    }
    result
}

// Drops the document from memory (including its Pdfium handle) when a tab closes.
#[tauri::command]
pub fn close_pdf(path: String, state: AS<'_>) {
    state.docs.lock().unwrap().remove(&path);
    state.passwords.lock().unwrap().remove(&path);
    meta_store::forget_path(&state, &path);
    state.log(&format!("close_pdf: path={}", path));
}

// Delegating printing to the shell (earlier implementation) runs into PCs
// where the default-associated program has no "print" verb registered (error
// 31, SE_ERR_NOASSOC) — or worse, where the default association is a browser,
// making "Print" look like it just opens a browser window. So regardless of
// what's associated with the file, we show our own native print dialog and
// send the rendered pages straight to the Windows printer API (printing.rs).
#[cfg(windows)]
#[tauri::command]
pub async fn print_pdf(path: String, app: tauri::AppHandle, state: AS<'_>) -> Result<(), String> {
    let state = Arc::clone(state.inner());
    let log_state = Arc::clone(&state);

    let hwnd = app
        .get_webview_window("main")
        .and_then(|w| w.hwnd().ok())
        .ok_or("No window to own the print dialog")?;
    let doc_name = std::path::Path::new(&path)
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_else(|| path.clone());

    // HWND (a raw pointer) isn't Send by default, but using the handle value
    // itself to make an API call from another thread is safe (we're not
    // running its window procedure there, just using it as an identifier) —
    // convert it to an integer to move it across.
    let hwnd_addr = hwnd.0 as isize;

    let path_for_task = path.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let hwnd = HWND(hwnd_addr as *mut core::ffi::c_void);
        let guard = state.docs.lock().unwrap();
        let doc = guard.get(&path_for_task).ok_or("No document is open")?;
        printing::print_document(hwnd, doc, doc.page_count(), &doc_name)
    })
    .await
    .map_err(|e| e.to_string())?;

    match &result {
        Ok(()) => log_state.log(&format!("print_pdf: 성공 path={}", path)),
        Err(e) => log_state.log(&format!("print_pdf: 실패 path={} err={}", path, e)),
    }
    result
}

#[cfg(not(windows))]
#[tauri::command]
pub fn print_pdf(_path: String) -> Result<(), String> {
    Err("Print is only supported on Windows".to_string())
}

// Without dest (plain Save), writes back to the original path; with dest
// (Save As), writes to that path instead — either way it exports the
// in-memory document as-is (including annotation changes).
#[tauri::command]
pub async fn save_pdf(path: String, dest: Option<String>, remove_password: Option<bool>, state: AS<'_>) -> Result<(), String> {
    let state = Arc::clone(state.inner());
    let log_state = Arc::clone(&state);
    let dest_path = dest.unwrap_or_else(|| path.clone());
    let remove_password = remove_password.unwrap_or(false);

    let path_for_task = path.clone();
    let dest_for_task = dest_path.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        let mut guard = state.docs.lock().unwrap();
        let doc = guard.get_mut(&path_for_task).ok_or("No document is open")?;
        let password = state.passwords.lock().unwrap().get(&path_for_task).cloned();
        let dest_path = std::path::Path::new(&dest_for_task);
        let embedded = meta_store::is_embedded(&state);
        let in_place = dest_for_task == path_for_task;
        let needs_rewrite = !embedded
            || remove_password
            || password.is_some()
            || state.pdf_dirty.lock().unwrap().contains(&path_for_task);
        let attachments_before = if needs_rewrite { doc.attachment_summary() } else { Vec::new() };
        if needs_rewrite {
            if let Some(json) = meta_store::json_for(&state, &path_for_task, embedded) {
                doc.set_meta(&json).map_err(|e| e.to_string())?;
            }
            let boxes = if embedded { Vec::new() } else { text_boxes_of(&state, &path_for_task) };
            if !boxes.is_empty() {
                let font = load_text_font()?;
                doc.save_with_text_boxes(dest_path, password.as_deref(), remove_password, &boxes, &font).map_err(|e| e.to_string())?;
            } else if remove_password {
                let password = password.as_deref().ok_or("This document was not opened with a password")?;
                doc.save_without_password(dest_path, password).map_err(|e| e.to_string())?;
            } else {
                doc.save(dest_path).map_err(|e| e.to_string())?;
            }
            state.pdf_dirty.lock().unwrap().remove(&path_for_task);
        } else {
            let meta_changed = state.meta_dirty.lock().unwrap().contains(&path_for_task);
            match meta_store::json_for(&state, &path_for_task, true) {
                Some(json) if meta_changed => {
                    let source = std::fs::read(&path_for_task).map_err(|e| e.to_string())?;
                    let bytes = embed_attachment(&source, None, META_ATTACHMENT_NAME, json.as_bytes()).map_err(|e| e.to_string())?;
                    if in_place {
                        let mut file = std::fs::OpenOptions::new().append(true).open(dest_path).map_err(|e| e.to_string())?;
                        file.write_all(&bytes[source.len()..]).map_err(|e| e.to_string())?;
                    } else {
                        std::fs::write(dest_path, &bytes).map_err(|e| e.to_string())?;
                    }
                }
                _ => {
                    if !in_place {
                        std::fs::copy(&path_for_task, dest_path).map_err(|e| e.to_string())?;
                    }
                }
            }
        }
        if in_place {
            state.meta_dirty.lock().unwrap().remove(&path_for_task);
        }
        // Diagnostic only, doesn't fail the save: pdfium's full-rewrite save
        // can silently corrupt a page while leaving the page count correct
        // (see the commit this line was added in) — reopen what was just
        // written so a repeat of that leaves evidence in the log.
        let reopen_password = if remove_password { None } else { password };
        let reopened = Document::open(std::path::Path::new(&dest_for_task), reopen_password.as_deref()).ok();
        let unloadable = reopened.as_ref().and_then(|d| d.find_unloadable_page());
        let attachments_after = reopened.as_ref().map(|d| d.attachment_summary()).unwrap_or_default();
        let lost: Vec<String> = attachments_before
            .iter()
            .filter(|(name, _)| name != META_ATTACHMENT_NAME)
            .filter(|(name, size)| *size == 0 || !attachments_after.iter().any(|(n, s)| n == name && s == size))
            .map(|(name, size)| {
                let after = attachments_after.iter().find(|(n, _)| n == name).map(|(_, s)| s.to_string()).unwrap_or_else(|| "missing".to_string());
                format!("{name}(before {size} bytes, after {after})")
            })
            .collect();
        let describe = |list: &[(String, usize)]| list.iter().map(|(n, s)| format!("{n}={s}")).collect::<Vec<_>>().join(",");
        let summary = format!("before=[{}] after=[{}]", describe(&attachments_before), describe(&attachments_after));
        Ok((unloadable, lost, summary))
    })
    .await
    .map_err(|e| e.to_string())?;

    match &result {
        Ok((unloadable, lost, summary)) => {
            log_state.log(&format!("save_pdf: 첨부 확인 {}", summary));
            match unloadable {
                None => log_state.log(&format!("save_pdf: 성공 path={} dest={} remove_password={}", path, dest_path, remove_password)),
                Some(bad_page) => log_state.log(&format!(
                    "save_pdf: 경고 path={} dest={} 저장은 성공했지만 page_index={} 부터 로드 실패 (파일 손상 의심)",
                    path, dest_path, bad_page
                )),
            }
            if !lost.is_empty() {
                log_state.log(&format!("save_pdf: 경고 path={} dest={} 첨부파일 내용 소실 의심: {}", path, dest_path, lost.join(", ")));
            }
        }
        Err(e) => log_state.log(&format!("save_pdf: 실패 path={} dest={} err={}", path, dest_path, e)),
    }
    result.map(|_| ())
}

// Writes a rendered page PNG to disk for "Save Image As..." (the item that
// used to live in WebView2's native image right-click menu) — the frontend
// already has the base64 on hand, so there's no need to go back through pdfium.
#[tauri::command]
pub fn save_page_image(base64_png: String, dest: String, state: AS<'_>) -> Result<(), String> {
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(base64_png.as_bytes())
        .map_err(|e| e.to_string())?;
    std::fs::write(&dest, &bytes).map_err(|e| e.to_string())?;
    state.log(&format!("save_page_image: 성공 dest={}", dest));
    Ok(())
}

// scope="current" searches just path; scope="all" sweeps every open document
// and groups by document — either way the frontend only has to handle one
// shape: Vec<DocumentSearchResult> (0..N documents).
#[tauri::command]
pub async fn search_pdf(
    scope: String,
    path: Option<String>,
    query: String,
    match_case: bool,
    whole_word: bool,
    use_regex: bool,
    state: AS<'_>,
) -> Result<Vec<DocumentSearchResult>, String> {
    let state = Arc::clone(state.inner());
    let log_state = Arc::clone(&state);
    log_state.log(&format!("search_pdf: 요청 query={:?} scope={}", query, scope));
    let started = Instant::now();

    let query_for_task = query.clone();
    let result: Result<Vec<DocumentSearchResult>, String> = tauri::async_runtime::spawn_blocking(move || {
        let guard = state.docs.lock().unwrap();
        if scope == "current" {
            let target = path.ok_or("No document is open")?;
            let doc = guard.get(&target).ok_or("No document is open")?;
            let matches = doc.search_text(&query_for_task, match_case, whole_word, use_regex)
                .map_err(|e| e.to_string())?;
            Ok(if matches.is_empty() { vec![] } else { vec![DocumentSearchResult { path: target, matches }] })
        } else {
            let mut results = Vec::new();
            for (doc_path, doc) in guard.iter() {
                let matches = doc.search_text(&query_for_task, match_case, whole_word, use_regex)
                    .map_err(|e| e.to_string())?;
                if !matches.is_empty() {
                    results.push(DocumentSearchResult { path: doc_path.clone(), matches });
                }
            }
            results.sort_by(|a, b| a.path.cmp(&b.path));
            Ok(results)
        }
    })
    .await
    .map_err(|e| e.to_string())?;

    let elapsed_ms = started.elapsed().as_millis();
    match &result {
        Ok(results) => log_state.log(&format!(
            "search_pdf: 성공 query={:?} docs={} elapsed_ms={}",
            query, results.len(), elapsed_ms
        )),
        Err(e) => log_state.log(&format!("search_pdf: 실패 query={:?} err={} elapsed_ms={}", query, e, elapsed_ms)),
    }
    result
}

// Every text line's rect on that page, in its own PDF coordinates — the
// frontend caches this per page while in highlight mode to show an I-beam
// cursor over real text, without a round-trip on every mouse move.
#[tauri::command]
pub async fn get_text_rects(path: String, page_index: usize, state: AS<'_>) -> Result<Vec<(f32, f32, f32, f32)>, String> {
    let state = Arc::clone(state.inner());
    tauri::async_runtime::spawn_blocking(move || {
        let guard = state.docs.lock().unwrap();
        let doc = guard.get(&path).ok_or("No document is open")?;
        let (ox, oy) = doc.page_origin(page_index).map_err(|e| e.to_string())?;
        let size = doc.page_size(page_index).map_err(|e| e.to_string())?;
        let rects = doc.text_line_rects_in_rect(page_index, (0.0, 0.0, size.width + ox, size.height + oy)).map_err(|e| e.to_string())?;
        Ok(rects.into_iter().map(|r| (r.0 - ox, r.1 - oy, r.2 - ox, r.3 - oy)).collect())
    })
    .await
    .map_err(|e| e.to_string())?
}
