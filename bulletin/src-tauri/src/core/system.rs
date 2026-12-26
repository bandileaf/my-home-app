use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Write;

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct Settings {
    #[serde(rename = "hub.supabase.url", default)]
    pub supabase_url: String,
    #[serde(rename = "hub.supabase.key", default)]
    pub supabase_key: String,
    #[serde(rename = "hub.device-id", default)]
    pub device_id: String,
    #[serde(rename = "hub.tag", skip_serializing_if = "Option::is_none", default)]
    pub tag: Option<String>,
    #[serde(rename = "hub.auto-update", default = "bool_true")]
    pub auto_update: bool,
    #[serde(rename = "hub.disabled", default)]
    pub disabled: bool,
    #[serde(rename = "hub.app.bulletin.admin", default)]
    pub admin: bool,
    #[serde(rename = "hub.app.bulletin.autostart", default)]
    pub autostart: bool,
    #[serde(rename = "hub.bulletin.bg-poll-min", default = "default_bg_poll_min")]
    pub bg_poll_min: u64,
    #[serde(rename = "hub.supabase.web.url", default)]
    pub supabase_web_url: String,
    #[serde(rename = "hub.supabase.web.key", default)]
    pub supabase_web_key: String,
    #[serde(rename = "hub.bulletin.port", default = "default_port")]
    pub port: u16,
    #[serde(rename = "hub.bulletin.bind", default = "default_bind")]
    pub bind: String,
    #[serde(rename = "hub.bulletin.scan-prefix", default)]
    pub scan_prefix: String,
}

fn bool_true() -> bool { true }
fn default_bg_poll_min() -> u64 { 10 }
fn default_port() -> u16 { 61799 }
fn default_bind() -> String { "0.0.0.0".to_string() }

pub fn default_settings() -> Settings {
    serde_json::from_str("{}").unwrap_or_default()
}

pub fn read_settings(path: &str) -> Option<Settings> {
    let content = fs::read_to_string(path).ok()?;
    serde_json::from_str(content.trim_start_matches('\u{feff}')).ok()
}

pub fn rename_settings_file(dir: &std::path::Path) {
    let old = dir.join("settings.json");
    let new = dir.join("bulletin-settings.json");
    if old.exists() && !new.exists() {
        if fs::rename(&old, &new).is_err() && fs::copy(&old, &new).is_ok() {
            let _ = fs::remove_file(&old);
        }
    }
}

pub fn read_arg_value(args: &[String], name: &str) -> Option<String> {
    let prefix = format!("{}=", name);
    args.iter().enumerate().find_map(|(i, a)| {
        if a == name { args.get(i + 1).cloned() } else { a.strip_prefix(prefix.as_str()).map(str::to_string) }
    })
}

pub fn write_release_tag(path: &str, tag: &str) -> Result<(), String> {
    if tag.trim().is_empty() { return Err("tag is empty".to_string()); }
    let content = fs::read_to_string(path).map_err(|e| e.to_string())?;
    let mut value: serde_json::Value = serde_json::from_str(content.trim_start_matches('\u{feff}')).map_err(|e| e.to_string())?;
    let object = value.as_object_mut().ok_or("settings is not a JSON object")?;
    object.insert("hub.tag".to_string(), serde_json::json!(tag.trim()));
    let text = serde_json::to_string_pretty(&value).map_err(|e| e.to_string())?;
    fs::write(path, text).map_err(|e| e.to_string())
}

pub fn save_settings(path: &str, value: &serde_json::Value) -> std::io::Result<()> {
    fs::write(path, serde_json::to_string_pretty(value)?)
}

pub fn log(log_path: &str, msg: &str) {
    let now = chrono::Local::now().format("%Y-%m-%d %H:%M:%S");
    let line = format!("[{}] {}\n", now, msg);
    let _ = fs::OpenOptions::new()
        .create(true)
        .append(true)
        .open(log_path)
        .and_then(|mut f| f.write_all(line.as_bytes()));
    eprint!("{}", line);
}

pub fn get_hostname() -> String {
    std::env::var("COMPUTERNAME")
        .or_else(|_| std::env::var("HOSTNAME"))
        .unwrap_or_else(|_| "unknown".to_string())
}

pub fn get_mac_addresses() -> Vec<String> {
    use mac_address::MacAddressIterator;
    MacAddressIterator::new()
        .into_iter()
        .flatten()
        .map(|mac| mac.to_string())
        .filter(|s| s != "00:00:00:00:00:00")
        .filter(|s| {
            let lower = s.to_lowercase();
            let first_byte = u8::from_str_radix(&lower[..2], 16).unwrap_or(0);
            if (first_byte & 0x02) != 0 { return false; }
            let virtual_prefixes = ["00:0c:29", "00:50:56", "08:00:27", "52:54:00", "00:15:5d", "02:42:"];
            !virtual_prefixes.iter().any(|p| lower.starts_with(p))
        })
        .collect()
}

pub fn get_device_id() -> Option<String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        if let Ok(out) = std::process::Command::new("wmic")
            .args(["csproduct", "get", "UUID", "/value"])
            .creation_flags(0x08000000)
            .output()
        {
            let text = String::from_utf8_lossy(&out.stdout);
            for line in text.lines() {
                if let Some(uuid) = line.strip_prefix("UUID=") {
                    let trimmed = uuid.trim();
                    if !trimmed.is_empty() && trimmed != "FFFFFFFF-FFFF-FFFF-FFFF-FFFFFFFFFFFF" {
                        return Some(trimmed.to_lowercase());
                    }
                }
            }
        }
    }
    #[cfg(target_os = "windows")]
    {
        if let Some(guid) = get_machine_guid() {
            return Some(guid);
        }
    }
    None
}

#[cfg(target_os = "windows")]
fn get_machine_guid() -> Option<String> {
    use winreg::enums::HKEY_LOCAL_MACHINE;
    use winreg::RegKey;
    let hklm = RegKey::predef(HKEY_LOCAL_MACHINE);
    let key = hklm.open_subkey("SOFTWARE\\Microsoft\\Cryptography").ok()?;
    let guid: String = key.get_value("MachineGuid").ok()?;
    let trimmed = guid.trim();
    if trimmed.is_empty() { None } else { Some(trimmed.to_lowercase()) }
}

pub fn get_local_ip() -> Option<String> {
    let socket = std::net::UdpSocket::bind("0.0.0.0:0").ok()?;
    socket.connect("8.8.8.8:80").ok()?;
    Some(socket.local_addr().ok()?.ip().to_string())
}

fn host_from_url(url: &str) -> String {
    url.trim_start_matches("https://")
        .trim_start_matches("http://")
        .split('/')
        .next()
        .unwrap_or(url)
        .to_string()
}

pub async fn build_network_report(supabase_url: &str) -> String {
    let local_ip = get_local_ip().unwrap_or_else(|| "none".to_string());
    let host = host_from_url(supabase_url);

    let dns = match tokio::net::lookup_host(format!("{}:443", host)).await {
        Ok(mut addrs) => addrs.next().map(|a| a.ip().to_string()).unwrap_or_else(|| "empty".to_string()),
        Err(e) => format!("failed({})", e),
    };

    let tcp = match tokio::time::timeout(
        std::time::Duration::from_secs(3),
        tokio::net::TcpStream::connect(format!("{}:443", host)),
    ).await {
        Ok(Ok(_)) => "ok".to_string(),
        Ok(Err(e)) => format!("failed({})", e),
        Err(_) => "timeout".to_string(),
    };

    format!("local_ip={} dns({})={} tcp443={}", local_ip, host, dns, tcp)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn set_tag_updates_hub_tag_and_keeps_other_keys() {
        let path = std::env::temp_dir().join(format!("bul-tag-{}.json", std::process::id()));
        fs::write(&path, "\u{feff}{\"hub.repo\": \"a/b\", \"hub.tag\": \"v0.0.56\"}").unwrap();
        let p = path.to_string_lossy().to_string();
        write_release_tag(&p, "bulletin-v0.1.0").unwrap();
        let v: serde_json::Value = serde_json::from_str(&fs::read_to_string(&path).unwrap()).unwrap();
        assert_eq!(v["hub.tag"], "bulletin-v0.1.0");
        assert_eq!(v["hub.repo"], "a/b");
        assert!(write_release_tag(&p, "  ").is_err());
        let _ = fs::remove_file(&path);
        assert!(write_release_tag(&p, "bulletin-v0.1.0").is_err());
        assert!(!path.exists());
    }

    #[test]
    fn read_arg_value_accepts_both_forms() {
        let a = |v: &[&str]| v.iter().map(|s| s.to_string()).collect::<Vec<_>>();
        assert_eq!(read_arg_value(&a(&["x", "--update_ver", "t1"]), "--update_ver").as_deref(), Some("t1"));
        assert_eq!(read_arg_value(&a(&["x", "--update_ver=t2"]), "--update_ver").as_deref(), Some("t2"));
        assert_eq!(read_arg_value(&a(&["x", "--update_ver"]), "--update_ver"), None);
    }

    #[test]
    fn migrate_settings_renames_once() {
        let dir = std::env::temp_dir().join(format!("bul-mig-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("settings.json"), "old").unwrap();
        rename_settings_file(&dir);
        assert!(!dir.join("settings.json").exists());
        assert_eq!(fs::read_to_string(dir.join("bulletin-settings.json")).unwrap(), "old");
        fs::write(dir.join("settings.json"), "newer").unwrap();
        rename_settings_file(&dir);
        assert_eq!(fs::read_to_string(dir.join("bulletin-settings.json")).unwrap(), "old");
        let _ = fs::remove_dir_all(&dir);
    }
}

pub fn get_now_ms() -> i64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as i64
}

pub fn read_str_field(v: &serde_json::Value, k: &str) -> String {
    v[k].as_str().unwrap_or("").to_string()
}
