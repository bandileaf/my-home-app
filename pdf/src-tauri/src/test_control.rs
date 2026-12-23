use std::sync::Arc;
use tauri::Emitter;
use crate::state::AppState;

// Test-automation control server, 127.0.0.1-only on its own port (61810 —
// distinct from bulletin's subnet-wide 61799). The pdf-test agent's toolset
// has no UI-automation (click/drag) capability, so it can't drive the app
// the way a human would; this lets it instead trigger a named action
// through POST /test-action, which goes through the *same* handler a real
// click uses (see src-ui/test_action.ts's useTestAction — components
// register for an id and call their own real onClick logic, nothing
// separate is simulated), then take its own screenshot to verify the
// result actually changed on screen.
pub async fn run_test_control(state: Arc<AppState>, app: tauri::AppHandle) {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    let listener = match TcpListener::bind("127.0.0.1:61810").await {
        Ok(l) => l,
        Err(e) => { state.log(&format!("test-control: bind error: {}", e)); return; }
    };
    state.log("test-control: listening on 127.0.0.1:61810");

    loop {
        let (mut stream, _) = match listener.accept().await {
            Ok(pair) => pair,
            Err(e) => { state.log(&format!("test-control: accept error: {}", e)); continue; }
        };
        let app = app.clone();
        let state = state.clone();
        tokio::spawn(async move {
            // A single read() isn't guaranteed to land the whole request in
            // one call (some HTTP clients, e.g. PowerShell's Invoke-RestMethod,
            // send headers and body as separate TCP writes) — read until the
            // header terminator shows up, then read exactly Content-Length
            // more bytes for the body instead of assuming it already arrived.
            let mut buf: Vec<u8> = Vec::with_capacity(4096);
            let mut chunk = [0u8; 4096];
            let header_end = loop {
                if let Some(pos) = find_double_crlf(&buf) {
                    break pos;
                }
                if buf.len() > 64 * 1024 {
                    return; // guard against a runaway/garbage client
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
                ("GET", "/status") => test_control_json(200, "{\"ok\":true}"),
                ("POST", "/test-action") => {
                    let id = body
                        .as_deref()
                        .and_then(|b| serde_json::from_str::<serde_json::Value>(b).ok())
                        .and_then(|v| v.get("id").and_then(|s| s.as_str()).map(|s| s.to_string()));
                    match id {
                        Some(id) => {
                            state.log(&format!("test-control: test-action id={}", id));
                            let _ = app.emit("test-action", id);
                            test_control_json(200, "{\"ok\":true}")
                        }
                        None => test_control_json(400, "{\"error\":\"missing id\"}"),
                    }
                }
                _ => test_control_json(404, "{\"error\":\"not found\"}"),
            };
            let _ = stream.write_all(&resp).await;
        });
    }
}

pub fn find_double_crlf(buf: &[u8]) -> Option<usize> {
    buf.windows(4).position(|w| w == b"\r\n\r\n")
}

pub fn test_control_json(status: u16, body: &str) -> Vec<u8> {
    let reason = if status == 200 { "OK" } else { "Error" };
    format!(
        "HTTP/1.1 {} {}\r\nContent-Type: application/json\r\nContent-Length: {}\r\n\r\n{}",
        status, reason, body.len(), body
    ).into_bytes()
}
