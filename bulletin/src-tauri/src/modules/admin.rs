use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use crate::core::system::get_local_ip;
use crate::core::http::{http_get_json, http_get_text, http_post_json};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct DeviceStatus {
    pub ip: String,
    #[serde(rename = "deviceId")]
    pub device_id: String,
    pub hostname: String,
    pub version: String,
    #[serde(rename = "hasSettings")]
    pub has_settings: bool,
    pub disabled: bool,
}

async fn probe_device_status(ip: String, port: u16) -> Option<DeviceStatus> {
    use tokio::net::TcpStream;
    use tokio::time::{timeout, Duration};

    let conn = timeout(Duration::from_millis(800), TcpStream::connect(format!("{}:{}", ip, port))).await;
    if conn.is_err() || conn.unwrap().is_err() { return None; }

    let json = http_get_json(&format!("http://{}:{}/status", ip, port), 2000).await.ok()?;
    Some(DeviceStatus {
        ip,
        device_id: json["deviceId"].as_str().unwrap_or("").to_string(),
        hostname: json["hostname"].as_str().unwrap_or("").to_string(),
        version: json["version"].as_str().unwrap_or("").to_string(),
        has_settings: json["has_settings"].as_bool().unwrap_or(false),
        disabled: json["disabled"].as_bool().unwrap_or(false),
    })
}

pub async fn scan_subnet(port: u16, scan_prefix: &str, on_progress: Option<impl Fn(String) + Send + 'static>) -> Result<Vec<DeviceStatus>, String> {
    let local_ip = get_local_ip().ok_or("cannot determine local IP")?;
    let prefix = if scan_prefix.is_empty() { local_ip.rsplitn(2, '.').last().ok_or("invalid IP")?.to_string() } else { scan_prefix.to_string() };

    const BATCH: usize = 50;
    let ips: Vec<String> = (1u8..=254).map(|i| format!("{}.{}", prefix, i)).collect();

    let mut results = vec![];
    for chunk in ips.chunks(BATCH) {
        if let Some(ref cb) = on_progress {
            cb(chunk[0].clone());
        }
        let handles: Vec<_> = chunk.iter().map(|ip| {
            let ip = ip.clone();
            tokio::spawn(probe_device_status(ip, port))
        }).collect();
        for h in handles {
            if let Ok(Some(d)) = h.await {
                results.push(d);
            }
        }
    }
    Ok(results)
}

pub async fn fetch_client_log(ip: &str, port: u16) -> Result<String, String> {
    http_get_text(&format!("http://{}:{}/log", ip, port), 5000).await
}

pub async fn fetch_client_settings(ip: &str, port: u16) -> Result<String, String> {
    http_get_text(&format!("http://{}:{}/settings", ip, port), 3000).await
}

pub async fn send_settings(ip: &str, port: u16, body: Value) -> Result<Value, String> {
    http_post_json(&format!("http://{}:{}/settings", ip, port), body, 5000).await
}

pub async fn send_restart(ip: &str, port: u16) -> Result<Value, String> {
    http_post_json(&format!("http://{}:{}/restart", ip, port), json!({}), 5000).await
}

pub async fn send_update(ip: &str, port: u16) -> Result<Value, String> {
    http_post_json(&format!("http://{}:{}/update", ip, port), json!({}), 5000).await
}

pub async fn send_disable(ip: &str, port: u16) -> Result<Value, String> {
    http_post_json(&format!("http://{}:{}/disable", ip, port), json!({}), 5000).await
}

pub async fn send_enable(ip: &str, port: u16) -> Result<Value, String> {
    http_post_json(&format!("http://{}:{}/enable", ip, port), json!({}), 5000).await
}

pub async fn send_chat(ip: &str, port: u16, sender: &str, text: &str) -> Result<Value, String> {
    http_post_json(&format!("http://{}:{}/chat", ip, port),
        json!({ "sender": sender, "text": text }), 3000).await
}

pub async fn send_game_ping(ip: &str, port: u16) -> Result<Value, String> {
    http_post_json(&format!("http://{}:{}/game", ip, port), json!({}), 3000).await
}
