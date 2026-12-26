use std::path::PathBuf;
use crate::core::db::DbClient;
use crate::modules::{chat, notice};

pub async fn find_shared_path(db: &DbClient, user_id: &str, file_id: &str) -> Result<Option<PathBuf>, String> {
    let notices = db.select("notices", &format!("select=text&user_id=eq.{}&kind=eq.file_share", user_id)).await?;
    for row in &notices {
        let Some(body) = row["text"].as_str().and_then(notice::decode_file_share) else { continue };
        if let Some(path) = body.files.iter().find(|f| f.id == file_id).map(|f| f.path.clone()) {
            return Ok(non_empty_path(path));
        }
    }
    let messages = db.select("chat_messages", &format!("select=text&user_id=eq.{}&order=created_at.desc&limit=300", user_id)).await?;
    for row in &messages {
        let Some(meta) = row["text"].as_str().and_then(chat::decode_file_message) else { continue };
        if meta.id == file_id { return Ok(non_empty_path(meta.path)); }
    }
    Ok(None)
}

fn non_empty_path(path: String) -> Option<PathBuf> {
    if path.is_empty() { None } else { Some(PathBuf::from(path)) }
}
