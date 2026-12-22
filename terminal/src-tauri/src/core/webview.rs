
use tauri::{AppHandle, State};

#[cfg(windows)]
pub fn allow_clipboard_read(window: &tauri::WebviewWindow) {
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        COREWEBVIEW2_PERMISSION_KIND, COREWEBVIEW2_PERMISSION_KIND_CLIPBOARD_READ,
        COREWEBVIEW2_PERMISSION_STATE_ALLOW,
    };
    use webview2_com::PermissionRequestedEventHandler;
    let _ = window.with_webview(|webview| unsafe {
        let Ok(core) = webview.controller().CoreWebView2() else { return };
        let handler = PermissionRequestedEventHandler::create(Box::new(|_, args| {
            if let Some(args) = args {
                let mut kind = COREWEBVIEW2_PERMISSION_KIND::default();
                if args.PermissionKind(&mut kind).is_ok() && kind == COREWEBVIEW2_PERMISSION_KIND_CLIPBOARD_READ {
                    args.SetState(COREWEBVIEW2_PERMISSION_STATE_ALLOW)?;
                }
            }
            Ok(())
        }));
        let mut token = Default::default();
        let _ = core.add_PermissionRequested(&handler, &mut token);
    });
}
#[cfg(not(windows))]
pub fn allow_clipboard_read(_window: &tauri::WebviewWindow) {}

#[cfg(windows)]
pub fn forward_dropped_files(window: &tauri::WebviewWindow, app: AppHandle) {
    use tauri::Emitter;
    use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2File, ICoreWebView2WebMessageReceivedEventArgs2};
    use webview2_com::{take_pwstr, WebMessageReceivedEventHandler};
    use windows_core::{Interface, PWSTR};
    let _ = window.with_webview(move |webview| unsafe {
        let Ok(core) = webview.controller().CoreWebView2() else { return };
        let handler = WebMessageReceivedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else { return Ok(()) };
            let Ok(args2) = args.cast::<ICoreWebView2WebMessageReceivedEventArgs2>() else { return Ok(()) };
            let Ok(objects) = args2.AdditionalObjects() else { return Ok(()) };
            let mut count = 0u32;
            objects.Count(&mut count)?;
            let mut paths: Vec<String> = Vec::new();
            for i in 0..count {
                let Ok(object) = objects.GetValueAtIndex(i) else { continue };
                let Ok(file) = object.cast::<ICoreWebView2File>() else { continue };
                let mut path = PWSTR::null();
                if file.Path(&mut path).is_ok() {
                    paths.push(take_pwstr(path));
                }
            }
            if !paths.is_empty() {
                let _ = app.emit("files-dropped", paths);
            }
            Ok(())
        }));
        let mut token = Default::default();
        let _ = core.add_WebMessageReceived(&handler, &mut token);
    });
}
#[cfg(not(windows))]
pub fn forward_dropped_files(_window: &tauri::WebviewWindow, _app: AppHandle) {}

#[derive(Clone, Default)]
pub struct AltSpaceFlag(pub std::sync::Arc<std::sync::atomic::AtomicBool>);

#[tauri::command]
pub fn set_alt_space_captured(on: bool, flag: State<'_, AltSpaceFlag>) {
    flag.0.store(on, std::sync::atomic::Ordering::Relaxed);
}

#[cfg(windows)]
pub fn block_system_menu_key(window: &tauri::WebviewWindow, app: AppHandle, flag: AltSpaceFlag) {
    struct AltSpaceHook { app: AppHandle, flag: AltSpaceFlag }
    use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
    use windows_sys::Win32::UI::Shell::{DefSubclassProc, SetWindowSubclass};
    const WM_SYSCOMMAND: u32 = 0x0112;
    const SC_KEYMENU: usize = 0xF100;

    unsafe extern "system" fn proc(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM, _id: usize, data: usize) -> LRESULT {
        if msg == WM_SYSCOMMAND && (wparam & 0xFFF0) == SC_KEYMENU && lparam == 0x20
            && (*(data as *const AltSpaceHook)).flag.0.load(std::sync::atomic::Ordering::Relaxed) {
            use tauri::Emitter;
            let _ = (*(data as *const AltSpaceHook)).app.emit("alt-space", ());
            return 0;
        }
        DefSubclassProc(hwnd, msg, wparam, lparam)
    }

    if let Ok(hwnd) = window.hwnd() {
        let hook = Box::into_raw(Box::new(AltSpaceHook { app, flag })) as usize;
        unsafe { SetWindowSubclass(hwnd.0 as HWND, Some(proc), 1, hook); }
    }
}
#[cfg(not(windows))]
pub fn block_system_menu_key(_window: &tauri::WebviewWindow, _app: AppHandle, _flag: AltSpaceFlag) {}
