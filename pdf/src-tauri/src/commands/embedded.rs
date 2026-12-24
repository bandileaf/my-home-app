use std::sync::Arc;
use crate::state::AS;
use crate::meta_store;

// The AI panel's "Keep" button: embeds the current conversation (JSON,
// shape owned entirely by the frontend). When embedded meta is true
// (default), this goes to a <file>.meta sidecar instead of the PDF, so the
// buffer-until-Save pattern below only applies to the embedded meta=false
// branch — the sidecar write happens immediately, no Save needed. Needs
// get_mut (not add_highlight's get) because writing an attachment goes
// through pdfium's attachments_mut(), unlike page content objects which
// mutate through an owned PdfPage value.
#[tauri::command]
pub async fn set_chat_history(path: String, json: String, state: AS<'_>) -> Result<(), String> {
    let state = Arc::clone(state.inner());
    let log_state = Arc::clone(&state);
    let embedded = meta_store::is_embedded(&state);

    let path_for_task = path.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        if embedded {
            let mut data = meta_store::read(&state, std::path::Path::new(&path_for_task));
            data.chat_history = Some(json);
            meta_store::write(&state, std::path::Path::new(&path_for_task), &data).map_err(|e| e.to_string())
        } else {
            let mut guard = state.docs.lock().unwrap();
            let doc = guard.get_mut(&path_for_task).ok_or("No document is open")?;
            doc.set_chat_history(&json).map_err(|e| e.to_string())
        }
    })
    .await
    .map_err(|e| e.to_string())?;

    match &result {
        Ok(()) => log_state.log(&format!("set_chat_history: 성공 path={}", path)),
        Err(e) => log_state.log(&format!("set_chat_history: 실패 path={} err={}", path, e)),
    }
    result
}

// Called when a document opens, so the AI panel can restore whatever
// conversation was previously kept instead of starting empty. None means
// nothing was ever kept, as opposed to an empty conversation.
#[tauri::command]
pub async fn get_chat_history(path: String, state: AS<'_>) -> Result<Option<String>, String> {
    let state = Arc::clone(state.inner());
    let embedded = meta_store::is_embedded(&state);
    tauri::async_runtime::spawn_blocking(move || {
        if embedded {
            Ok(meta_store::read(&state, std::path::Path::new(&path)).chat_history)
        } else {
            let guard = state.docs.lock().unwrap();
            let doc = guard.get(&path).ok_or("No document is open")?;
            Ok(doc.get_chat_history())
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

// The AI panel's Keep-dialog "Delete" option — wipes any previously kept
// chat history (from the sidecar when embedded meta is true, from the
// in-memory document otherwise). A no-op success if nothing was ever kept.
#[tauri::command]
pub async fn delete_chat_history(path: String, state: AS<'_>) -> Result<(), String> {
    let state = Arc::clone(state.inner());
    let log_state = Arc::clone(&state);
    let embedded = meta_store::is_embedded(&state);

    let path_for_task = path.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        if embedded {
            let mut data = meta_store::read(&state, std::path::Path::new(&path_for_task));
            data.chat_history = None;
            meta_store::write(&state, std::path::Path::new(&path_for_task), &data).map_err(|e| e.to_string())
        } else {
            let mut guard = state.docs.lock().unwrap();
            let doc = guard.get_mut(&path_for_task).ok_or("No document is open")?;
            doc.delete_chat_history().map_err(|e| e.to_string())
        }
    })
    .await
    .map_err(|e| e.to_string())?;

    match &result {
        Ok(()) => log_state.log(&format!("delete_chat_history: 성공 path={}", path)),
        Err(e) => log_state.log(&format!("delete_chat_history: 실패 path={} err={}", path, e)),
    }
    result
}

// The same Delete option also wipes any saved custom outline — it's meant
// as a general "undo whatever this app has written into this PDF" recovery
// action (e.g. if the document ends up looking corrupted), not just a chat
// history eraser. A no-op success if nothing was ever kept.
#[tauri::command]
pub async fn delete_custom_outline(path: String, state: AS<'_>) -> Result<(), String> {
    let state = Arc::clone(state.inner());
    let log_state = Arc::clone(&state);
    let embedded = meta_store::is_embedded(&state);

    let path_for_task = path.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        if embedded {
            let mut data = meta_store::read(&state, std::path::Path::new(&path_for_task));
            data.custom_outline = None;
            meta_store::write(&state, std::path::Path::new(&path_for_task), &data).map_err(|e| e.to_string())
        } else {
            let mut guard = state.docs.lock().unwrap();
            let doc = guard.get_mut(&path_for_task).ok_or("No document is open")?;
            doc.delete_custom_outline().map_err(|e| e.to_string())
        }
    })
    .await
    .map_err(|e| e.to_string())?;

    match &result {
        Ok(()) => log_state.log(&format!("delete_custom_outline: 성공 path={}", path)),
        Err(e) => log_state.log(&format!("delete_custom_outline: 실패 path={} err={}", path, e)),
    }
    result
}

// Called when a document opens, so the AI panel's OUTLINE button can tell
// whether this document already has a saved custom outline (and show its
// "by AI" state) instead of generating a fresh one every time.
#[tauri::command]
pub async fn get_custom_outline(path: String, state: AS<'_>) -> Result<Option<String>, String> {
    let state = Arc::clone(state.inner());
    let embedded = meta_store::is_embedded(&state);
    tauri::async_runtime::spawn_blocking(move || {
        if embedded {
            Ok(meta_store::read(&state, std::path::Path::new(&path)).custom_outline)
        } else {
            let guard = state.docs.lock().unwrap();
            let doc = guard.get(&path).ok_or("No document is open")?;
            Ok(doc.get_custom_outline())
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

// The AI panel's Outline editor's Save button — same buffer-until-Save
// pattern as set_chat_history.
#[tauri::command]
pub async fn set_custom_outline(path: String, raw: String, state: AS<'_>) -> Result<(), String> {
    let state = Arc::clone(state.inner());
    let log_state = Arc::clone(&state);
    let embedded = meta_store::is_embedded(&state);

    let path_for_task = path.clone();
    let result = tauri::async_runtime::spawn_blocking(move || {
        if embedded {
            let mut data = meta_store::read(&state, std::path::Path::new(&path_for_task));
            data.custom_outline = Some(raw);
            meta_store::write(&state, std::path::Path::new(&path_for_task), &data).map_err(|e| e.to_string())
        } else {
            let mut guard = state.docs.lock().unwrap();
            let doc = guard.get_mut(&path_for_task).ok_or("No document is open")?;
            doc.set_custom_outline(&raw).map_err(|e| e.to_string())
        }
    })
    .await
    .map_err(|e| e.to_string())?;

    match &result {
        Ok(()) => log_state.log(&format!("set_custom_outline: 성공 path={}", path)),
        Err(e) => log_state.log(&format!("set_custom_outline: 실패 path={} err={}", path, e)),
    }
    result
}
