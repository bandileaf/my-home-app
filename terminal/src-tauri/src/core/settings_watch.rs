//! 설정 파일 변경 감시. 이 앱은 창마다 별도 프로세스라서, 한 창에서 저장한 설정을 다른 창이 알 수 있게
//! 각 창이 스스로 설정 파일이 있는 폴더를 지켜보고, 바뀌면 화면에 "settings-file-changed" 를 보낸다.
//! 에디터가 임시 파일에 쓰고 이름을 바꾸는 방식으로 저장할 수 있어 파일이 아니라 폴더를 감시한다.

use notify::{Event, RecommendedWatcher, RecursiveMode, Watcher};
use std::path::{Path, PathBuf};
use std::sync::{atomic::{AtomicU64, Ordering}, Arc};
use std::time::Duration;
use tauri::{AppHandle, Emitter};

const DEBOUNCE: Duration = Duration::from_millis(300);

/// 이 값을 managed state 로 들고 있는 동안 감시가 계속된다
pub struct SettingsWatch(#[allow(dead_code)] RecommendedWatcher);

fn is_same_file(a: &Path, b: &Path) -> bool {
    a.to_string_lossy().replace('/', "\\").to_lowercase() == b.to_string_lossy().replace('/', "\\").to_lowercase()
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
        // 한 번 저장에 이벤트가 여러 번 오므로, 300ms 동안 더 오지 않으면 한 번만 알린다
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
