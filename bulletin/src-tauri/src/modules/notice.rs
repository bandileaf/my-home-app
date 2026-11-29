use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use uuid::Uuid;
use crate::core::db::DbClient;
use crate::modules::chat::FileMeta;

// 파일공유 공지는 제목 + 파일 목록을 text 컬럼에 마커로 인코딩해 저장 — 실제 파일은
// DB에 없고 전송자 기기에서 직접 받아오므로(core/lib.rs의 download_shared_file), 여기엔
// FileMeta(id/name/size)만 쌓인다. 게시 후에도 같은 공지에 파일을 계속 추가할 수 있다.
pub const FILES_PREFIX: &str = "[[FILES]]";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DownloadRecord {
    #[serde(rename = "fileId")]
    pub file_id: String,
    #[serde(rename = "userId")]
    pub user_id: String,
    #[serde(rename = "downloadedAt")]
    pub downloaded_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FileShareBody {
    pub title: String,
    pub files: Vec<FileMeta>,
    #[serde(default)]
    pub downloads: Vec<DownloadRecord>,
}

pub fn encode_file_share_body(body: &FileShareBody) -> String {
    format!("{}{}", FILES_PREFIX, serde_json::to_string(body).unwrap_or_default())
}

pub fn encode_file_share(title: &str, files: &[FileMeta]) -> String {
    encode_file_share_body(&FileShareBody {
        title: title.to_string(), files: files.to_vec(), downloads: vec![],
    })
}

pub fn decode_file_share(text: &str) -> Option<FileShareBody> {
    text.strip_prefix(FILES_PREFIX).and_then(|s| serde_json::from_str(s).ok())
}

// 누가 어떤 파일을 받았는지 같은 공지의 text 마커에 함께 기록 — 같은 사람이 같은
// 파일을 다시 받으면 시각만 갱신(중복 추가 안 함).
pub fn mark_downloaded(text: &str, file_id: &str, user_id: &str, downloaded_at: i64) -> Option<String> {
    let mut body = decode_file_share(text)?;
    body.downloads.retain(|d| !(d.file_id == file_id && d.user_id == user_id));
    body.downloads.push(DownloadRecord {
        file_id: file_id.to_string(), user_id: user_id.to_string(), downloaded_at,
    });
    Some(encode_file_share_body(&body))
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Reply {
    pub id: String,
    #[serde(rename = "userId")]
    pub user_id: String,
    pub text: String,
    #[serde(rename = "createdAt")]
    pub created_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Vote {
    #[serde(rename = "userId")]
    pub user_id: String,
    pub vote: String,
    #[serde(rename = "votedAt")]
    pub voted_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Notice {
    pub id: String,
    #[serde(rename = "userId")]
    pub user_id: String,
    pub kind: String,
    pub text: String,
    #[serde(rename = "createdAt")]
    pub created_at: i64,
    pub replies: Vec<Reply>,
    pub votes: Vec<Vote>,
}

fn parse_replies(v: &Value) -> Vec<Reply> {
    v.as_array().map(|arr| arr.iter().map(|r| Reply {
        id: str_v(r, "id"),
        user_id: str_v(r, "user_id"),
        text: str_v(r, "text"),
        created_at: r["created_at"].as_i64().unwrap_or(0),
    }).collect()).unwrap_or_default()
}

fn parse_votes(v: &Value) -> Vec<Vote> {
    v.as_array().map(|arr| arr.iter().map(|r| Vote {
        user_id: str_v(r, "user_id"),
        vote: str_v(r, "vote"),
        voted_at: r["voted_at"].as_i64().unwrap_or(0),
    }).collect()).unwrap_or_default()
}

fn parse_notice(r: &Value) -> Notice {
    Notice {
        id: str_v(r, "id"),
        user_id: str_v(r, "user_id"),
        kind: r["kind"].as_str().unwrap_or("sticker").to_string(),
        text: str_v(r, "text"),
        created_at: r["created_at"].as_i64().unwrap_or(0),
        replies: parse_replies(&r["replies"]),
        votes: parse_votes(&r["votes"]),
    }
}

pub async fn list_notices(db: &DbClient) -> Result<Vec<Notice>, String> {
    let rows = db.select("notices", "select=*&order=created_at.desc").await?;
    Ok(rows.iter().map(parse_notice).collect())
}

pub async fn get_notice(db: &DbClient, notice_id: &str) -> Result<Option<Notice>, String> {
    let row = db.select_one("notices", &format!("id=eq.{}&select=*", notice_id)).await?;
    Ok(row.map(|r| parse_notice(&r)))
}

pub async fn create_notice(db: &DbClient, user_id: &str, text: &str, kind: &str) -> Result<Notice, String> {
    let notice = Notice {
        id: Uuid::new_v4().to_string(),
        user_id: user_id.to_string(),
        kind: kind.to_string(),
        text: text.to_string(),
        created_at: now_ms(),
        replies: vec![],
        votes: vec![],
    };
    db.insert("notices", json!({
        "id": notice.id, "user_id": notice.user_id,
        "kind": notice.kind, "text": notice.text,
        "created_at": notice.created_at,
    })).await?;
    Ok(notice)
}

pub async fn create_reply(db: &DbClient, notice_id: &str, user_id: &str, text: &str) -> Result<(), String> {
    let row = db.select_one("notices", &format!("id=eq.{}&select=replies", notice_id)).await?
        .ok_or_else(|| "notice not found".to_string())?;
    let mut replies = row["replies"].as_array().cloned().unwrap_or_default();
    replies.push(json!({
        "id": Uuid::new_v4().to_string(),
        "user_id": user_id, "text": text,
        "created_at": now_ms(),
    }));
    db.update("notices", &format!("id=eq.{}", notice_id), json!({ "replies": replies })).await
}

pub async fn cast_vote(db: &DbClient, notice_id: &str, user_id: &str, vote: &str) -> Result<(), String> {
    let row = db.select_one("notices", &format!("id=eq.{}&select=votes", notice_id)).await?
        .ok_or_else(|| "notice not found".to_string())?;
    let mut votes: Vec<Value> = row["votes"].as_array().cloned().unwrap_or_default()
        .into_iter().filter(|v| v["user_id"].as_str() != Some(user_id)).collect();
    votes.push(json!({ "user_id": user_id, "vote": vote, "voted_at": now_ms() }));
    db.update("notices", &format!("id=eq.{}", notice_id), json!({ "votes": votes })).await
}

pub async fn update_notice(db: &DbClient, notice_id: &str, text: &str) -> Result<(), String> {
    db.update("notices", &format!("id=eq.{}", notice_id), json!({ "text": text })).await
}

pub async fn delete_notice(db: &DbClient, notice_id: &str, user_id: &str) -> Result<(), String> {
    db.delete("notices", &format!("id=eq.{}&user_id=eq.{}", notice_id, user_id)).await
}

fn str_v(v: &Value, k: &str) -> String {
    v[k].as_str().unwrap_or("").to_string()
}

fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}
