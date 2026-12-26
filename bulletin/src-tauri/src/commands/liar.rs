use std::sync::Arc;
use tauri::State;
use crate::state::AppState;
use crate::modules::games::liar;

pub fn spawn_liar_ping(state: &State<'_, Arc<AppState>>, room_id: String, user_id: String) {
    let state2 = state.inner().clone();
    tauri::async_runtime::spawn(async move {
        let db = state2.db.lock().await.clone();
        if let Some(db) = db {
            liar::ping_room_participants(&db, state2.port, &room_id, &user_id).await;
        }
    });
}

#[tauri::command]
pub async fn get_liar_room(state: State<'_, Arc<AppState>>) -> Result<Option<liar::LiarRoomView>, String> {
    let user_id = state.get_user_id().await?;
    let guard = state.db.lock().await;
    let db = guard.as_ref().ok_or("no db")?;
    Ok(liar::get_latest(db).await?.map(|room| liar::build_room_view(&room, &user_id)))
}

#[tauri::command]
pub async fn join_liar_room(state: State<'_, Arc<AppState>>) -> Result<liar::LiarRoomView, String> {
    let user_id = state.get_user_id().await?;
    let room = {
        let guard = state.db.lock().await;
        let db = guard.as_ref().ok_or("no db")?;
        liar::join(db, &user_id).await?
    };
    spawn_liar_ping(&state, room.id.clone(), user_id.clone());
    Ok(liar::build_room_view(&room, &user_id))
}

#[tauri::command]
pub async fn leave_liar_room(state: State<'_, Arc<AppState>>) -> Result<(), String> {
    let user_id = state.get_user_id().await?;
    let room = {
        let guard = state.db.lock().await;
        let db = guard.as_ref().ok_or("no db")?;
        liar::leave(db, &user_id).await?
    };
    if let Some(room) = room {
        spawn_liar_ping(&state, room.id, user_id);
    }
    Ok(())
}

#[tauri::command]
pub async fn toggle_liar_ready(state: State<'_, Arc<AppState>>, room_id: String) -> Result<liar::LiarRoomView, String> {
    let user_id = state.get_user_id().await?;
    let room = {
        let guard = state.db.lock().await;
        let db = guard.as_ref().ok_or("no db")?;
        liar::toggle_ready(db, &room_id, &user_id).await?
    };
    spawn_liar_ping(&state, room.id.clone(), user_id.clone());
    Ok(liar::build_room_view(&room, &user_id))
}

#[tauri::command]
pub async fn open_liar_voting(state: State<'_, Arc<AppState>>, room_id: String) -> Result<liar::LiarRoomView, String> {
    let user_id = state.get_user_id().await?;
    let room = {
        let guard = state.db.lock().await;
        let db = guard.as_ref().ok_or("no db")?;
        liar::open_voting(db, &room_id).await?
    };
    spawn_liar_ping(&state, room.id.clone(), user_id.clone());
    Ok(liar::build_room_view(&room, &user_id))
}

#[tauri::command]
pub async fn cast_liar_vote(state: State<'_, Arc<AppState>>, room_id: String, target_user_id: String) -> Result<liar::LiarRoomView, String> {
    let user_id = state.get_user_id().await?;
    let room = {
        let guard = state.db.lock().await;
        let db = guard.as_ref().ok_or("no db")?;
        liar::cast_vote(db, &room_id, &user_id, &target_user_id).await?
    };
    spawn_liar_ping(&state, room.id.clone(), user_id.clone());
    Ok(liar::build_room_view(&room, &user_id))
}

#[tauri::command]
pub async fn list_liar_messages(state: State<'_, Arc<AppState>>, room_id: String) -> Result<Vec<liar::LiarMessage>, String> {
    let guard = state.db.lock().await;
    let db = guard.as_ref().ok_or("no db")?;
    liar::list_messages(db, &room_id).await
}

#[tauri::command]
pub async fn send_liar_message(state: State<'_, Arc<AppState>>, room_id: String, text: String) -> Result<(), String> {
    let user_id = state.get_user_id().await?;
    {
        let guard = state.db.lock().await;
        let db = guard.as_ref().ok_or("no db")?;
        liar::send_message(db, &room_id, &user_id, &text).await?;
    }
    spawn_liar_ping(&state, room_id, user_id);
    Ok(())
}

#[tauri::command]
pub async fn reset_liar_game(state: State<'_, Arc<AppState>>) -> Result<(), String> {
    let user_id = state.get_user_id().await?;
    {
        let guard = state.db.lock().await;
        let db = guard.as_ref().ok_or("no db")?;
        liar::reset(db).await?;
    }
    let state2 = state.inner().clone();
    tauri::async_runtime::spawn(async move {
        let db = state2.db.lock().await.clone();
        if let Some(db) = db {
            liar::ping_all_online_users(&db, state2.port, &user_id).await;
        }
    });
    Ok(())
}
