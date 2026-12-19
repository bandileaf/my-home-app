//! 마크다운 파일 열람: 읽기, 변경 감시, 문서 옆 이미지 읽기.
//! 파일은 상위 폴더를 감시한다. 에디터가 임시 파일에 쓰고 이름을 바꾸는 방식으로 저장하면
//! 파일 자체를 감시하던 핸들이 끊기기 때문이다.

use base64::{engine::general_purpose::STANDARD, Engine};
use notify::{Event, RecommendedWatcher, RecursiveMode, Watcher};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter};

const MAX_TEXT: u64 = 5 * 1024 * 1024;
const MAX_IMAGE: u64 = 10 * 1024 * 1024;
const DEBOUNCE: Duration = Duration::from_millis(200);

#[derive(Default)]
struct State {
    watcher: Option<RecommendedWatcher>,
    /// 비교용 키 → 화면이 넘긴 원래 경로
    files: HashMap<String, String>,
    /// 키 → 마지막 변경 번호 (디바운스용)
    seq: HashMap<String, u64>,
    /// 감시 중인 폴더 → 그 폴더에서 열린 파일 수
    dirs: HashMap<PathBuf, usize>,
}

#[derive(Default, Clone)]
pub struct MdWatch(Arc<Mutex<State>>);

fn key_of(path: &Path) -> String {
    path.to_string_lossy().replace('/', "\\").to_lowercase()
}

pub fn is_markdown(path: &Path) -> bool {
    matches!(
        path.extension().map(|e| e.to_string_lossy().to_lowercase()).as_deref(),
        Some("md") | Some("markdown")
    )
}

pub fn read_text(path: &str) -> Result<String, String> {
    let file = PathBuf::from(path);
    if !is_markdown(&file) {
        return Err("마크다운(.md, .markdown) 파일만 열 수 있습니다".into());
    }
    let size = std::fs::metadata(&file).map_err(|e| e.to_string())?.len();
    if size > MAX_TEXT {
        return Err("파일이 5MB 를 넘습니다".into());
    }
    let bytes = std::fs::read(&file).map_err(|e| e.to_string())?;
    let bytes = bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]).unwrap_or(&bytes);
    Ok(String::from_utf8_lossy(bytes).into_owned())
}

/// 문서 안의 상대 경로 이미지를 문서 폴더 기준으로 읽어 data URL 로 돌려준다
pub fn read_image(md_path: &str, src: &str) -> Result<String, String> {
    let base = Path::new(md_path).parent().ok_or("문서 폴더를 알 수 없습니다")?;
    let file = base.join(src);
    let ext = file.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
    let mime = match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "ico" => "image/x-icon",
        "svg" => "image/svg+xml",
        _ => return Err("지원하지 않는 이미지 형식".into()),
    };
    let size = std::fs::metadata(&file).map_err(|e| e.to_string())?.len();
    if size > MAX_IMAGE {
        return Err("이미지가 10MB 를 넘습니다".into());
    }
    let bytes = std::fs::read(&file).map_err(|e| e.to_string())?;
    Ok(format!("data:{};base64,{}", mime, STANDARD.encode(bytes)))
}

impl MdWatch {
    pub fn watch(&self, app: &AppHandle, path: &str) -> Result<(), String> {
        let file = PathBuf::from(path);
        let dir = file.parent().ok_or("문서 폴더를 알 수 없습니다")?.to_path_buf();
        let mut st = self.0.lock().map_err(|e| e.to_string())?;
        let key = key_of(&file);
        if st.files.contains_key(&key) {
            return Ok(());
        }
        if st.watcher.is_none() {
            let shared = self.0.clone();
            let handle = app.clone();
            let watcher = notify::recommended_watcher(move |res: notify::Result<Event>| {
                let Ok(event) = res else { return };
                if event.kind.is_access() {
                    return;
                }
                for p in &event.paths {
                    on_changed(&shared, &handle, p);
                }
            })
            .map_err(|e| e.to_string())?;
            st.watcher = Some(watcher);
        }
        if !st.dirs.contains_key(&dir) {
            st.watcher.as_mut().unwrap().watch(&dir, RecursiveMode::NonRecursive).map_err(|e| e.to_string())?;
        }
        *st.dirs.entry(dir).or_insert(0) += 1;
        st.files.insert(key, path.to_string());
        Ok(())
    }

    pub fn unwatch(&self, path: &str) {
        let file = PathBuf::from(path);
        let Some(dir) = file.parent().map(|d| d.to_path_buf()) else { return };
        let Ok(mut st) = self.0.lock() else { return };
        let key = key_of(&file);
        if st.files.remove(&key).is_none() {
            return;
        }
        st.seq.remove(&key);
        let left = st.dirs.get_mut(&dir).map(|n| { *n -= 1; *n }).unwrap_or(0);
        if left == 0 {
            st.dirs.remove(&dir);
            if let Some(w) = st.watcher.as_mut() {
                let _ = w.unwatch(&dir);
            }
        }
    }
}

// 같은 저장에서 이벤트가 여러 번 오므로, 200ms 동안 더 오지 않으면 한 번만 알린다
fn on_changed(shared: &Arc<Mutex<State>>, app: &AppHandle, changed: &Path) {
    let key = key_of(changed);
    let (original, seq) = {
        let Ok(mut st) = shared.lock() else { return };
        let Some(original) = st.files.get(&key).cloned() else { return };
        let seq = st.seq.entry(key.clone()).or_insert(0);
        *seq += 1;
        (original, *seq)
    };
    let shared = shared.clone();
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(DEBOUNCE);
        let latest = shared.lock().ok().and_then(|st| st.seq.get(&key).copied());
        if latest == Some(seq) {
            let _ = app.emit("md-changed", original);
        }
    });
}
