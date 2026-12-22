//! WebView2 / Win32 와 직접 맞닿는 창 동작: 클립보드 읽기 허용, 파일 드롭 전달, Alt+Space 시스템 메뉴 막기.

use tauri::{AppHandle, State};

/// 오른쪽 클릭 붙여넣기가 클립보드를 읽을 때 WebView2 가 묻는 "허용하시겠습니까" 창을 없앤다.
/// 클립보드 읽기 요청만 자동 허용하고, 다른 권한은 기본 동작(묻기)을 그대로 둔다.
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

// 창에 끌어다 놓은 파일의 경로를 화면에 알린다.
// wry 의 드롭 처리는 창을 만들 때 있던 자식 창에만 걸리는데, 이 앱은 창을 숨긴 채 만들어서 드롭이 막힌다.
// 그래서 브라우저 드롭(HTML5)을 쓰고, 화면이 postMessageWithAdditionalObjects 로 넘긴 파일 객체에서 경로를 꺼낸다.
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

// Alt+Space 는 Windows 가 창 시스템 메뉴(이전 크기로/이동/닫기...)를 여는 키다. 앱이 이 키를 쓰는 동안에는 그 메뉴를 막는다.
// 화면이 키 바인딩을 보고 켜고 끈다. 창 프로시저가 읽을 수 있도록 같은 플래그를 관리 상태(AltSpaceFlag)와 창 프로시저의 사용자 데이터가 함께 가진다
#[derive(Clone, Default)]
pub struct AltSpaceFlag(pub std::sync::Arc<std::sync::atomic::AtomicBool>);

#[tauri::command]
pub fn set_alt_space_captured(on: bool, flag: State<'_, AltSpaceFlag>) {
    flag.0.store(on, std::sync::atomic::Ordering::Relaxed);
}

#[cfg(windows)]
pub fn block_system_menu_key(window: &tauri::WebviewWindow, app: AppHandle, flag: AltSpaceFlag) {
    // 창 프로시저로 넘기는 데이터: 화면에 알릴 핸들(WebView2 는 Alt+Space 키 입력을 화면에 주지 않고 Windows 가 시스템 메뉴로 처리한다)과 켜짐 플래그
    struct AltSpaceHook { app: AppHandle, flag: AltSpaceFlag }
    use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
    use windows_sys::Win32::UI::Shell::{DefSubclassProc, SetWindowSubclass};
    const WM_SYSCOMMAND: u32 = 0x0112;
    const SC_KEYMENU: usize = 0xF100;

    unsafe extern "system" fn proc(hwnd: HWND, msg: u32, wparam: WPARAM, lparam: LPARAM, _id: usize, data: usize) -> LRESULT {
        // 키보드로 연 시스템 메뉴(SC_KEYMENU)이고 lParam 이 공백(' ')이면 Alt+Space
        if msg == WM_SYSCOMMAND && (wparam & 0xFFF0) == SC_KEYMENU && lparam == 0x20
            && (*(data as *const AltSpaceHook)).flag.0.load(std::sync::atomic::Ordering::Relaxed) {
            use tauri::Emitter;
            let _ = (*(data as *const AltSpaceHook)).app.emit("alt-space", ());
            return 0;
        }
        DefSubclassProc(hwnd, msg, wparam, lparam)
    }

    if let Ok(hwnd) = window.hwnd() {
        // 창이 사는 동안 계속 쓰이므로 돌려받지 않고 둔다 (창마다 하나)
        let hook = Box::into_raw(Box::new(AltSpaceHook { app, flag })) as usize;
        unsafe { SetWindowSubclass(hwnd.0 as HWND, Some(proc), 1, hook); }
    }
}
#[cfg(not(windows))]
pub fn block_system_menu_key(_window: &tauri::WebviewWindow, _app: AppHandle, _flag: AltSpaceFlag) {}
