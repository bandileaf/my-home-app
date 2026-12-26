use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager};
use crate::state::{AppState, TestHandle};
use crate::core::system::{self};

async fn read_http_request(stream: &mut tokio::net::TcpStream) -> Option<(String, Option<String>)> {
    use tokio::io::AsyncReadExt;
    const MAX_REQUEST_BYTES: usize = 1024 * 1024;
    let mut buf: Vec<u8> = Vec::new();
    let mut chunk = [0u8; 8192];
    let header_end = loop {
        if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") { break pos; }
        if buf.len() > MAX_REQUEST_BYTES { return None; }
        match stream.read(&mut chunk).await {
            Ok(0) | Err(_) => return None,
            Ok(n) => buf.extend_from_slice(&chunk[..n]),
        }
    };
    let head = String::from_utf8_lossy(&buf[..header_end]).into_owned();
    let content_length: usize = head.lines()
        .find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").map(|v| v.trim().to_string()))
        .and_then(|v| v.parse().ok())
        .unwrap_or(0);
    let body_start = header_end + 4;
    while buf.len() < body_start + content_length && buf.len() <= MAX_REQUEST_BYTES {
        match stream.read(&mut chunk).await {
            Ok(0) | Err(_) => break,
            Ok(n) => buf.extend_from_slice(&chunk[..n]),
        }
    }
    let body = if content_length > 0 && buf.len() >= body_start + content_length {
        Some(String::from_utf8_lossy(&buf[body_start..body_start + content_length]).into_owned())
    } else {
        None
    };
    Some((head, body))
}

pub async fn serve_control_http(state: Arc<AppState>, app: AppHandle) {
    use tokio::net::TcpListener;
    use tokio::io::AsyncWriteExt;

    let listener = match TcpListener::bind(format!("{}:{}", state.bind, state.port)).await {
        Ok(l) => l,
        Err(e) => { state.log(&format!("control: bind error: {}", e)); return; }
    };
    state.log(&format!("control: listening on {}:{}", state.bind, state.port));

    loop {
        match listener.accept().await {
            Ok((mut stream, addr)) => {
                let from = addr.ip().to_string();
                let state = state.clone();
                let app = app.clone();
                tokio::spawn(async move {
                    let Some((raw, body)) = read_http_request(&mut stream).await else { return };
                    let first = raw.lines().next().unwrap_or("");
                    let parts: Vec<&str> = first.splitn(3, ' ').collect();
                    if parts.len() < 2 { return; }
                    let method = parts[0];
                    let path = parts[1];

                    state.log(&format!("control: {} {} from={}", method, path, from));

                    if method == "GET" {
                        if let Some(file_id) = path.strip_prefix("/chat-file/") {
                            serve_shared_file(&mut stream, &state, file_id).await;
                            return;
                        }
                    }

                    let resp = route_control_request(method, path, body.as_deref(), &state, &app).await;
                    let _ = stream.write_all(&resp).await;
                });
            }
            Err(e) => state.log(&format!("control: accept error: {}", e)),
        }
    }
}

pub fn build_json_response(status: u16, body: &str) -> Vec<u8> {
    let reason = if status == 200 { "OK" } else { "Error" };
    format!(
        "HTTP/1.1 {} {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nAccess-Control-Allow-Origin: *\r\n\r\n{}",
        status, reason, body.len(), body
    ).into_bytes()
}

pub fn build_text_response(body: &str) -> Vec<u8> {
    format!(
        "HTTP/1.1 200 OK\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Length: {}\r\n\r\n{}",
        body.len(), body
    ).into_bytes()
}

async fn find_path_for_file(state: &Arc<AppState>, file_id: &str) -> Option<std::path::PathBuf> {
    let user_id = state.get_user_id().await.ok()?;
    let db = state.db.lock().await.clone()?;
    match crate::modules::file_share::find_shared_path(&db, &user_id, file_id).await {
        Ok(path) => path,
        Err(e) => { state.log(&format!("control: chat-file lookup error: {}", e)); None }
    }
}

pub async fn serve_shared_file(stream: &mut tokio::net::TcpStream, state: &Arc<AppState>, file_id: &str) {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};

    let path_opt = find_path_for_file(state, file_id).await;
    let Some(path) = path_opt else {
        let _ = stream.write_all(&build_json_response(404, "{\"error\":\"not found\"}")).await;
        return;
    };
    let mut file = match tokio::fs::File::open(&path).await {
        Ok(f) => f,
        Err(e) => {
            let _ = stream.write_all(&build_json_response(404, &format!("{{\"error\":\"file not readable: {}\"}}", e))).await;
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

pub async fn route_control_request(method: &str, path: &str, body: Option<&str>, state: &Arc<AppState>, app: &AppHandle) -> Vec<u8> {
    let sp = &state.settings_path;
    match (method, path) {
        ("GET", "/status") => {
            let s = system::read_settings(sp);
            let version = s.as_ref().and_then(|s| s.tag.clone()).unwrap_or_else(|| "unknown".to_string());
            let info = serde_json::json!({
                "deviceId": state.device_id,
                "hostname": state.hostname,
                "version": version,
                "has_settings": s.is_some(),
                "disabled": s.map(|s| s.disabled).unwrap_or(false),
            });
            build_json_response(200, &info.to_string())
        }
        ("GET", "/settings") => {
            let content = std::fs::read_to_string(sp).unwrap_or_else(|_| "{}".to_string());
            build_text_response(&content)
        }
        ("GET", "/log") => {
            let content = std::fs::read_to_string(&state.log_path).unwrap_or_else(|_| "(no log)".to_string());
            build_text_response(&content)
        }
        ("POST", "/settings") => {
            let b = match body { Some(b) if !b.is_empty() => b, _ => return build_json_response(400, "{\"error\":\"no body\"}") };
            match serde_json::from_str::<serde_json::Value>(b) {
                Ok(v) => match system::save_settings(sp, &v) {
                    Ok(_) => {
                        state.log("control: settings saved");
                        app.emit("settings_changed", ()).ok();
                        build_json_response(200, "{\"ok\":true}")
                    }
                    Err(e) => build_json_response(500, &format!("{{\"error\":\"{}\"}}", e)),
                },
                Err(e) => build_json_response(400, &format!("{{\"error\":\"{}\"}}", e)),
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
            build_json_response(200, "{\"ok\":true}")
        }
        ("POST", "/update") => {
            state.log("control: update triggered");
            if let Ok(c) = std::fs::read_to_string(sp) {
                if let Ok(mut v) = serde_json::from_str::<serde_json::Value>(c.trim_start_matches('\u{feff}')) {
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
            build_json_response(200, "{\"ok\":true}")
        }
        ("POST", "/chat") => {
            let b = match body { Some(b) if !b.is_empty() => b, _ => return build_json_response(400, r#"{"error":"no body"}"#) };
            let v: serde_json::Value = match serde_json::from_str(b) {
                Ok(v)  => v,
                Err(_) => return build_json_response(400, r#"{"error":"invalid json"}"#),
            };
            let sender = v["sender"].as_str().unwrap_or("알림").to_string();
            let text   = v["text"].as_str().unwrap_or("").to_string();
            state.log(&format!("control: chat post sender={} text={}", sender, text));
            if state.window.should_notify_chat() {
                state.notify.chat(sender, text);
            }
            app.emit("refresh", ()).ok();
            build_json_response(200, "{\"ok\":true}")
        }
        ("POST", "/game") => {
            app.emit("refresh", ()).ok();
            build_json_response(200, "{\"ok\":true}")
        }
        ("POST", "/disable") => {
            if let Ok(c) = std::fs::read_to_string(sp) {
                if let Ok(mut v) = serde_json::from_str::<serde_json::Value>(c.trim_start_matches('\u{feff}')) {
                    v["hub.disabled"] = serde_json::json!(true);
                    let _ = system::save_settings(sp, &v);
                }
            }
            state.log("control: disabled");
            build_json_response(200, "{\"ok\":true}")
        }
        ("POST", "/enable") => {
            if let Ok(c) = std::fs::read_to_string(sp) {
                if let Ok(mut v) = serde_json::from_str::<serde_json::Value>(c.trim_start_matches('\u{feff}')) {
                    v.as_object_mut().map(|m| m.remove("hub.disabled"));
                    let _ = system::save_settings(sp, &v);
                }
            }
            state.log("control: enabled");
            build_json_response(200, "{\"ok\":true}")
        }
        ("OPTIONS", _) => {
            "HTTP/1.1 204 No Content\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET, POST, OPTIONS\r\nAccess-Control-Allow-Headers: Content-Type\r\nContent-Length: 0\r\n\r\n".to_string().into_bytes()
        }
        ("POST", "/test") => {
            let b = match body { Some(b) if !b.is_empty() => b, _ => return build_json_response(400, r#"{"error":"no body"}"#) };
            let v = match serde_json::from_str::<serde_json::Value>(b) {
                Ok(v) => v,
                Err(_) => return build_json_response(400, r#"{"error":"invalid json"}"#),
            };
            match v["type"].as_str() {
                Some("chat") => {
                    let sender = v["sender"].as_str().unwrap_or("테스트").to_string();
                    let text   = v["text"].as_str().unwrap_or("테스트 메시지").to_string();
                    state.notify.chat(sender, text);
                    build_json_response(200, r#"{"ok":true}"#)
                }
                Some("notice") => {
                    let notice_id = v["notice_id"].as_str().unwrap_or("test-id").to_string();
                    let title     = v["title"].as_str().unwrap_or("테스트 공지").to_string();
                    state.notify.notice(notice_id, title);
                    build_json_response(200, r#"{"ok":true}"#)
                }
                Some("update_start") => {
                    let version = v["version"].as_str().unwrap_or("v0.0.0").to_string();
                    let handle = state.notify.update_start(version);
                    if let Some(ts) = app.try_state::<TestHandle>() {
                        *ts.0.lock().unwrap() = Some(handle);
                    }
                    build_json_response(200, r#"{"ok":true}"#)
                }
                Some("update_progress") => {
                    let pct = v["pct"].as_u64().unwrap_or(50) as u8;
                    if let Some(ts) = app.try_state::<TestHandle>() {
                        if let Some(h) = ts.0.lock().unwrap().as_ref() { h.progress(pct); }
                    }
                    build_json_response(200, r#"{"ok":true}"#)
                }
                Some("update_done") => {
                    if let Some(ts) = app.try_state::<TestHandle>() {
                        if let Some(h) = ts.0.lock().unwrap().take() { h.done(); }
                    }
                    build_json_response(200, r#"{"ok":true}"#)
                }
                Some("update_cancel") => {
                    state.notify.cancel_update();
                    if let Some(ts) = app.try_state::<TestHandle>() {
                        *ts.0.lock().unwrap() = None;
                    }
                    build_json_response(200, r#"{"ok":true}"#)
                }
                _ => build_json_response(400, r#"{"error":"unknown type"}"#),
            }
        }
        _ => {
            state.log(&format!("control: 404 {} {}", method, path));
            build_json_response(404, "{\"error\":\"not found\"}")
        }
    }
}
