#[cfg(windows)]
pub fn is_elevated() -> bool {
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
    use windows_sys::Win32::Security::{GetTokenInformation, TokenElevation, TOKEN_ELEVATION, TOKEN_QUERY};
    use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};
    unsafe {
        let mut token: HANDLE = std::ptr::null_mut();
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) == 0 {
            return false;
        }
        let mut info = TOKEN_ELEVATION { TokenIsElevated: 0 };
        let mut size = 0u32;
        let ok = GetTokenInformation(
            token,
            TokenElevation,
            &mut info as *mut _ as *mut _,
            std::mem::size_of::<TOKEN_ELEVATION>() as u32,
            &mut size,
        );
        CloseHandle(token);
        ok != 0 && info.TokenIsElevated != 0
    }
}

#[cfg(windows)]
pub fn launch_elevated(profile_id: &str) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::UI::Shell::ShellExecuteW;
    use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
    // 명령줄에 그대로 들어가므로 id 로 쓸 수 있는 문자만 허용한다
    if profile_id.is_empty() || !profile_id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return Err(format!("invalid profile id: {}", profile_id));
    }
    let wide = |s: &std::ffi::OsStr| s.encode_wide().chain(Some(0)).collect::<Vec<u16>>();
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let file = wide(exe.as_os_str());
    let verb = wide(std::ffi::OsStr::new("runas"));
    let params = wide(std::ffi::OsStr::new(&format!("--profile {}", profile_id)));
    let result = unsafe {
        ShellExecuteW(std::ptr::null_mut(), verb.as_ptr(), file.as_ptr(), params.as_ptr(), std::ptr::null(), SW_SHOWNORMAL)
    };
    if result as isize > 32 {
        Ok(())
    } else {
        Err("관리자 권한으로 열지 못했습니다 (취소되었을 수 있습니다)".into())
    }
}

// 이 앱을 새 독립 프로세스로 띄운다 (권한은 지금 프로세스를 따른다). 셸이 띄우므로 부모의 핸들(PTY 파이프 등)을 물려받지 않고 부모가 끝나도 계속 실행된다
#[cfg(windows)]
pub fn launch_detached(args: &[String]) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::UI::Shell::ShellExecuteW;
    use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
    let wide = |s: &std::ffi::OsStr| s.encode_wide().chain(Some(0)).collect::<Vec<u16>>();
    // 인수마다 따옴표로 감싼다. 끝의 역슬래시는 닫는 따옴표를 가리지 않게 두 배로 쓴다
    let quote = |a: &str| -> Result<String, String> {
        if a.contains('"') || a.contains('\0') { return Err(format!("열 수 없는 인수입니다: {}", a)); }
        let tail = a.len() - a.trim_end_matches('\\').len();
        Ok(format!("\"{}{}\"", a, "\\".repeat(tail)))
    };
    let quoted: Result<Vec<String>, String> = args.iter().map(|a| quote(a)).collect();
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let file = wide(exe.as_os_str());
    let verb = wide(std::ffi::OsStr::new("open"));
    let params = wide(std::ffi::OsStr::new(&quoted?.join(" ")));
    let result = unsafe {
        ShellExecuteW(std::ptr::null_mut(), verb.as_ptr(), file.as_ptr(), params.as_ptr(), std::ptr::null(), SW_SHOWNORMAL)
    };
    if result as isize > 32 { Ok(()) } else { Err("새 창을 열지 못했습니다".into()) }
}

#[cfg(not(windows))]
pub fn launch_detached(_args: &[String]) -> Result<(), String> {
    Err("unsupported platform".into())
}

#[cfg(not(windows))]
pub fn is_elevated() -> bool {
    false
}

#[cfg(not(windows))]
pub fn launch_elevated(_profile_id: &str) -> Result<(), String> {
    Err("unsupported platform".into())
}
