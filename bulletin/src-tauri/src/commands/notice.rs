use std::sync::Arc;
use tauri::State;
use crate::state::AppState;
use crate::modules::notice;

#[tauri::command]
pub async fn list_notices(state: State<'_, Arc<AppState>>) -> Result<Vec<notice::Notice>, String> {
    let guard = state.db.lock().await;
    let db = guard.as_ref().ok_or("no db")?;
    notice::list_notices(db).await
}

#[tauri::command]
pub async fn create_notice(state: State<'_, Arc<AppState>>, text: String, kind: String) -> Result<notice::Notice, String> {
    let user_id = state.get_user_id().await?;
    let guard = state.db.lock().await;
    let db = guard.as_ref().ok_or("no db")?;
    notice::create_notice(db, &user_id, &text, &kind).await
}

#[tauri::command]
pub async fn create_notice_reply(state: State<'_, Arc<AppState>>, notice_id: String, text: String) -> Result<(), String> {
    let user_id = state.get_user_id().await?;
    let guard = state.db.lock().await;
    let db = guard.as_ref().ok_or("no db")?;
    notice::create_reply(db, &notice_id, &user_id, &text).await
}

#[tauri::command]
pub async fn cast_notice_vote(state: State<'_, Arc<AppState>>, notice_id: String, vote: String) -> Result<(), String> {
    let user_id = state.get_user_id().await?;
    let guard = state.db.lock().await;
    let db = guard.as_ref().ok_or("no db")?;
    notice::cast_vote(db, &notice_id, &user_id, &vote).await
}

#[tauri::command]
pub async fn update_notice(state: State<'_, Arc<AppState>>, notice_id: String, text: String) -> Result<(), String> {
    let guard = state.db.lock().await;
    let db = guard.as_ref().ok_or("no db")?;
    notice::update_notice(db, &notice_id, &text).await
}

#[tauri::command]
pub async fn delete_notice(state: State<'_, Arc<AppState>>, notice_id: String) -> Result<(), String> {
    let user_id = state.get_user_id().await?;
    let guard = state.db.lock().await;
    let db = guard.as_ref().ok_or("no db")?;
    notice::delete_notice(db, &notice_id, &user_id).await
}
