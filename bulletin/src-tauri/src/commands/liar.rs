use std::sync::Arc;
use tauri::State;
use crate::state::AppState;
use crate::modules::games::liar;
use crate::modules::games::liar_rules::RoomView;

fn spawn_liar_ping(state: &State<'_, Arc<AppState>>, user_ids: Vec<String>, my_id: String) {
    let state2 = state.inner().clone();
    tauri::async_runtime::spawn(async move {
        let db = state2.db.lock().await.clone();
        if let Some(db) = db {
            liar::ping_users(&db, state2.port, &user_ids, &my_id).await;
        }
    });
}

fn room_user_ids(room: &crate::modules::games::liar_rules::Room) -> Vec<String> {
    room.participants.iter().map(|p| p.user_id.clone()).collect()
}

#[tauri::command]
pub async fn get_liar_room(state: State<'_, Arc<AppState>>) -> Result<Option<RoomView>, String> {
    let user_id = state.get_user_id().await?;
    let guard = state.db.lock().await;
    let db = guard.as_ref().ok_or("no db")?;
    Ok(liar::get_room(db).await?.map(|room| liar::build_room_view(&room, &user_id)))
}

#[tauri::command]
pub async fn join_liar_room(state: State<'_, Arc<AppState>>) -> Result<RoomView, String> {
    let user_id = state.get_user_id().await?;
    let room = {
        let guard = state.db.lock().await;
        let db = guard.as_ref().ok_or("no db")?;
        liar::join_room(db, &user_id).await?
    };
    spawn_liar_ping(&state, room_user_ids(&room), user_id.clone());
    Ok(liar::build_room_view(&room, &user_id))
}

#[tauri::command]
pub async fn leave_liar_room(state: State<'_, Arc<AppState>>) -> Result<(), String> {
    let user_id = state.get_user_id().await?;
    let remaining = {
        let guard = state.db.lock().await;
        let db = guard.as_ref().ok_or("no db")?;
        liar::leave_room(db, &user_id).await?
    };
    spawn_liar_ping(&state, remaining, user_id);
    Ok(())
}

#[tauri::command]
pub async fn start_liar_game(state: State<'_, Arc<AppState>>) -> Result<RoomView, String> {
    let user_id = state.get_user_id().await?;
    let room = {
        let guard = state.db.lock().await;
        let db = guard.as_ref().ok_or("no db")?;
        liar::start_game(db, &user_id).await?
    };
    spawn_liar_ping(&state, room_user_ids(&room), user_id.clone());
    Ok(liar::build_room_view(&room, &user_id))
}

#[tauri::command]
pub async fn select_liar_vote(state: State<'_, Arc<AppState>>, target_user_id: String) -> Result<RoomView, String> {
    let user_id = state.get_user_id().await?;
    let room = {
        let guard = state.db.lock().await;
        let db = guard.as_ref().ok_or("no db")?;
        liar::select_vote(db, &user_id, &target_user_id).await?
    };
    spawn_liar_ping(&state, room_user_ids(&room), user_id.clone());
    Ok(liar::build_room_view(&room, &user_id))
}

#[tauri::command]
pub async fn confirm_liar_vote(state: State<'_, Arc<AppState>>) -> Result<RoomView, String> {
    let user_id = state.get_user_id().await?;
    let room = {
        let guard = state.db.lock().await;
        let db = guard.as_ref().ok_or("no db")?;
        liar::confirm_vote(db, &user_id).await?
    };
    spawn_liar_ping(&state, room_user_ids(&room), user_id.clone());
    Ok(liar::build_room_view(&room, &user_id))
}

#[tauri::command]
pub async fn list_liar_messages(state: State<'_, Arc<AppState>>) -> Result<Vec<liar::LiarMessage>, String> {
    let user_id = state.get_user_id().await?;
    let guard = state.db.lock().await;
    let db = guard.as_ref().ok_or("no db")?;
    liar::list_messages(db, &user_id).await
}

#[tauri::command]
pub async fn send_liar_message(state: State<'_, Arc<AppState>>, text: String) -> Result<(), String> {
    let user_id = state.get_user_id().await?;
    let room_users = {
        let guard = state.db.lock().await;
        let db = guard.as_ref().ok_or("no db")?;
        liar::send_message(db, &user_id, &text).await?;
        liar::get_room(db).await?.map(|r| room_user_ids(&r)).unwrap_or_default()
    };
    spawn_liar_ping(&state, room_users, user_id);
    Ok(())
}

#[tauri::command]
pub async fn reset_liar_game(state: State<'_, Arc<AppState>>) -> Result<(), String> {
    let user_id = state.get_user_id().await?;
    {
        let guard = state.db.lock().await;
        let db = guard.as_ref().ok_or("no db")?;
        liar::reset_game(db).await?;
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
