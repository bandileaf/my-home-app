use std::sync::Arc;
use tauri::State;
use crate::state::AppState;
use crate::modules::user;

#[tauri::command]
pub async fn get_session(state: State<'_, Arc<AppState>>) -> Result<Option<user::UserSession>, String> {
    Ok(state.session.lock().await.clone())
}

#[tauri::command]
pub async fn list_users(state: State<'_, Arc<AppState>>) -> Result<Vec<user::UserProfile>, String> {
    let guard = state.db.lock().await;
    let db = guard.as_ref().ok_or("no db")?;
    user::list_users(db).await
}

#[tauri::command]
pub async fn save_alias(state: State<'_, Arc<AppState>>, alias: Option<String>) -> Result<(), String> {
    let user_id = state.get_user_id().await?;
    let guard = state.db.lock().await;
    let db = guard.as_ref().ok_or("no db")?;
    user::save_alias(db, &user_id, alias.as_deref()).await?;
    let mut s = state.session.lock().await;
    if let Some(ref mut session) = *s { session.alias = alias; }
    Ok(())
}

#[tauri::command]
pub async fn save_avatar(state: State<'_, Arc<AppState>>, avatar: Option<String>) -> Result<(), String> {
    let user_id = state.get_user_id().await?;
    let guard = state.db.lock().await;
    let db = guard.as_ref().ok_or("no db")?;
    user::save_avatar(db, &user_id, avatar.as_deref()).await?;
    let mut s = state.session.lock().await;
    if let Some(ref mut session) = *s { session.avatar = avatar; }
    Ok(())
}
