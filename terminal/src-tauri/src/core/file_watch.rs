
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
    files: HashMap<String, String>,
    seq: HashMap<String, u64>,
    dirs: HashMap<PathBuf, usize>,
}

#[derive(Default, Clone)]
pub struct FileWatch(Arc<Mutex<State>>);

fn key_of(path: &Path) -> String {
    crate::core::system::path_key(path)
}

pub fn read_text(path: &str) -> Result<String, String> {
    let file = PathBuf::from(path);
    let size = std::fs::metadata(&file).map_err(|e| e.to_string())?.len();
    if size > MAX_TEXT {
        return Err("파일이 5MB 를 넘습니다".into());
    }
    let bytes = std::fs::read(&file).map_err(|e| e.to_string())?;
    crate::core::text_file::decode_text(&bytes)
}

pub fn read_image(md_path: &str, src: &str) -> Result<String, String> {
    let base = Path::new(md_path).parent().ok_or("문서 폴더를 알 수 없습니다")?;
    let file = base.join(src);
    crate::core::image::image_data_url(&file, MAX_IMAGE)
}

impl FileWatch {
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
            let _ = app.emit("file-changed", original);
        }
    });
}
