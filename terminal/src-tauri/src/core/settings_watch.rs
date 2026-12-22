
use notify::{Event, RecommendedWatcher, RecursiveMode, Watcher};
use std::path::{Path, PathBuf};
use std::sync::{atomic::{AtomicU64, Ordering}, Arc};
use std::time::Duration;
use tauri::{AppHandle, Emitter};

const DEBOUNCE: Duration = Duration::from_millis(300);

pub struct SettingsWatch(#[allow(dead_code)] RecommendedWatcher);

fn is_same_file(a: &Path, b: &Path) -> bool {
    crate::core::system::path_key(a) == crate::core::system::path_key(b)
}

pub fn start_watch(app: &AppHandle, file: PathBuf) -> Result<SettingsWatch, String> {
    let dir = file.parent().ok_or("설정 폴더를 알 수 없습니다")?.to_path_buf();
    let handle = app.clone();
    let seq = Arc::new(AtomicU64::new(0));
    let target = file.clone();
    let mut watcher = notify::recommended_watcher(move |res: notify::Result<Event>| {
        let Ok(event) = res else { return };
        if event.kind.is_access() || !event.paths.iter().any(|p| is_same_file(p, &target)) {
            return;
        }
        let mine = seq.fetch_add(1, Ordering::SeqCst) + 1;
        let (seq, handle) = (seq.clone(), handle.clone());
        std::thread::spawn(move || {
            std::thread::sleep(DEBOUNCE);
            if seq.load(Ordering::SeqCst) == mine {
                let _ = handle.emit("settings-file-changed", ());
            }
        });
    })
    .map_err(|e| e.to_string())?;
    watcher.watch(&dir, RecursiveMode::NonRecursive).map_err(|e| e.to_string())?;
    Ok(SettingsWatch(watcher))
}
