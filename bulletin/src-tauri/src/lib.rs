mod core;
mod modules;

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::Arc;
use tokio::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::menu::{Menu, MenuItem};

use core::{db::DbClient, system::{self, Settings}, update, window::{WindowState, Page}, notify::{self, NotifyQueue, PendingEvents}, scheduler::{Scheduler, self}};
use modules::{notice, chat, calendar, user, admin, menu, games};
use modules::games::liar;

// 테스트용: UpdateHandle 임시 보관
pub struct TestHandle(pub std::sync::Mutex<Option<notify::UpdateHandle>>);

pub struct AppState {
    pub settings_path: String,
    pub log_path: String,
    pub device_id: String,
    pub hostname: String,
    pub db: Mutex<Option<DbClient>>,
    pub db_error: Mutex<Option<String>>,
    pub session: Mutex<Option<user::UserSession>>,
    pub window: WindowState,
    pub notify: NotifyQueue,
    pub sched: Scheduler,
    pub shared_files: Mutex<HashMap<String, PathBuf>>,
}

impl AppState {
    #[track_caller]
    pub fn log(&self, msg: &str) {
        let loc = std::panic::Location::caller();
        let file = loc.file();
        let fname = file.rsplit(['/', '\\']).next().unwrap_or(file);
        system::log(&self.log_path, &format!("[{}] {}", fname, msg));
    }

    async fn get_user_id(&self) -> Result<String, String> {
        let s = self.session.lock().await;
        s.as_ref().map(|s| s.user_id.clone()).ok_or_else(|| "not logged in".to_string())
    }
}

// ─── commands: notices ────────────────────────────────────────────────────────

#[tauri::command]
async fn list_notices(state: State<'_, Arc<AppState>>) -> Result<Vec<notice::Notice>, String> {
    let guard = state.db.lock().await;
    let db = guard.as_ref().ok_or("no db")?;
    notice::list_notices(db).await
}

#[tauri::command]
async fn create_notice(state: State<'_, Arc<AppState>>, text: String, kind: String) -> Result<notice::Notice, String> {
    let user_id = state.get_user_id().await?;
    let guard = state.db.lock().await;
    let db = guard.as_ref().ok_or("no db")?;
    notice::create_notice(db, &user_id, &text, &kind).await
}

#[tauri::command]
async fn create_reply(state: State<'_, Arc<AppState>>, notice_id: String, text: String) -> Result<(), String> {
    let user_id = state.get_user_id().await?;
    let guard = state.db.lock().await;
    let db = guard.as_ref().ok_or("no db")?;
    notice::create_reply(db, &notice_id, &user_id, &text).await
}

#[tauri::command]
async fn cast_vote(state: State<'_, Arc<AppState>>, notice_id: String, vote: String) -> Result<(), String> {
    let user_id = state.get_user_id().await?;
    let guard = state.db.lock().await;
    let db = guard.as_ref().ok_or("no db")?;
    notice::cast_vote(db, &notice_id, &user_id, &vote).await
}

#[tauri::command]
async fn update_notice(state: State<'_, Arc<AppState>>, notice_id: String, text: String) -> Result<(), String> {
    let guard = state.db.lock().await;
    let db = guard.as_ref().ok_or("no db")?;
    notice::update_notice(db, &notice_id, &text).await
}

#[tauri::command]
async fn delete_notice(state: State<'_, Arc<AppState>>, notice_id: String) -> Result<(), String> {
    let user_id = state.get_user_id().await?;
    let guard = state.db.lock().await;
    let db = guard.as_ref().ok_or("no db")?;
    notice::delete_notice(db, &notice_id, &user_id).await
}

// ─── commands: menu polls ───────────────────────────────────────────────────────

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}

fn schedule_menu_close(state: Arc<AppState>, poll_id: String, deadline_ms: i64) {
    let delay = (deadline_ms - now_ms()).max(0) as u64;
    let label = format!("menu_close:{}", poll_id);
    let state2 = state.clone();
    let pid2 = poll_id.clone();
    state.sched.after(&label, delay, move || async move {
        let guard = state2.db.lock().await;
        if let Some(db) = guard.as_ref() {
            if let Ok(Some(poll)) = menu::get_poll(db, &pid2).await {
                if !poll.closed {
                    let _ = menu::close_poll(db, &pid2).await;
                    state2.notify.menu(pid2.clone(), format!("마감: {}", poll.title));
                }
            }
        }
    });
}

#[tauri::command]
async fn list_menu_polls(state: State<'_, Arc<AppState>>) -> Result<Vec<menu::MenuPoll>, String> {
    let guard = state.db.lock().await;
    let db = guard.as_ref().ok_or("no db")?;
    menu::list_polls(db).await
}

#[tauri::command]
async fn create_menu_poll(state: State<'_, Arc<AppState>>, title: String, deadline: i64) -> Result<menu::MenuPoll, String> {
    let user_id = state.get_user_id().await?;
    let poll = {
        let guard = state.db.lock().await;
        let db = guard.as_ref().ok_or("no db")?;
        menu::create_poll(db, &user_id, &title, deadline).await?
    };
    schedule_menu_close(state.inner().clone(), poll.id.clone(), deadline);

    let state2 = state.inner().clone();
    let (uid2, pid2, title2) = (user_id.clone(), poll.id.clone(), title.clone());
    tauri::async_runtime::spawn(async move {
        let db = state2.db.lock().await.clone();
        if let Some(db) = db {
            menu::push_to_others(&db, &uid2, &pid2, &title2).await;
        }
    });

    Ok(poll)
}

#[tauri::command]
async fn add_menu_option(state: State<'_, Arc<AppState>>, poll_id: String, text: String) -> Result<(), String> {
    let user_id = state.get_user_id().await?;
    let guard = state.db.lock().await;
    let db = guard.as_ref().ok_or("no db")?;
    menu::add_option(db, &poll_id, &user_id, &text).await
}

#[tauri::command]
async fn cast_menu_vote(state: State<'_, Arc<AppState>>, poll_id: String, option_id: String) -> Result<(), String> {
    let user_id = state.get_user_id().await?;
    let guard = state.db.lock().await;
    let db = guard.as_ref().ok_or("no db")?;
    menu::cast_vote(db, &poll_id, &user_id, &option_id).await
}

#[tauri::command]
async fn delete_menu_poll(state: State<'_, Arc<AppState>>, poll_id: String) -> Result<(), String> {
    let user_id = state.get_user_id().await?;
    let guard = state.db.lock().await;
    let db = guard.as_ref().ok_or("no db")?;
    menu::delete_poll(db, &poll_id, &user_id).await
}

#[tauri::command]
fn menu_enter(state: State<'_, Arc<AppState>>, app: AppHandle) {
    menu::enter(state.inner().clone(), app);
}

// ─── commands: games (liar) ──────────────────────────────────────────────────

fn spawn_liar_push(state: &State<'_, Arc<AppState>>, room_id: String, user_id: String) {
    let state2 = state.inner().clone();
    tauri::async_runtime::spawn(async move {
        let db = state2.db.lock().await.clone();
        if let Some(db) = db {
            liar::push_to_others(&db, &room_id, &user_id).await;
        }
    });
}

#[tauri::command]
async fn liar_get_room(state: State<'_, Arc<AppState>>) -> Result<Option<liar::LiarRoomView>, String> {
    let user_id = state.get_user_id().await?;
    let guard = state.db.lock().await;
    let db = guard.as_ref().ok_or("no db")?;
    Ok(liar::get_latest(db).await?.map(|room| liar::to_view(&room, &user_id)))
}

#[tauri::command]
async fn liar_join(state: State<'_, Arc<AppState>>) -> Result<liar::LiarRoomView, String> {
    let user_id = state.get_user_id().await?;
    let room = {
        let guard = state.db.lock().await;
        let db = guard.as_ref().ok_or("no db")?;
        liar::join(db, &user_id).await?
    };
    spawn_liar_push(&state, room.id.clone(), user_id.clone());
    Ok(liar::to_view(&room, &user_id))
}

#[tauri::command]
async fn liar_leave(state: State<'_, Arc<AppState>>) -> Result<(), String> {
    let user_id = state.get_user_id().await?;
    let room = {
        let guard = state.db.lock().await;
        let db = guard.as_ref().ok_or("no db")?;
        liar::leave(db, &user_id).await?
    };
    if let Some(room) = room {
        spawn_liar_push(&state, room.id, user_id);
    }
    Ok(())
}

#[tauri::command]
async fn liar_toggle_ready(state: State<'_, Arc<AppState>>, room_id: String) -> Result<liar::LiarRoomView, String> {
    let user_id = state.get_user_id().await?;
    let room = {
        let guard = state.db.lock().await;
        let db = guard.as_ref().ok_or("no db")?;
        liar::toggle_ready(db, &room_id, &user_id).await?
    };
    spawn_liar_push(&state, room.id.clone(), user_id.clone());
    Ok(liar::to_view(&room, &user_id))
}

#[tauri::command]
async fn liar_open_voting(state: State<'_, Arc<AppState>>, room_id: String) -> Result<liar::LiarRoomView, String> {
    let user_id = state.get_user_id().await?;
    let room = {
        let guard = state.db.lock().await;
        let db = guard.as_ref().ok_or("no db")?;
        liar::open_voting(db, &room_id).await?
    };
    spawn_liar_push(&state, room.id.clone(), user_id.clone());
    Ok(liar::to_view(&room, &user_id))
}

#[tauri::command]
async fn liar_cast_vote(state: State<'_, Arc<AppState>>, room_id: String, target_user_id: String) -> Result<liar::LiarRoomView, String> {
    let user_id = state.get_user_id().await?;
    let room = {
        let guard = state.db.lock().await;
        let db = guard.as_ref().ok_or("no db")?;
        liar::cast_vote(db, &room_id, &user_id, &target_user_id).await?
    };
    spawn_liar_push(&state, room.id.clone(), user_id.clone());
    Ok(liar::to_view(&room, &user_id))
}

#[tauri::command]
async fn liar_list_messages(state: State<'_, Arc<AppState>>, room_id: String) -> Result<Vec<liar::LiarMessage>, String> {
    let guard = state.db.lock().await;
    let db = guard.as_ref().ok_or("no db")?;
    liar::list_messages(db, &room_id).await
}

#[tauri::command]
async fn liar_send_message(state: State<'_, Arc<AppState>>, room_id: String, text: String) -> Result<(), String> {
    let user_id = state.get_user_id().await?;
    {
        let guard = state.db.lock().await;
        let db = guard.as_ref().ok_or("no db")?;
        liar::send_message(db, &room_id, &user_id, &text).await?;
    }
    spawn_liar_push(&state, room_id, user_id);
    Ok(())
}

#[tauri::command]
async fn liar_reset(state: State<'_, Arc<AppState>>) -> Result<(), String> {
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
            liar::push_reset_to_all(&db, &user_id).await;
        }
    });
    Ok(())
}

// ─── commands: chat ───────────────────────────────────────────────────────────

#[tauri::command]
async fn list_messages(state: State<'_, Arc<AppState>>) -> Result<Vec<chat::ChatMessage>, String> {
    let guard = state.db.lock().await;
    let db = guard.as_ref().ok_or("no db")?;
    chat::list_messages(db).await
}

async fn push_after_send(state: &Arc<AppState>, text: &str) {
    let sender = state.session.lock().await.as_ref()
        .and_then(|s| s.alias.clone())
        .unwrap_or_else(|| state.hostname.clone());
    // DB 락은 클라이언트 복제까지만 — push 네트워크 호출 동안 다른 명령(예: list_messages)이 막히지 않도록 즉시 해제
    let db = state.db.lock().await.clone();
    if let Some(db) = db {
        chat::push_to_all(&db, &sender, text).await;
    }
}

#[tauri::command]
async fn send_message(state: State<'_, Arc<AppState>>, text: String) -> Result<(), String> {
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
    tauri::async_runtime::spawn(async move { push_after_send(&state2, &text2).await; });
    Ok(())
}

#[tauri::command]
async fn delete_message(state: State<'_, Arc<AppState>>, id: String) -> Result<(), String> {
    let user_id = state.get_user_id().await?;
    let guard = state.db.lock().await;
    let db = guard.as_ref().ok_or("no db")?;
    chat::delete_message(db, &id, &user_id).await
}

#[tauri::command]
async fn mark_read(state: State<'_, Arc<AppState>>) -> Result<(), String> {
    let user_id = state.get_user_id().await?;
    let guard = state.db.lock().await;
    let db = guard.as_ref().ok_or("no db")?;
    chat::mark_read(db, &user_id).await
}

#[tauri::command]
async fn chat_share_file(state: State<'_, Arc<AppState>>, path: String) -> Result<(), String> {
    let user_id = state.get_user_id().await?;
    let pb = PathBuf::from(&path);
    let name = pb.file_name().map(|s| s.to_string_lossy().into_owned()).ok_or("invalid path")?;
    let size = std::fs::metadata(&pb).map_err(|e| e.to_string())?.len();
    let file_id = uuid::Uuid::new_v4().to_string();
    state.shared_files.lock().await.insert(file_id.clone(), pb);

    let text = chat::encode_file_message(&chat::FileMeta { id: file_id, name, size });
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
    tauri::async_runtime::spawn(async move { push_after_send(&state2, &text2).await; });
    Ok(())
}

// path 하나당 shared_files에 등록하고 FileMeta(id/name/size)로 반환 — 실제 바이트는 DB에
// 저장하지 않고, 전송자 기기에서 download_shared_file로 직접 받아간다.
async fn register_shared_files(state: &AppState, paths: &[String]) -> Result<Vec<chat::FileMeta>, String> {
    let mut metas = Vec::new();
    for path in paths {
        let pb = PathBuf::from(path);
        let name = pb.file_name().map(|s| s.to_string_lossy().into_owned()).ok_or("invalid path")?;
        let size = std::fs::metadata(&pb).map_err(|e| e.to_string())?.len();
        let file_id = uuid::Uuid::new_v4().to_string();
        state.shared_files.lock().await.insert(file_id.clone(), pb);
        metas.push(chat::FileMeta { id: file_id, name, size });
    }
    Ok(metas)
}

// 알림장 파일공유 공지는 제목 + 파일 목록(FileShareBody)을 text 컬럼에 마커로 저장.
#[tauri::command]
async fn notice_share_file(state: State<'_, Arc<AppState>>, title: String, paths: Vec<String>) -> Result<notice::Notice, String> {
    let user_id = state.get_user_id().await?;
    let metas = register_shared_files(&state, &paths).await?;
    let text = notice::encode_file_share(&title, &metas);
    let guard = state.db.lock().await;
    let db = guard.as_ref().ok_or("no db")?;
    notice::create_notice(db, &user_id, &text, "file_share").await
}

// 이미 게시된 파일공유 공지에 파일을 이어서 추가 — 작성자 본인만 가능.
#[tauri::command]
async fn notice_add_files(state: State<'_, Arc<AppState>>, notice_id: String, paths: Vec<String>) -> Result<notice::Notice, String> {
    let user_id = state.get_user_id().await?;
    let (title, mut files) = {
        let guard = state.db.lock().await;
        let db = guard.as_ref().ok_or("no db")?;
        let current = notice::get_notice(db, &notice_id).await?.ok_or("공지를 찾을 수 없습니다")?;
        if current.user_id != user_id { return Err("본인 글에만 파일을 추가할 수 있습니다".to_string()); }
        let body = notice::decode_file_share(&current.text).ok_or("파일공유 글이 아닙니다")?;
        (body.title, body.files)
    };
    let new_metas = register_shared_files(&state, &paths).await?;
    files.extend(new_metas);
    let text = notice::encode_file_share(&title, &files);
    let guard = state.db.lock().await;
    let db = guard.as_ref().ok_or("no db")?;
    notice::update_notice(db, &notice_id, &text).await?;
    notice::get_notice(db, &notice_id).await?.ok_or("공지를 찾을 수 없습니다".to_string())
}

// 파일공유 공지의 파일을 내려받은 뒤 "누가 받았는지"를 text 마커에 함께 기록.
#[tauri::command]
async fn notice_mark_downloaded(state: State<'_, Arc<AppState>>, notice_id: String, file_id: String) -> Result<notice::Notice, String> {
    let user_id = state.get_user_id().await?;
    let guard = state.db.lock().await;
    let db = guard.as_ref().ok_or("no db")?;
    let current = notice::get_notice(db, &notice_id).await?.ok_or("공지를 찾을 수 없습니다")?;
    if let Some(new_text) = notice::mark_downloaded(&current.text, &file_id, &user_id, now_ms()) {
        notice::update_notice(db, &notice_id, &new_text).await?;
    }
    notice::get_notice(db, &notice_id).await?.ok_or("공지를 찾을 수 없습니다".to_string())
}

// chat_share_file / notice_share_file 모두가 쓰는 공통 다운로드 — 전송자 user_id로 IP를 찾아
// 그 기기의 컨트롤 서버(:61799)에서 직접 스트리밍 받는다 (DB 경유 없음).
#[tauri::command]
async fn download_shared_file(state: State<'_, Arc<AppState>>, app: AppHandle, sender_user_id: String, file_id: String, dest_path: String) -> Result<String, String> {
    use futures_util::StreamExt;
    use tokio::io::AsyncWriteExt;

    let ip = {
        let guard = state.db.lock().await;
        let db = guard.as_ref().ok_or("no db")?;
        let row = db.select_one("users", &format!("id=eq.{}&select=ip", sender_user_id)).await?
            .ok_or("보낸 사람을 찾을 수 없음")?;
        row["ip"].as_str().ok_or("보낸 사람의 IP를 알 수 없음")?.to_string()
    };

    // 연결 자체가 안 되면(상대방 꺼짐/다른 네트워크) 5초 안에 실패. 연결된 후에는
    // 큰 파일도 끝까지 받을 수 있게 전체 요청 타임아웃을 두지 않음.
    let client = reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(5))
        .build()
        .map_err(|e| e.to_string())?;

    let url = format!("http://{}:61799/chat-file/{}", ip, file_id);
    let resp = client.get(&url).send().await.map_err(|e| {
        if e.is_connect() || e.is_timeout() {
            "상대방 기기에 연결할 수 없습니다 (꺼져있거나 네트워크가 다름)".to_string()
        } else {
            format!("요청 실패: {}", e)
        }
    })?;

    if resp.status() == reqwest::StatusCode::NOT_FOUND {
        return Err("상대방이 앱을 재시작해서 공유가 만료됐습니다. 다시 보내달라고 요청하세요".to_string());
    }
    if !resp.status().is_success() {
        return Err(format!("다운로드 실패: HTTP {}", resp.status()));
    }

    let total = resp.content_length();
    let mut file = tokio::fs::File::create(&dest_path).await
        .map_err(|e| format!("파일 저장 실패: {}", e))?;

    let mut received: u64 = 0;
    let mut stream = resp.bytes_stream();
    let mut last_emit = std::time::Instant::now();

    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|e| format!("전송 중 연결이 끊어짐: {}", e))?;
        file.write_all(&chunk).await.map_err(|e| format!("파일 저장 실패: {}", e))?;
        received += chunk.len() as u64;
        if last_emit.elapsed().as_millis() >= 150 {
            let _ = app.emit("chat-download-progress", serde_json::json!({
                "fileId": file_id, "received": received, "total": total,
            }));
            last_emit = std::time::Instant::now();
        }
    }
    let _ = app.emit("chat-download-progress", serde_json::json!({
        "fileId": file_id, "received": received, "total": total, "done": true,
    }));

    state.log(&format!("chat: file saved {}", dest_path));
    Ok(dest_path)
}

// ─── commands: calendar ───────────────────────────────────────────────────────

#[tauri::command]
async fn list_schedules(state: State<'_, Arc<AppState>>) -> Result<Vec<calendar::Schedule>, String> {
    let guard = state.db.lock().await;
    let db = guard.as_ref().ok_or("no db")?;
    calendar::list_schedules(db).await
}

#[tauri::command]
async fn create_schedule(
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
async fn delete_schedule(state: State<'_, Arc<AppState>>, id: String) -> Result<(), String> {
    let user_id = state.get_user_id().await?;
    let guard = state.db.lock().await;
    let db = guard.as_ref().ok_or("no db")?;
    calendar::delete_schedule(db, &id, &user_id).await
}

// ─── commands: users ──────────────────────────────────────────────────────────

#[tauri::command]
async fn get_session(state: State<'_, Arc<AppState>>) -> Result<Option<user::UserSession>, String> {
    Ok(state.session.lock().await.clone())
}

#[tauri::command]
async fn list_users(state: State<'_, Arc<AppState>>) -> Result<Vec<user::UserProfile>, String> {
    let guard = state.db.lock().await;
    let db = guard.as_ref().ok_or("no db")?;
    user::list_users(db).await
}

#[tauri::command]
async fn save_alias(state: State<'_, Arc<AppState>>, alias: Option<String>) -> Result<(), String> {
    let user_id = state.get_user_id().await?;
    let guard = state.db.lock().await;
    let db = guard.as_ref().ok_or("no db")?;
    user::save_alias(db, &user_id, alias.as_deref()).await?;
    let mut s = state.session.lock().await;
    if let Some(ref mut session) = *s { session.alias = alias; }
    Ok(())
}

#[tauri::command]
async fn save_avatar(state: State<'_, Arc<AppState>>, avatar: Option<String>) -> Result<(), String> {
    let user_id = state.get_user_id().await?;
    let guard = state.db.lock().await;
    let db = guard.as_ref().ok_or("no db")?;
    user::save_avatar(db, &user_id, avatar.as_deref()).await?;
    let mut s = state.session.lock().await;
    if let Some(ref mut session) = *s { session.avatar = avatar; }
    Ok(())
}

// ─── commands: settings & system ─────────────────────────────────────────────

#[tauri::command]
async fn get_settings(state: State<'_, Arc<AppState>>) -> Result<Option<Settings>, String> {
    Ok(system::read_settings(&state.settings_path))
}

#[tauri::command]
async fn save_settings_cmd(state: State<'_, Arc<AppState>>, value: serde_json::Value) -> Result<(), String> {
    system::save_settings(&state.settings_path, &value).map_err(|e| e.to_string())
}

#[tauri::command]
async fn has_settings(state: State<'_, Arc<AppState>>) -> Result<bool, String> {
    Ok(std::path::Path::new(&state.settings_path).exists())
}

#[derive(serde::Serialize)]
struct DbStatus {
    ready: bool,
    error: Option<String>,
}

#[tauri::command]
async fn get_db_status(state: State<'_, Arc<AppState>>) -> Result<DbStatus, String> {
    Ok(DbStatus {
        ready: state.db.lock().await.is_some(),
        error: state.db_error.lock().await.clone(),
    })
}

// Lets a user stuck on DbErrorPage retry without restarting the whole app.
#[tauri::command]
async fn retry_db_init(state: State<'_, Arc<AppState>>, app: AppHandle) -> Result<(), String> {
    *state.db_error.lock().await = None;
    let state = state.inner().clone();
    tauri::async_runtime::spawn(async move {
        init_db_and_session(state, app).await;
    });
    Ok(())
}

#[tauri::command]
async fn is_admin(state: State<'_, Arc<AppState>>) -> Result<bool, String> {
    Ok(system::read_settings(&state.settings_path).map(|s| s.admin).unwrap_or(false))
}

// ─── commands: window ────────────────────────────────────────────────────────

fn sep(label: &str, ch: char) -> String {
    let total = 52usize;
    let inner = format!(" {} ", label);
    let fill  = total.saturating_sub(inner.len());
    let left  = fill / 2;
    format!("{}{}{}", ch.to_string().repeat(left), inner, ch.to_string().repeat(fill - left))
}

fn page_label(page: &str) -> &str {
    match page {
        "messenger" => "CHAT",
        "notices"   => "NOTICES",
        "calendar"  => "CALENDAR",
        "admin"     => "ADMIN",
        other       => other,
    }
}

#[tauri::command]
fn hide_window(app: AppHandle, state: State<'_, Arc<AppState>>) {
    state.log(&sep("TO TRAY", '='));
    if let Some(w) = app.get_webview_window("main") { let _ = w.hide(); }
    state.window.set_visible(false);
}

// 트레이 "종료" 메뉴와 admin 모드 타이틀바의 X 버튼이 공유하는 종료 절차
async fn do_quit(app: AppHandle, state: Arc<AppState>) {
    if let Some(w) = app.get_webview_window("main") {
        if let Ok(size) = w.inner_size() {
            persist_window_bounds(&state, size.width, size.height).await;
        }
    }
    let guard = state.db.lock().await;
    let session_guard = state.session.lock().await;
    if let (Some(db), Some(session)) = (guard.as_ref(), session_guard.as_ref()) {
        let _ = user::set_offline(db, &session.user_id).await;
    }
    app.exit(0);
}

#[tauri::command]
async fn quit_app(app: AppHandle, state: State<'_, Arc<AppState>>) -> Result<(), String> {
    do_quit(app, state.inner().clone()).await;
    Ok(())
}

#[tauri::command]
fn show_window(app: AppHandle, state: State<'_, Arc<AppState>>) {
    state.log(&sep("FROM TRAY", '='));
    if let Some(w) = app.get_webview_window("main") {
        let monitor = w.current_monitor().ok().flatten()
            .and_then(|m| m.name().map(|s| s.to_string()));
        state.window.set_monitor(monitor);
        let _ = w.show();
        let _ = w.set_focus();
    }
    state.window.set_visible(true);
}

#[tauri::command]
fn set_active_page(state: State<'_, Arc<AppState>>, page: String) {
    state.log(&sep(&format!("ENTER {}", page_label(&page)), '-'));
    state.window.set_page(Page::from_str(&page));
}

#[tauri::command]
fn chat_enter(state: State<'_, Arc<AppState>>, app: AppHandle) {
    chat::enter(state.inner().clone(), app);
}

#[tauri::command]
fn cancel_update(state: State<'_, Arc<AppState>>) {
    state.notify.cancel_update();
}

#[tauri::command]
fn get_toast_event(window: tauri::WebviewWindow, pending: State<'_, PendingEvents>) -> Option<notify::ToastEvent> {
    pending.0.lock().unwrap().remove(window.label())
}

#[tauri::command]
fn toast_closed(window: tauri::WebviewWindow, state: State<'_, Arc<AppState>>) {
    let label = window.label().to_string();
    state.log(&format!("toast_closed cmd: label={}", label));
    state.notify.window_closed(label);
}

#[tauri::command]
fn log_msg(msg: String, state: State<'_, Arc<AppState>>) {
    state.log(&format!("[front] {}", msg));
}

// ─── commands: admin ──────────────────────────────────────────────────────────

#[tauri::command]
async fn scan_subnet() -> Result<Vec<admin::DeviceStatus>, String> {
    admin::scan_subnet(None::<fn(String)>).await
}

#[tauri::command]
async fn admin_fetch_log(ip: String) -> Result<String, String> {
    admin::fetch_client_log(&ip).await
}

#[tauri::command]
async fn admin_fetch_settings(ip: String) -> Result<String, String> {
    admin::fetch_client_settings(&ip).await
}

#[tauri::command]
async fn admin_send_settings(ip: String, body: serde_json::Value) -> Result<serde_json::Value, String> {
    admin::send_settings(&ip, body).await
}

#[tauri::command]
async fn admin_restart(ip: String) -> Result<serde_json::Value, String> {
    admin::send_restart(&ip).await
}

#[tauri::command]
async fn admin_update(ip: String) -> Result<serde_json::Value, String> {
    admin::send_update(&ip).await
}

#[tauri::command]
async fn admin_disable(ip: String) -> Result<serde_json::Value, String> {
    admin::send_disable(&ip).await
}

#[tauri::command]
async fn admin_enable(ip: String) -> Result<serde_json::Value, String> {
    admin::send_enable(&ip).await
}

// ─── control server (HTTP :61799) ────────────────────────────────────────────

async fn run_control(state: Arc<AppState>, app: AppHandle) {
    use tokio::net::TcpListener;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    let listener = match TcpListener::bind("0.0.0.0:61799").await {
        Ok(l) => l,
        Err(e) => { state.log(&format!("control: bind error: {}", e)); return; }
    };
    state.log("control: listening on :61799");

    loop {
        match listener.accept().await {
            Ok((mut stream, addr)) => {
                let from = addr.ip().to_string();
                let state = state.clone();
                let app = app.clone();
                tokio::spawn(async move {
                    let mut buf = vec![0u8; 16384];
                    let n = stream.read(&mut buf).await.unwrap_or(0);
                    let raw = String::from_utf8_lossy(&buf[..n]);
                    let first = raw.lines().next().unwrap_or("");
                    let parts: Vec<&str> = first.splitn(3, ' ').collect();
                    if parts.len() < 2 { return; }
                    let method = parts[0];
                    let path = parts[1];
                    let body = raw.find("\r\n\r\n").map(|i| raw[i + 4..].trim_end_matches('\0').to_string());

                    state.log(&format!("control: {} {} from={}", method, path, from));

                    if method == "GET" {
                        if let Some(file_id) = path.strip_prefix("/chat-file/") {
                            serve_shared_file(&mut stream, &state, file_id).await;
                            return;
                        }
                    }

                    let resp = handle_control(method, path, body.as_deref(), &state, &app).await;
                    let _ = stream.write_all(&resp).await;
                });
            }
            Err(e) => state.log(&format!("control: accept error: {}", e)),
        }
    }
}

fn http_json(status: u16, body: &str) -> Vec<u8> {
    let reason = if status == 200 { "OK" } else { "Error" };
    format!(
        "HTTP/1.1 {} {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\n\r\n{}",
        status, reason, body.len(), body
    ).into_bytes()
}

fn http_text(body: &str) -> Vec<u8> {
    format!(
        "HTTP/1.1 200 OK\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: {}\r\n\r\n{}",
        body.len(), body
    ).into_bytes()
}

// chat/알림장 첨부파일은 디스크→네트워크로 직접 스트리밍 — 대용량 파일도 메모리에 전체를 올리지 않음
async fn serve_shared_file(stream: &mut tokio::net::TcpStream, state: &Arc<AppState>, file_id: &str) {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    let path_opt = { state.shared_files.lock().await.get(file_id).cloned() };
    let Some(path) = path_opt else {
        let _ = stream.write_all(&http_json(404, "{\"error\":\"not found\"}")).await;
        return;
    };
    let mut file = match tokio::fs::File::open(&path).await {
        Ok(f) => f,
        Err(e) => {
            let _ = stream.write_all(&http_json(404, &format!("{{\"error\":\"file not readable: {}\"}}", e))).await;
            return;
        }
    };
    let len = file.metadata().await.map(|m| m.len()).unwrap_or(0);
    let name = path.file_name().map(|s| s.to_string_lossy().into_owned()).unwrap_or_else(|| "file".to_string());
    let header = format!(
        "HTTP/1.1 200 OK\r\nContent-Type: application/octet-stream\r\nContent-Disposition: attachment; filename=\"{}\"\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\nConnection: close\r\n\r\n",
        name, len
    );
    if stream.write_all(header.as_bytes()).await.is_err() { return; }

    let mut buf = vec![0u8; 256 * 1024];
    loop {
        let n = match file.read(&mut buf).await {
            Ok(0) => break,
            Ok(n) => n,
            Err(e) => { state.log(&format!("control: chat-file read error: {}", e)); break; }
        };
        if stream.write_all(&buf[..n]).await.is_err() { break; }
    }
}

async fn handle_control(method: &str, path: &str, body: Option<&str>, state: &Arc<AppState>, app: &AppHandle) -> Vec<u8> {
    let sp = &state.settings_path;
    match (method, path) {
        ("GET", "/status") => {
            let s = system::read_settings(sp);
            let info = serde_json::json!({
                "deviceId": state.device_id,
                "hostname": state.hostname,
                "version": env!("CARGO_PKG_VERSION"),
                "has_settings": s.is_some(),
                "disabled": s.map(|s| s.disabled).unwrap_or(false),
            });
            http_json(200, &info.to_string())
        }
        ("GET", "/settings") => {
            let content = std::fs::read_to_string(sp).unwrap_or_else(|_| "{}".to_string());
            http_text(&content)
        }
        ("GET", "/log") => {
            let content = std::fs::read_to_string(&state.log_path).unwrap_or_else(|_| "(no log)".to_string());
            http_text(&content)
        }
        ("POST", "/settings") => {
            let b = match body { Some(b) if !b.is_empty() => b, _ => return http_json(400, "{\"error\":\"no body\"}") };
            match serde_json::from_str::<serde_json::Value>(b) {
                Ok(v) => match system::save_settings(sp, &v) {
                    Ok(_) => {
                        state.log("control: settings saved");
                        app.emit("settings_changed", ()).ok();
                        http_json(200, "{\"ok\":true}")
                    }
                    Err(e) => http_json(500, &format!("{{\"error\":\"{}\"}}", e)),
                },
                Err(e) => http_json(400, &format!("{{\"error\":\"{}\"}}", e)),
            }
        }
        ("POST", "/restart") => {
            state.log("control: restart requested");
            let reason_path = std::path::Path::new(sp).parent().unwrap_or(std::path::Path::new(".")).join(".restart_reason");
            let _ = std::fs::write(&reason_path, "admin-reboot");
            let app = app.clone();
            tokio::spawn(async move {
                tokio::time::sleep(tokio::time::Duration::from_millis(500)).await;
                app.restart();
            });
            http_json(200, "{\"ok\":true}")
        }
        ("POST", "/update") => {
            state.log("control: update triggered");
            if let Ok(c) = std::fs::read_to_string(sp) {
                if let Ok(mut v) = serde_json::from_str::<serde_json::Value>(&c) {
                    v.as_object_mut().map(|m| m.remove("hub.tag"));
                    let _ = system::save_settings(sp, &v);
                }
            }
            let reason_path = std::path::Path::new(sp).parent().unwrap_or(std::path::Path::new(".")).join(".restart_reason");
            let _ = std::fs::write(&reason_path, "update");
            let app = app.clone();
            tokio::spawn(async move {
                tokio::time::sleep(tokio::time::Duration::from_millis(500)).await;
                app.restart();
            });
            http_json(200, "{\"ok\":true}")
        }
        ("POST", "/chat") => {
            let b = match body { Some(b) if !b.is_empty() => b, _ => return http_json(400, r#"{"error":"no body"}"#) };
            let v: serde_json::Value = match serde_json::from_str(b) {
                Ok(v)  => v,
                Err(_) => return http_json(400, r#"{"error":"invalid json"}"#),
            };
            let sender = v["sender"].as_str().unwrap_or("알림").to_string();
            let text   = v["text"].as_str().unwrap_or("").to_string();
            state.log(&format!("control: chat post sender={} text={}", sender, text));
            if state.window.should_notify_chat() {
                state.notify.chat(sender, text);
            }
            // 토스트 표시 여부와 무관하게 로컬 채팅 상태는 항상 최신화 — 안 그러면
            // 이미 메신저 탭에 있던 채로(창만 숨김) 알림이 왔을 때, 클릭해도 페이지
            // 전환이 "변화 없음"으로 처리돼 새 메시지가 안 보이는 문제가 있었음
            app.emit("refresh", ()).ok();
            http_json(200, "{\"ok\":true}")
        }
        ("POST", "/menu") => {
            let b = match body { Some(b) if !b.is_empty() => b, _ => return http_json(400, r#"{"error":"no body"}"#) };
            let v: serde_json::Value = match serde_json::from_str(b) {
                Ok(v)  => v,
                Err(_) => return http_json(400, r#"{"error":"invalid json"}"#),
            };
            let poll_id = v["poll_id"].as_str().unwrap_or("").to_string();
            let title   = v["title"].as_str().unwrap_or("").to_string();
            state.log(&format!("control: menu post poll_id={} title={}", poll_id, title));
            state.notify.menu(poll_id, title);
            http_json(200, "{\"ok\":true}")
        }
        ("POST", "/game") => {
            // 토스트 없이 조용히 새로고침만 — 게임 상태 변경은 참가/투표 등 빈번하게 발생
            app.emit("refresh", ()).ok();
            http_json(200, "{\"ok\":true}")
        }
        ("POST", "/disable") => {
            if let Ok(c) = std::fs::read_to_string(sp) {
                if let Ok(mut v) = serde_json::from_str::<serde_json::Value>(&c) {
                    v["hub.disabled"] = serde_json::json!(true);
                    let _ = system::save_settings(sp, &v);
                }
            }
            state.log("control: disabled");
            http_json(200, "{\"ok\":true}")
        }
        ("POST", "/enable") => {
            if let Ok(c) = std::fs::read_to_string(sp) {
                if let Ok(mut v) = serde_json::from_str::<serde_json::Value>(&c) {
                    v.as_object_mut().map(|m| m.remove("hub.disabled"));
                    let _ = system::save_settings(sp, &v);
                }
            }
            state.log("control: enabled");
            http_json(200, "{\"ok\":true}")
        }
        // CORS preflight
        ("OPTIONS", _) => {
            "HTTP/1.1 204 No Content\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET, POST, OPTIONS\r\nAccess-Control-Allow-Headers: Content-Type\r\nContent-Length: 0\r\n\r\n".to_string().into_bytes()
        }
        // 테스트용: 알림 직접 발생
        ("POST", "/test") => {
            let b = match body { Some(b) if !b.is_empty() => b, _ => return http_json(400, r#"{"error":"no body"}"#) };
            let v = match serde_json::from_str::<serde_json::Value>(b) {
                Ok(v) => v,
                Err(_) => return http_json(400, r#"{"error":"invalid json"}"#),
            };
            match v["type"].as_str() {
                Some("chat") => {
                    let sender = v["sender"].as_str().unwrap_or("테스트").to_string();
                    let text   = v["text"].as_str().unwrap_or("테스트 메시지").to_string();
                    state.notify.chat(sender, text);
                    http_json(200, r#"{"ok":true}"#)
                }
                Some("notice") => {
                    let notice_id = v["notice_id"].as_str().unwrap_or("test-id").to_string();
                    let title     = v["title"].as_str().unwrap_or("테스트 공지").to_string();
                    state.notify.notice(notice_id, title);
                    http_json(200, r#"{"ok":true}"#)
                }
                Some("update_start") => {
                    let version = v["version"].as_str().unwrap_or("v0.0.0").to_string();
                    let handle = state.notify.update_start(version);
                    if let Some(ts) = app.try_state::<TestHandle>() {
                        *ts.0.lock().unwrap() = Some(handle);
                    }
                    http_json(200, r#"{"ok":true}"#)
                }
                Some("update_progress") => {
                    let pct = v["pct"].as_u64().unwrap_or(50) as u8;
                    if let Some(ts) = app.try_state::<TestHandle>() {
                        if let Some(h) = ts.0.lock().unwrap().as_ref() { h.progress(pct); }
                    }
                    http_json(200, r#"{"ok":true}"#)
                }
                Some("update_done") => {
                    if let Some(ts) = app.try_state::<TestHandle>() {
                        if let Some(h) = ts.0.lock().unwrap().take() { h.done(); }
                    }
                    http_json(200, r#"{"ok":true}"#)
                }
                Some("update_cancel") => {
                    state.notify.cancel_update();
                    if let Some(ts) = app.try_state::<TestHandle>() {
                        *ts.0.lock().unwrap() = None;
                    }
                    http_json(200, r#"{"ok":true}"#)
                }
                _ => http_json(400, r#"{"error":"unknown type"}"#),
            }
        }
        _ => {
            state.log(&format!("control: 404 {} {}", method, path));
            http_json(404, "{\"error\":\"not found\"}")
        }
    }
}

// ─── init ─────────────────────────────────────────────────────────────────────

async fn persist_window_bounds(state: &Arc<AppState>, width: u32, height: u32) {
    let guard = state.db.lock().await;
    let session_guard = state.session.lock().await;
    if let (Some(db), Some(session)) = (guard.as_ref(), session_guard.as_ref()) {
        let _ = user::save_window_bounds(db, &session.user_id, width, height).await;
        state.log(&format!("win: bounds saved {}x{}", width, height));
    }
}

// admin 기기에서만, 일정 주기로 외부 Supabase 프로젝트(hub.supabase.web.*)를 핑해서
// 무활동으로 인한 프로젝트 정지(pause)를 막는다. admin이 아니거나 설정이 비어 있으면 조용히 쉰다.
const KEEPALIVE_INTERVAL: std::time::Duration = std::time::Duration::from_secs(4 * 60 * 60);

async fn run_keepalive(state: Arc<AppState>) {
    loop {
        let settings = system::read_settings(&state.settings_path);
        if let Some(s) = settings {
            if s.admin && !s.supabase_web_url.is_empty() && !s.supabase_web_key.is_empty() {
                let url = format!("{}/rest/v1/", s.supabase_web_url.trim_end_matches('/'));
                match core::http::http_get_with_apikey_status(&url, &s.supabase_web_key, 10_000).await {
                    Ok(code) => state.log(&format!("keepalive: ping {} -> {}", url, code)),
                    Err(e)   => state.log(&format!("keepalive: ping {} failed: {}", url, e)),
                }
            }
        }
        tokio::time::sleep(KEEPALIVE_INTERVAL).await;
    }
}

async fn init_db_and_session(state: Arc<AppState>, app: AppHandle) {
    let settings = match system::read_settings(&state.settings_path) {
        Some(s) if !s.supabase_url.is_empty() && !s.supabase_key.is_empty() => s,
        _ => { state.log("init: no supabase settings"); return; }
    };

    // autostart (Windows 레지스트리)
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        let exe = std::env::current_exe().unwrap_or_default().to_string_lossy().to_string();
        if settings.autostart {
            let _ = std::process::Command::new("reg")
                .args(["add", "HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run",
                    "/v", "family_bulletin", "/t", "REG_SZ",
                    "/d", &format!("\"{}\" --autostart", exe), "/f"])
                .creation_flags(0x08000000).output();
        } else {
            let _ = std::process::Command::new("reg")
                .args(["delete", "HKCU\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run",
                    "/v", "family_bulletin", "/f"])
                .creation_flags(0x08000000).output();
        }
        state.log(&format!("autostart: {}", settings.autostart));
    }

    let db = DbClient::new(&settings.supabase_url, &settings.supabase_key);

    let ip = system::get_local_ip();
    let version = env!("CARGO_PKG_VERSION");

    let device_id = if !settings.device_id.is_empty() {
        settings.device_id.clone()
    } else {
        system::get_device_id().unwrap_or_else(|| "unknown".to_string())
    };

    // Boot-time connectivity can be flaky right after Windows autostart (network
    // not fully up yet), so a single failed attempt shouldn't strand the app in
    // "no db" for the rest of the session. Retry a few times before giving up.
    const MAX_ATTEMPTS: u32 = 4;
    const RETRY_DELAY: std::time::Duration = std::time::Duration::from_secs(4);
    let mut last_err = String::new();
    let mut session_result = None;
    for attempt in 1..=MAX_ATTEMPTS {
        let net = system::describe_network_environment(&settings.supabase_url).await;
        state.log(&format!("network (attempt {}/{}): {}", attempt, MAX_ATTEMPTS, net));
        match user::upsert_user(&db, &state.hostname, ip.as_deref(), &device_id, Some(version)).await {
            Ok(session) => { session_result = Some(session); break; }
            Err(e) => {
                state.log(&format!("user upsert failed (attempt {}/{}): {}", attempt, MAX_ATTEMPTS, e));
                last_err = e;
                if attempt < MAX_ATTEMPTS {
                    tokio::time::sleep(RETRY_DELAY).await;
                }
            }
        }
    }

    match session_result {
        Some(session) => {
            state.log(&format!("user upsert 완료. userId={} alias={}", session.user_id, session.alias.as_deref().unwrap_or("null")));
            // 창 크기 복원
            if let (Some(w), Some(win)) = (session.width, app.get_webview_window("main")) {
                if let Some(h) = session.height {
                    let _ = win.set_size(tauri::Size::Physical(tauri::PhysicalSize { width: w, height: h }));
                    state.log(&format!("win: restore size {}x{}", w, h));
                }
            }
            *state.session.lock().await = Some(session);
        }
        None => {
            // DB 연결 자체가 안 된 상태 — 어설프게 이어가지 않고 여기서 확실히 멈춘다.
            // 프론트는 get_db_status로 이 상태를 확인해 전체 화면을 막는다.
            // retry_db_init 커맨드로 사용자가 재시도할 수 있다.
            state.log(&format!("user upsert giving up after {} attempts: {}", MAX_ATTEMPTS, last_err));
            *state.db_error.lock().await = Some(last_err);
            app.emit("refresh", ()).ok();
            return;
        }
    }

    *state.db.lock().await = Some(db);
    state.log("init: db ready");
    // DB 준비 전에 list_users/get_session 등이 이미 "no db"로 실패했을 수 있음 —
    // 여기서 한 번 더 refresh를 쏴서 프론트가 재시도하도록 보장 (특정 탭 진입에 의존하지 않게)
    app.emit("refresh", ()).ok();

    // 앱 재시작 시 마감 안 된 메뉴 투표 재예약 (스케줄러는 메모리 기반이라 사라짐)
    {
        let guard = state.db.lock().await;
        if let Some(db) = guard.as_ref() {
            match menu::list_polls(db).await {
                Ok(polls) => {
                    let open_polls: Vec<_> = polls.into_iter().filter(|p| !p.closed).collect();
                    state.log(&format!("init: {} open menu poll(s) to reschedule", open_polls.len()));
                    for poll in open_polls {
                        schedule_menu_close(state.clone(), poll.id, poll.deadline);
                    }
                }
                Err(e) => state.log(&format!("init: menu poll list failed — {}", e)),
            }
        }
    }

    // 업데이트 체크 (app did-finish-load 대신 DB ready 후 실행)
    let sp = state.settings_path.clone();
    let exe = std::env::current_exe().unwrap_or_default();
    let base_dir = exe.parent().unwrap_or(std::path::Path::new(".")).to_string_lossy().to_string();
    let log_fn = {
        let state = state.clone();
        move |msg: &str| state.log(msg)
    };
    let should_quit = update::run_update_check(&sp, &base_dir, "hub.bulletin.zip", &state.notify, log_fn).await;
    if should_quit {
        state.log("update: quitting for update");
        tokio::time::sleep(tokio::time::Duration::from_millis(1800)).await;
        app.exit(0);
    }
}

// ─── entry point ──────────────────────────────────────────────────────────────

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let webview_data_dir = {
        let exe = std::env::current_exe().unwrap_or_default();
        let dir = exe.parent().unwrap_or(std::path::Path::new(".")).to_path_buf();
        let data_dir = dir.join("webview-data");
        let _ = std::fs::create_dir_all(&data_dir);
        data_dir
    };
    let settings_path = {
        let exe = std::env::current_exe().unwrap_or_default();
        let dir = exe.parent().unwrap_or(std::path::Path::new("."));
        dir.join("settings.json").to_string_lossy().to_string()
    };
    let log_path = {
        let exe = std::env::current_exe().unwrap_or_default();
        let dir = exe.parent().unwrap_or(std::path::Path::new("."));
        let log_dir = dir.join("log");
        let _ = std::fs::create_dir_all(&log_dir);
        log_dir.join(format!("{}.log", env!("CARGO_PKG_NAME"))).to_string_lossy().to_string()
    };
    let hostname = system::get_hostname();
    let device_id = system::get_device_id().unwrap_or_else(|| "unknown".to_string());

    let reason_path = {
        let exe = std::env::current_exe().unwrap_or_default();
        let dir = exe.parent().unwrap_or(std::path::Path::new("."));
        dir.join(".restart_reason").to_string_lossy().to_string()
    };
    let startup_reason = if let Ok(r) = std::fs::read_to_string(&reason_path) {
        let _ = std::fs::remove_file(&reason_path);
        match r.trim() {
            "admin-reboot" => "원격 재시작".to_string(),
            "update"       => "원격 업데이트 재시작".to_string(),
            other          => other.to_string(),
        }
    } else {
        let args: Vec<String> = std::env::args().collect();
        let reason_flag = args.iter().find(|a| a.starts_with("--reason=")).map(|a| a.trim_start_matches("--reason="));
        if args.contains(&"--autostart".to_string())       { "PC 부팅 자동 실행".to_string() }
        else if args.contains(&"--post-update".to_string()) { "업데이트 완료 재시작".to_string() }
        else if args.contains(&"--post-restart".to_string()){ "재시작".to_string() }
        else if reason_flag == Some("remote-restart")       { "원격 재시작".to_string() }
        else if reason_flag == Some("remote-update")        { "원격 업데이트 재시작".to_string() }
        else                                                { "수동 실행".to_string() }
    };

    let tag = system::read_settings(&settings_path).and_then(|s| s.tag).unwrap_or_else(|| "(none)".to_string());
    system::log(&log_path, &format!("SESSION START pid={} tag={} reason={} build={}", std::process::id(), tag, startup_reason, env!("GIT_DESCRIBE")));

    let (notify_queue, notify_rx) = notify::create();
    let sched = scheduler::create(log_path.clone());

    let state = Arc::new(AppState {
        settings_path,
        log_path,
        device_id,
        hostname,
        db: Mutex::new(None),
        db_error: Mutex::new(None),
        session: Mutex::new(None),
        window: WindowState::new(),
        notify: notify_queue,
        sched: sched.clone(),
        shared_files: Mutex::new(HashMap::new()),
    });

    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.show();
                let _ = win.set_focus();
            }
        }))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .manage(state.clone())
        .manage(PendingEvents(std::sync::Mutex::new(std::collections::HashMap::new())))
        .manage(TestHandle(std::sync::Mutex::new(None)))
        .setup(move |app| {
            let handle = app.handle().clone();

            app.manage(sched.clone());

            // notify 스케줄러 (별도 task) — 큐가 비면 대기, 들어오면 자율 동작
            tauri::async_runtime::spawn(notify::run_scheduler(
                notify_rx, handle.clone(), state.log_path.clone(), webview_data_dir.clone(),
            ));

            let macs = system::get_mac_addresses();
            let ip = system::get_local_ip().unwrap_or_else(|| "null".to_string());
            state.log(&format!("identity: deviceId={} hostname={} mac=[{}] ip={}", state.device_id, state.hostname, macs.join(", "), ip));
            let has_settings = std::path::Path::new(&state.settings_path).exists();
            state.log(&format!("settings.json: {}", if has_settings { "있음" } else { "없음 — 관리자 대기 모드" }));

            let state_init = state.clone();
            let state_ctrl = state.clone();
            let handle_ctrl = handle.clone();

            // tray icon
            let open_item = MenuItem::with_id(app, "open", "열기", true, None::<&str>)?;
            let quit_item = MenuItem::with_id(app, "quit", "종료", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&open_item, &quit_item])?;
            TrayIconBuilder::new()
                .icon(app.default_window_icon().unwrap().clone())
                .tooltip("Family Bulletin")
                .menu(&menu)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "open" => {
                        if let Some(w) = app.get_webview_window("main") { let _ = w.show(); let _ = w.set_focus(); }
                        if let Some(s) = app.try_state::<Arc<AppState>>() { s.window.set_visible(true); }
                    }
                    "quit" => {
                        let app = app.clone();
                        tauri::async_runtime::spawn(async move {
                            let state = app.try_state::<Arc<AppState>>().map(|s| s.inner().clone());
                            match state {
                                Some(state) => do_quit(app, state).await,
                                None => app.exit(0),
                            }
                        });
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                        let app = tray.app_handle();
                        if let Some(w) = app.get_webview_window("main") { let _ = w.show(); let _ = w.set_focus(); }
                        if let Some(s) = app.try_state::<Arc<AppState>>() { s.window.set_visible(true); }
                    }
                })
                .build(app)?;

            tauri::WebviewWindowBuilder::new(app, "main", tauri::WebviewUrl::default())
                .title("family_bulletin")
                .inner_size(800.0, 600.0)
                .decorations(false)
                .visible(false)
                .data_directory(webview_data_dir)
                .build()?;

            // window: X 버튼 → hide (종료 아님)
            if let Some(w) = app.get_webview_window("main") {
                let w2 = w.clone();
                let state_win = state.clone();
                w.on_window_event(move |event| {
                    if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                        api.prevent_close();
                        state_win.log(&sep("TO TRAY", '='));
                        if let Ok(size) = w2.inner_size() {
                            let state = state_win.clone();
                            tauri::async_runtime::spawn(async move {
                                persist_window_bounds(&state, size.width, size.height).await;
                            });
                        }
                        let _ = w2.hide();
                        state_win.window.set_visible(false);
                    }
                });
                // settings 없으면 창 표시 (관리자 대기 모드)
                if !has_settings {
                    let _ = w.show();
                    state.window.set_visible(true);
                }
            }

            // init DB + user in background
            tauri::async_runtime::spawn(async move {
                init_db_and_session(state_init, handle.clone()).await;
            });

            // control server
            tauri::async_runtime::spawn(async move {
                run_control(state_ctrl, handle_ctrl).await;
            });

            // keepalive: admin 기기에서만, 4시간마다 외부 Supabase 프로젝트(hub.supabase.web.*)에
            // 핑을 보내 무활동으로 인한 프로젝트 정지(pause)를 막는다.
            let state_keepalive = state.clone();
            tauri::async_runtime::spawn(async move {
                run_keepalive(state_keepalive).await;
            });

            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            // notices
            list_notices, create_notice, create_reply, cast_vote, update_notice, delete_notice,
            notice_share_file, notice_add_files, notice_mark_downloaded,
            // menu polls
            list_menu_polls, create_menu_poll, add_menu_option, cast_menu_vote, delete_menu_poll, menu_enter,
            // games: liar
            liar_get_room, liar_join, liar_leave, liar_toggle_ready, liar_open_voting, liar_cast_vote,
            liar_list_messages, liar_send_message, liar_reset,
            // chat
            list_messages, send_message, delete_message, mark_read, chat_enter, chat_share_file, download_shared_file,
            // calendar
            list_schedules, create_schedule, delete_schedule,
            // users
            get_session, list_users, save_alias, save_avatar,
            // window
            hide_window, show_window, quit_app, set_active_page, cancel_update,
            get_toast_event, toast_closed, log_msg,
            // system
            get_settings, save_settings_cmd, has_settings, is_admin, get_db_status, retry_db_init,
            // admin
            scan_subnet, admin_fetch_log, admin_fetch_settings,
            admin_send_settings, admin_restart, admin_update, admin_disable, admin_enable,
        ])
        .run(tauri::generate_context!())
        .expect("error running app");
}
