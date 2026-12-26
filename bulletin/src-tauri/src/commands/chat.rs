use std::sync::Arc;
use tauri::State;
use crate::state::AppState;
use crate::modules::{chat, games};

#[tauri::command]
pub async fn list_chat_messages(state: State<'_, Arc<AppState>>) -> Result<Vec<chat::ChatMessage>, String> {
    let guard = state.db.lock().await;
    let db = guard.as_ref().ok_or("no db")?;
    chat::list_messages(db).await
}

pub async fn notify_online_users_chat(state: &Arc<AppState>, text: &str) {
    let sender = state.session.lock().await.as_ref()
        .and_then(|s| s.alias.clone())
        .unwrap_or_else(|| state.hostname.clone());
    let db = state.db.lock().await.clone();
    if let Some(db) = db {
        chat::notify_chat_to_all(&db, state.port, &sender, text).await;
    }
}

#[tauri::command]
pub async fn send_chat_message(state: State<'_, Arc<AppState>>, text: String) -> Result<(), String> {
    let user_id = state.get_user_id().await?;
    {
        let guard = state.db.lock().await;
        let db = guard.as_ref().ok_or("no db")?;
        if games::is_chat_blocked(db, &user_id).await {
            return Err("라이어 게임에서 라이어를 찾지 못해 채팅이 제한되었습니다".to_string());
        }
        chat::send_message(db, &user_id, &text).await?;
    }
    let state2 = state.inner().clone();
    let text2 = text.clone();
    tauri::async_runtime::spawn(async move { notify_online_users_chat(&state2, &text2).await; });
    Ok(())
}

#[tauri::command]
pub async fn delete_chat_message(state: State<'_, Arc<AppState>>, id: String) -> Result<(), String> {
    let user_id = state.get_user_id().await?;
    let guard = state.db.lock().await;
    let db = guard.as_ref().ok_or("no db")?;
    chat::delete_message(db, &id, &user_id).await
}

#[tauri::command]
pub async fn mark_messages_read(state: State<'_, Arc<AppState>>) -> Result<(), String> {
    let user_id = state.get_user_id().await?;
    let guard = state.db.lock().await;
    let db = guard.as_ref().ok_or("no db")?;
    chat::mark_read(db, &user_id).await
}
