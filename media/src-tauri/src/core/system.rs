use std::fs;
use std::path::{Path, PathBuf};

pub fn app_dir() -> PathBuf {
    std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(PathBuf::from))
        .unwrap_or_else(|| PathBuf::from("."))
}

pub fn log_path(app_dir: &Path) -> PathBuf {
    app_dir.join("Cache").join("log").join("family_media.log")
}

pub fn settings_path(app_dir: &Path) -> PathBuf {
    app_dir.join("media-settings.json")
}

/// 버려도 되는 파일(인덱스 DB, 내려받은 도구)을 모아 두는 폴더: <exe 폴더>\Cache\media
pub fn cache_dir(app_dir: &Path) -> PathBuf {
    app_dir.join("Cache").join("media")
}

pub fn data_dir(app_dir: &Path) -> PathBuf {
    app_dir.join("Data").join("media")
}

pub fn db_path(app_dir: &Path) -> PathBuf {
    cache_dir(app_dir).join("indexing.db")
}

pub fn migrate_storage(app_dir: &Path) {
    let dest = cache_dir(app_dir);
    let _ = fs::create_dir_all(&dest);
    let move_item = |name: &str| -> bool {
        let old = app_dir.join(name);
        let new = dest.join(name);
        old.exists() && !new.exists() && fs::rename(&old, &new).is_ok()
    };
    if move_item("indexing.db") {
        move_item("indexing.db-wal");
        move_item("indexing.db-shm");
    }
    let data = data_dir(app_dir);
    let _ = fs::create_dir_all(&data);
    for old_bins in [dest.join("bins"), data.join("bins"), app_dir.join("bins")] {
        let Ok(entries) = fs::read_dir(&old_bins) else { continue };
        for entry in entries.flatten() {
            let target = data.join(entry.file_name());
            if !target.exists() {
                let _ = fs::rename(entry.path(), target);
            }
        }
        let _ = fs::remove_dir(&old_bins);
    }
}

pub fn log(log_path: &Path, msg: &str) {
    let _ = fs::create_dir_all(log_path.parent().unwrap_or(Path::new(".")));
    let now = chrono::Local::now().format("%Y-%m-%d %H:%M:%S");
    let line = format!("[{}] {}\n", now, msg);
    use std::io::Write;
    if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(log_path) {
        let _ = f.write_all(line.as_bytes());
    }
}

pub fn read_settings(settings_path: &Path) -> serde_json::Value {
    fs::read_to_string(settings_path)
        .ok()
        .and_then(|s| serde_json::from_str(s.trim_start_matches('\u{feff}')).ok())
        .unwrap_or(serde_json::Value::Object(serde_json::Map::new()))
}

pub fn default_settings_text() -> &'static str {
    r#"{
  "musicSearch.searchDirectories": [],
  "musicSearch.exclude": {
    "**/*.jpg": true,
    "**/*.png": true
  },
  "musicSearch.downloadDirectory": "",
  "musicSearch.ytdlpPath": "",
  "musicSearch.ffmpegPath": "",
  "musicSearch.mp3valPath": "",
  "media.bins": [
    {
      "url": "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe",
      "exes": ["yt-dlp.exe"],
      "version": ""
    },
    {
      "url": "https://github.com/yt-dlp/FFmpeg-Builds/releases/latest/download/ffmpeg-master-latest-win64-gpl.zip",
      "exes": [
        "ffmpeg-master-latest-win64-gpl/bin/ffmpeg.exe",
        "ffmpeg-master-latest-win64-gpl/bin/ffprobe.exe"
      ],
      "version": ""
    },
    {
      "url": "http://downloads.sourceforge.net/mp3val/mp3val-0.1.8-bin-win32.zip",
      "exes": ["mp3val.exe"],
      "version": "unknown"
    }
  ]
}
"#
}

pub struct MusicSettings {
    pub search_directories: Vec<String>,
    pub exclude: Vec<String>,
    pub download_directory: String,
}

pub fn load_music_settings(settings: &serde_json::Value) -> MusicSettings {
    let dirs = settings["musicSearch.searchDirectories"]
        .as_array()
        .map(|a| a.iter().filter_map(|v| v.as_str().map(String::from)).collect())
        .unwrap_or_default();

    let exclude = settings["musicSearch.exclude"]
        .as_object()
        .map(|m| m.iter().filter_map(|(k, v)| if v.as_bool().unwrap_or(false) { Some(k.clone()) } else { None }).collect())
        .unwrap_or_default();

    let download_directory = settings["musicSearch.downloadDirectory"]
        .as_str()
        .unwrap_or("")
        .to_string();

    MusicSettings { search_directories: dirs, exclude, download_directory }
}

pub fn resolve_download_dir(app_dir: &Path, configured: &str) -> PathBuf {
    let dir = if configured.trim().is_empty() {
        app_dir.join("Downloads")
    } else {
        PathBuf::from(configured.trim())
    };
    let _ = fs::create_dir_all(&dir);
    dir
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn read_settings_ignores_bom() {
        let path = std::env::temp_dir().join(format!("media-bom-{}.json", std::process::id()));
        fs::write(&path, "\u{feff}{\"a\": 1}").unwrap();
        let v = read_settings(&path);
        let _ = fs::remove_file(&path);
        assert_eq!(v["a"], 1);
    }

    #[test]
    fn migrate_storage_moves_old_files_once() {
        let root = std::env::temp_dir().join(format!("media-mig-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(root.join("bins")).unwrap();
        fs::write(root.join("indexing.db"), "db").unwrap();
        fs::write(root.join("indexing.db-wal"), "wal").unwrap();
        fs::write(root.join("indexing.db-shm"), "shm").unwrap();
        fs::write(root.join("bins").join("ffmpeg.exe"), "x").unwrap();
        fs::create_dir_all(root.join("Downloads")).unwrap();

        migrate_storage(&root);
        let c = cache_dir(&root);
        assert_eq!(fs::read_to_string(c.join("indexing.db")).unwrap(), "db");
        assert!(c.join("indexing.db-wal").exists() && c.join("indexing.db-shm").exists());
        assert!(data_dir(&root).join("ffmpeg.exe").exists());
        assert!(!root.join("indexing.db").exists() && !root.join("bins").exists());
        assert!(root.join("Downloads").exists(), "Downloads must stay");
        assert_eq!(db_path(&root), c.join("indexing.db"));

        // 새 위치에 이미 있으면 옛 파일을 덮어쓰지 않는다
        fs::write(root.join("indexing.db"), "old").unwrap();
        migrate_storage(&root);
        assert_eq!(fs::read_to_string(c.join("indexing.db")).unwrap(), "db");
        let _ = fs::remove_dir_all(&root);
    }
}
