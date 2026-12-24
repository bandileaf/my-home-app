#[cfg(windows)]
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
#[cfg(windows)]
use windows::Win32::UI::Shell::DefSubclassProc;
use std::sync::Arc;
use tauri::{Emitter, Manager};
use crate::state::AppState;

// Receiver path for testing the scenario where an external Notepad++/SciTE-style
// program sends SCI_SETTEXT (2181) straight over SendMessage at a Scintilla
// control. SCI_SETTEXT is normally an in-process message, so its lParam pointer
// is only valid in the sending process's address space — if the sender is a
// separate exe, that pointer can be invalid in our process, and CStr::from_ptr
// may simply crash (which is itself the diagnostic: "a separate process can't use this").
#[cfg(windows)]
pub const SCI_SETTEXT: u32 = 2181;

#[cfg(windows)]
pub const EXTERNAL_OPEN_SUBCLASS_ID: usize = 1;

#[cfg(windows)]
pub unsafe extern "system" fn external_open_subclass_proc(
    hwnd: HWND,
    umsg: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    _uidsubclass: usize,
    dwrefdata: usize,
) -> LRESULT {
    if umsg == SCI_SETTEXT {
        let app = unsafe { &*(dwrefdata as *const tauri::AppHandle) };
        let text = unsafe { std::ffi::CStr::from_ptr(lparam.0 as *const i8) }.to_string_lossy().into_owned();
        if let Some(state) = app.try_state::<Arc<AppState>>() {
            let preview: String = text.chars().take(200).collect();
            state.log(&format!("sci_settext 수신: len={} preview={:?}", text.len(), preview));
        }
        if text.to_lowercase().ends_with(".pdf") {
            app.emit("menu-open-path", text).ok();
        }
        return LRESULT(0);
    }
    unsafe { DefSubclassProc(hwnd, umsg, wparam, lparam) }
}

pub fn pick_pdf_args(args: &[String], cwd: &str) -> Vec<String> {
    args.iter()
        .filter(|a| a.to_lowercase().ends_with(".pdf"))
        .map(|a| {
            let p = std::path::Path::new(a);
            if p.is_absolute() { p.to_path_buf() } else { std::path::Path::new(cwd).join(p) }
        })
        .filter(|p| p.is_file())
        .map(|p| p.display().to_string())
        .collect()
}

pub fn is_detached(args: &[String]) -> bool {
    args.iter().any(|a| a == "--detached")
}

pub fn read_start_position(args: &[String]) -> Option<(i32, i32)> {
    let index = args.iter().position(|a| a == "--pos")?;
    let (x, y) = args.get(index + 1)?.split_once(',')?;
    Some((x.trim().parse().ok()?, y.trim().parse().ok()?))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn detached_flag_is_found() {
        assert!(is_detached(&args(&["--detached", "a.pdf"])));
        assert!(!is_detached(&args(&["a.pdf"])));
    }

    #[test]
    fn start_position_is_parsed() {
        assert_eq!(read_start_position(&args(&["--detached", "--pos", "120,-30"])), Some((120, -30)));
        assert_eq!(read_start_position(&args(&["--pos", "x,1"])), None);
        assert_eq!(read_start_position(&args(&["--pos"])), None);
        assert_eq!(read_start_position(&args(&["a.pdf"])), None);
    }
}
