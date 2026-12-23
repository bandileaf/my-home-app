use std::path::PathBuf;
use std::sync::Arc;
use super::chat::push_after_send;
use tauri::{AppHandle, Emitter, State};
use crate::state::AppState;
use crate::modules::{notice, chat, games};

pub fn now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}

#[tauri::command]
pub async fn chat_share_file(state: State<'_, Arc<AppState>>, path: String) -> Result<(), String> {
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

pub async fn register_shared_files(state: &AppState, paths: &[String]) -> Result<Vec<chat::FileMeta>, String> {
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

#[tauri::command]
pub async fn notice_share_file(state: State<'_, Arc<AppState>>, title: String, paths: Vec<String>) -> Result<notice::Notice, String> {
    let user_id = state.get_user_id().await?;
    let metas = register_shared_files(&state, &paths).await?;
    let text = notice::encode_file_share(&title, &metas);
    let guard = state.db.lock().await;
    let db = guard.as_ref().ok_or("no db")?;
    notice::create_notice(db, &user_id, &text, "file_share").await
}

#[tauri::command]
pub async fn notice_add_files(state: State<'_, Arc<AppState>>, notice_id: String, paths: Vec<String>) -> Result<notice::Notice, String> {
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

#[tauri::command]
pub async fn notice_mark_downloaded(state: State<'_, Arc<AppState>>, notice_id: String, file_id: String) -> Result<notice::Notice, String> {
    let user_id = state.get_user_id().await?;
    let guard = state.db.lock().await;
    let db = guard.as_ref().ok_or("no db")?;
    let current = notice::get_notice(db, &notice_id).await?.ok_or("공지를 찾을 수 없습니다")?;
    if let Some(new_text) = notice::mark_downloaded(&current.text, &file_id, &user_id, now_ms()) {
        notice::update_notice(db, &notice_id, &new_text).await?;
    }
    notice::get_notice(db, &notice_id).await?.ok_or("공지를 찾을 수 없습니다".to_string())
}

#[tauri::command]
pub async fn download_shared_file(state: State<'_, Arc<AppState>>, app: AppHandle, sender_user_id: String, file_id: String, dest_path: String) -> Result<String, String> {
    use futures_util::StreamExt;
    use tokio::io::AsyncWriteExt;

    let ip = {
        let guard = state.db.lock().await;
        let db = guard.as_ref().ok_or("no db")?;
        let row = db.select_one("users", &format!("id=eq.{}&select=ip", sender_user_id)).await?
            .ok_or("보낸 사람을 찾을 수 없음")?;
        row["ip"].as_str().ok_or("보낸 사람의 IP를 알 수 없음")?.to_string()
    };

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
