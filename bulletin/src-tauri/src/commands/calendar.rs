use std::sync::Arc;
use tauri::State;
use crate::state::AppState;
use crate::modules::calendar;

#[tauri::command]
pub async fn list_schedules(state: State<'_, Arc<AppState>>) -> Result<Vec<calendar::Schedule>, String> {
    let guard = state.db.lock().await;
    let db = guard.as_ref().ok_or("no db")?;
    calendar::list_schedules(db).await
}

#[tauri::command]
pub async fn create_schedule(
    state: State<'_, Arc<AppState>>,
    title: String, date: String, end_date: Option<String>,
    all_day: bool, start_time: Option<String>, end_time: Option<String>,
    repeat_weekly: bool, repeat_monthly: bool,
    memo: Option<String>, color: String,
) -> Result<(), String> {
    let user_id = state.get_user_id().await?;
    let guard = state.db.lock().await;
    let db = guard.as_ref().ok_or("no db")?;
    calendar::create_schedule(
        db, &user_id, &title, &date,
        end_date.as_deref(), all_day,
        start_time.as_deref(), end_time.as_deref(),
        repeat_weekly, repeat_monthly,
        memo.as_deref(), &color,
    ).await
}

#[tauri::command]
pub async fn delete_schedule(state: State<'_, Arc<AppState>>, id: String) -> Result<(), String> {
    let user_id = state.get_user_id().await?;
    let guard = state.db.lock().await;
    let db = guard.as_ref().ok_or("no db")?;
    calendar::delete_schedule(db, &id, &user_id).await
}
