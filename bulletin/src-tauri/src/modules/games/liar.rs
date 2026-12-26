use rand::Rng;
use serde::Serialize;
use serde_json::json;
use uuid::Uuid;
use crate::core::db::DbClient;
use crate::core::system::{get_now_ms, read_str_field};
use super::super::admin;
use super::liar_rules::{self as rules, LeaveOutcome, Room, RoomView, ROOM_ID};

const MAX_ATTEMPTS: usize = 12;
const MAX_MESSAGE_CHARS: usize = 500;

#[derive(Debug, Clone, Serialize)]
pub struct LiarMessage {
    pub id: String,
    #[serde(rename = "userId")]
    pub user_id: String,
    pub text: String,
    #[serde(rename = "createdAt")]
    pub created_at: i64,
}

pub fn build_room_view(room: &Room, my_id: &str) -> RoomView {
    rules::build_view(room, my_id)
}

pub async fn get_room(db: &DbClient) -> Result<Option<Room>, String> {
    let row = db.select_one("game_liar_rooms", &format!("id=eq.{}", ROOM_ID)).await?;
    Ok(row.map(|r| rules::parse_room(&r)))
}

async fn delete_messages(db: &DbClient) {
    let _ = db.delete("game_liar_messages", &format!("room_id=eq.{}", ROOM_ID)).await;
}

async fn mutate_room<T>(db: &DbClient, mut change: impl FnMut(&mut Room) -> Result<(bool, T), String>) -> Result<(Room, bool, T), String> {
    for attempt in 0..MAX_ATTEMPTS {
        let mut room = get_room(db).await?.ok_or("방이 없습니다. 게임 화면에 다시 들어와 주세요")?;
        let read_at = room.updated_at;
        let (changed, out) = change(&mut room)?;
        if !changed { return Ok((room, false, out)); }
        let filter = format!("id=eq.{}&updated_at=eq.{}", ROOM_ID, read_at);
        if db.update_if("game_liar_rooms", &filter, rules::room_body(&room)).await? {
            return Ok((room, true, out));
        }
        let jitter = rand::thread_rng().gen_range(5..40) * (attempt as u64 + 1);
        tokio::time::sleep(std::time::Duration::from_millis(jitter)).await;
    }
    Err("동시에 너무 많은 요청이 있어 실패했습니다. 다시 시도해 주세요".to_string())
}

pub async fn join_room(db: &DbClient, user_id: &str) -> Result<Room, String> {
    let mut last_err = String::new();
    for _ in 0..4 {
        match get_room(db).await? {
            Some(_) => {
                let uid = user_id.to_string();
                let (room, _, _) = mutate_room(db, |room| Ok((rules::join_room(room, &uid, get_now_ms()), ()))).await?;
                return Ok(room);
            }
            None => {
                let room = rules::create_room(user_id, get_now_ms());
                match db.insert("game_liar_rooms", rules::room_insert_body(&room)).await {
                    Ok(()) => return Ok(room),
                    Err(e) => last_err = e,
                }
            }
        }
    }
    Err(last_err)
}

pub async fn leave_room(db: &DbClient, user_id: &str) -> Result<Vec<String>, String> {
    if get_room(db).await?.is_none() { return Ok(Vec::new()); }
    let uid = user_id.to_string();
    let result = mutate_room(db, |room| {
        let outcome = rules::leave_room(room, &uid, get_now_ms());
        Ok((outcome != LeaveOutcome::NotMember, outcome))
    }).await;
    let (room, changed, outcome) = match result {
        Ok(v) => v,
        Err(e) if e.starts_with("방이 없습니다") => return Ok(Vec::new()),
        Err(e) => return Err(e),
    };
    if !changed { return Ok(Vec::new()); }
    match outcome {
        LeaveOutcome::Empty => {
            let filter = format!("id=eq.{}&updated_at=eq.{}", ROOM_ID, room.updated_at);
            let _ = db.delete("game_liar_rooms", &filter).await;
            if get_room(db).await?.is_none() { delete_messages(db).await; }
        }
        LeaveOutcome::Reset => delete_messages(db).await,
        _ => {}
    }
    Ok(room.participants.iter().map(|p| p.user_id.clone()).collect())
}

pub async fn start_game(db: &DbClient, user_id: &str) -> Result<Room, String> {
    let rows = db.select("game_liar_words", "select=word").await?;
    let words: Vec<String> = rows.iter().filter_map(|r| r["word"].as_str().map(String::from)).collect();
    if words.is_empty() {
        return Err("등록된 제시어가 없습니다. game_liar_words 테이블에 단어를 추가해주세요".to_string());
    }
    let (word, pick) = {
        let mut rng = rand::thread_rng();
        (words[rng.gen_range(0..words.len())].clone(), rng.gen_range(0..1000usize))
    };
    let uid = user_id.to_string();
    let (room, changed, _) = mutate_room(db, |room| Ok((rules::start_game(room, &uid, &word, pick, get_now_ms())?, ()))).await?;
    if changed { delete_messages(db).await; }
    Ok(room)
}

pub async fn select_vote(db: &DbClient, user_id: &str, target_user_id: &str) -> Result<Room, String> {
    let (uid, target) = (user_id.to_string(), target_user_id.to_string());
    let (room, _, _) = mutate_room(db, |room| Ok((rules::select_vote(room, &uid, &target, get_now_ms())?, ()))).await?;
    Ok(room)
}

pub async fn confirm_vote(db: &DbClient, user_id: &str) -> Result<Room, String> {
    let uid = user_id.to_string();
    let (room, _, _) = mutate_room(db, |room| Ok((rules::confirm_vote(room, &uid, get_now_ms())?, ()))).await?;
    Ok(room)
}

pub async fn list_messages(db: &DbClient, user_id: &str) -> Result<Vec<LiarMessage>, String> {
    let Some(room) = get_room(db).await? else { return Ok(Vec::new()) };
    if !rules::can_send_message(&room, user_id) { return Ok(Vec::new()); }
    let rows = db.select("game_liar_messages", &format!("room_id=eq.{}&order=created_at.asc", ROOM_ID)).await?;
    Ok(rows.iter().map(|r| LiarMessage {
        id: read_str_field(r, "id"),
        user_id: read_str_field(r, "user_id"),
        text: read_str_field(r, "text"),
        created_at: r["created_at"].as_i64().unwrap_or(0),
    }).collect())
}

pub async fn send_message(db: &DbClient, user_id: &str, text: &str) -> Result<(), String> {
    let text = text.trim();
    if text.is_empty() { return Ok(()); }
    if text.chars().count() > MAX_MESSAGE_CHARS { return Err("메시지가 너무 깁니다".to_string()); }
    let room = get_room(db).await?.ok_or("방이 없습니다")?;
    if !rules::can_send_message(&room, user_id) { return Err("지금은 대화할 수 없습니다".to_string()); }
    db.insert("game_liar_messages", json!({
        "id": Uuid::new_v4().to_string(),
        "room_id": ROOM_ID, "user_id": user_id, "text": text,
        "created_at": get_now_ms(),
    })).await
}

pub async fn reset_game(db: &DbClient) -> Result<(), String> {
    const NIL: &str = "00000000-0000-0000-0000-000000000000";
    db.delete("game_liar_messages", &format!("id=neq.{}", NIL)).await?;
    db.delete("game_liar_rooms", &format!("id=neq.{}", NIL)).await?;
    Ok(())
}

pub async fn ping_users(db: &DbClient, port: u16, user_ids: &[String], my_id: &str) {
    let Ok(rows) = db.select("users", "select=id,ip&is_online=eq.true").await else { return };
    let mut handles = Vec::new();
    for row in &rows {
        let Some(id) = row["id"].as_str() else { continue };
        if id == my_id || !user_ids.iter().any(|u| u == id) { continue; }
        let Some(ip) = row["ip"].as_str() else { continue };
        let ip = ip.to_string();
        handles.push(tokio::spawn(async move {
            let _ = admin::send_game_ping(&ip, port).await;
        }));
    }
    for h in handles { let _ = h.await; }
}

pub async fn ping_all_online_users(db: &DbClient, port: u16, my_id: &str) {
    let Ok(rows) = db.select("users", "select=id,ip&is_online=eq.true").await else { return };
    let ids: Vec<String> = rows.iter().filter_map(|r| r["id"].as_str().map(String::from)).collect();
    ping_users(db, port, &ids, my_id).await;
}
