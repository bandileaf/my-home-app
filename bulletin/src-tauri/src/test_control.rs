use std::sync::Arc;
use tauri::{AppHandle, Emitter};
use crate::state::AppState;

pub fn find_header_end(buf: &[u8]) -> Option<usize> {
    buf.windows(4).position(|w| w == b"\r\n\r\n")
}

pub async fn serve_test_control_http(state: Arc<AppState>, app: AppHandle) {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    let listener = match TcpListener::bind(format!("127.0.0.1:{}", state.port + 12)).await {
        Ok(l) => l,
        Err(e) => { state.log(&format!("test-control: bind error: {}", e)); return; }
    };
    state.log(&format!("test-control: listening on 127.0.0.1:{}", state.port + 12));

    loop {
        let (mut stream, _) = match listener.accept().await {
            Ok(pair) => pair,
            Err(e) => { state.log(&format!("test-control: accept error: {}", e)); continue; }
        };
        let app = app.clone();
        let state = state.clone();
        tokio::spawn(async move {
            let mut buf: Vec<u8> = Vec::with_capacity(4096);
            let mut chunk = [0u8; 4096];
            let header_end = loop {
                if let Some(pos) = find_header_end(&buf) {
                    break pos;
                }
                if buf.len() > 64 * 1024 {
                    return;
                }
                match stream.read(&mut chunk).await {
                    Ok(0) | Err(_) => return,
                    Ok(n) => buf.extend_from_slice(&chunk[..n]),
                }
            };
            let header_text = String::from_utf8_lossy(&buf[..header_end]).into_owned();
            let mut header_lines = header_text.lines();
            let first_line = header_lines.next().unwrap_or("");
            let parts: Vec<&str> = first_line.splitn(3, ' ').collect();
            if parts.len() < 2 {
                return;
            }
            let (method, path) = (parts[0].to_string(), parts[1].to_string());
            let content_length: usize = header_lines
                .find_map(|l| l.to_ascii_lowercase().strip_prefix("content-length:").map(|v| v.trim().to_string()))
                .and_then(|v| v.parse().ok())
                .unwrap_or(0);

            let body_start = header_end + 4;
            while buf.len() < body_start + content_length {
                match stream.read(&mut chunk).await {
                    Ok(0) | Err(_) => break,
                    Ok(n) => buf.extend_from_slice(&chunk[..n]),
                }
            }
            let body = (content_length > 0 && buf.len() >= body_start + content_length)
                .then(|| String::from_utf8_lossy(&buf[body_start..body_start + content_length]).into_owned());

            let resp = match (method.as_str(), path.as_str()) {
                ("GET", "/status") => crate::control::build_json_response(200, "{\"ok\":true}"),
                ("POST", "/test-action") => {
                    let id = body
                        .as_deref()
                        .and_then(|b| serde_json::from_str::<serde_json::Value>(b).ok())
                        .and_then(|v| v.get("id").and_then(|s| s.as_str()).map(|s| s.to_string()));
                    match id {
                        Some(id) => {
                            state.log(&format!("test-control: test-action id={}", id));
                            let _ = app.emit("test-action", id);
                            crate::control::build_json_response(200, "{\"ok\":true}")
                        }
                        None => crate::control::build_json_response(400, "{\"error\":\"missing id\"}"),
                    }
                }
                _ => crate::control::build_json_response(404, "{\"error\":\"not found\"}"),
            };
            let _ = stream.write_all(&resp).await;
        });
    }
}
