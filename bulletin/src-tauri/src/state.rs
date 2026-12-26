use std::collections::HashMap;
use std::path::PathBuf;
use tokio::sync::Mutex;
use crate::core::{db::DbClient, system, window::WindowState, notify::{self, NotifyQueue}, scheduler::Scheduler};
use crate::modules::user;

pub struct TestHandle(pub std::sync::Mutex<Option<notify::UpdateHandle>>);

pub struct AppState {
    pub settings_path: String,
    pub log_path: String,
    pub device_id: String,
    pub port: u16,
    pub bind: String,
    pub scan_prefix: String,
    pub hostname: String,
    pub db: Mutex<Option<DbClient>>,
    pub db_error: Mutex<Option<String>>,
    pub session: Mutex<Option<user::UserSession>>,
    pub window: WindowState,
    pub notify: NotifyQueue,
    pub sched: Scheduler,
    pub shared_files: Mutex<HashMap<String, PathBuf>>,
}

impl AppState {
    #[track_caller]
    pub fn log(&self, msg: &str) {
        let loc = std::panic::Location::caller();
        let file = loc.file();
        let fname = file.rsplit(['/', '\\']).next().unwrap_or(file);
        system::log(&self.log_path, &format!("[{}] {}", fname, msg));
    }

    pub(crate) async fn get_user_id(&self) -> Result<String, String> {
        let s = self.session.lock().await;
        s.as_ref().map(|s| s.user_id.clone()).ok_or_else(|| "not logged in".to_string())
    }
}
