use super::launch::Launch;
use base64::{engine::general_purpose::STANDARD, Engine};
use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use serde::Serialize;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::sync::{Arc, Mutex};
use tauri::ipc::Channel;

#[derive(Clone, Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum PtyEvent {
    Data { data: String },
    Exit { code: u32 },
}

struct Session {
    master: Box<dyn MasterPty + Send>,
    writer: Arc<Mutex<Box<dyn Write + Send>>>,
    killer: Box<dyn ChildKiller + Send + Sync>,
    pid: Option<u32>,
}

#[derive(Default)]
struct Table {
    next_id: u32,
    sessions: HashMap<u32, Session>,
}

#[derive(Default, Clone)]
pub struct PtyManager {
    table: Arc<Mutex<Table>>,
}

fn build_size(cols: u16, rows: u16) -> PtySize {
    PtySize { cols: cols.max(2), rows: rows.max(1), pixel_width: 0, pixel_height: 0 }
}

impl PtyManager {
    pub fn spawn_session(
        &self,
        launch: &Launch,
        cols: u16,
        rows: u16,
        channel: Channel<PtyEvent>,
    ) -> Result<u32, String> {
        let pair = native_pty_system()
            .openpty(build_size(cols, rows))
            .map_err(|e| e.to_string())?;

        let mut cmd = CommandBuilder::new(&launch.path);
        cmd.args(&launch.args);
        let start = launch.cwd
            .clone()
            .filter(|p| p.is_dir())
            .or_else(|| std::env::var_os("USERPROFILE").map(std::path::PathBuf::from));
        if let Some(dir) = start {
            cmd.cwd(dir);
        }
        cmd.env("COLORTERM", "truecolor");
        // Git Bash --login 이 홈으로 옮기지 않고 cwd 를 유지하게 한다
        cmd.env("CHERE_INVOKING", "1");
        for (key, value) in &launch.env {
            cmd.env(key, value);
        }

        let mut child = pair.slave.spawn_command(cmd).map_err(|e| e.to_string())?;
        drop(pair.slave);

        let mut reader = pair.master.try_clone_reader().map_err(|e| e.to_string())?;
        let writer = pair.master.take_writer().map_err(|e| e.to_string())?;

        let id = {
            let mut table = self.table.lock().map_err(|e| e.to_string())?;
            table.next_id += 1;
            let id = table.next_id;
            table.sessions.insert(id, Session {
                master: pair.master,
                writer: Arc::new(Mutex::new(writer)),
                killer: child.clone_killer(),
                pid: child.process_id(),
            });
            id
        };

        let output = channel.clone();
        let reading = std::thread::spawn(move || {
            let mut buf = [0u8; 16384];
            loop {
                match reader.read(&mut buf) {
                    Ok(0) | Err(_) => break,
                    Ok(n) => {
                        let _ = output.send(PtyEvent::Data { data: STANDARD.encode(&buf[..n]) });
                    }
                }
            }
        });

        // ConPTY 는 master 를 닫아야 reader 가 끝나므로 종료 감시는 따로 한다
        let table = Arc::clone(&self.table);
        std::thread::spawn(move || {
            let code = child.wait().map(|s| s.exit_code()).unwrap_or(1);
            let session = table.lock().ok().and_then(|mut t| t.sessions.remove(&id));
            drop(session);
            let _ = reading.join();
            let _ = channel.send(PtyEvent::Exit { code });
        });

        Ok(id)
    }

    /// 이 터미널의 셸이 지금 있는 폴더
    pub fn cwd_session(&self, id: u32) -> Option<String> {
        let pid = self.table.lock().ok()?.sessions.get(&id)?.pid?;
        super::cwd::read_process_cwd(pid)
    }

    pub fn write_session(&self, id: u32, data: &str) -> Result<(), String> {
        let writer = {
            let table = self.table.lock().map_err(|e| e.to_string())?;
            let session = table.sessions.get(&id).ok_or("no session")?;
            Arc::clone(&session.writer)
        };
        let mut writer = writer.lock().map_err(|e| e.to_string())?;
        writer.write_all(data.as_bytes()).map_err(|e| e.to_string())?;
        writer.flush().map_err(|e| e.to_string())
    }

    pub fn resize_session(&self, id: u32, cols: u16, rows: u16) -> Result<(), String> {
        let table = self.table.lock().map_err(|e| e.to_string())?;
        let session = table.sessions.get(&id).ok_or("no session")?;
        session.master.resize(build_size(cols, rows)).map_err(|e| e.to_string())
    }

    pub fn kill_session(&self, id: u32) {
        if let Ok(mut table) = self.table.lock() {
            if let Some(session) = table.sessions.get_mut(&id) {
                let _ = session.killer.kill();
            }
        }
    }

    pub fn kill_all_sessions(&self) {
        if let Ok(mut table) = self.table.lock() {
            for session in table.sessions.values_mut() {
                let _ = session.killer.kill();
            }
        }
    }
}
