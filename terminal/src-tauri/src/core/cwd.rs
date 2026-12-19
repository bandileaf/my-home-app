// 다른 프로세스의 현재 폴더 읽기 (명령 팔레트가 '지금 터미널이 있는 폴더'를 알기 위해 쓴다)

#[cfg(windows)]
pub fn read_process_cwd(pid: u32) -> Option<String> {
    use std::ffi::c_void;
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
    use windows_sys::Win32::System::Diagnostics::Debug::ReadProcessMemory;
    use windows_sys::Win32::System::Threading::{OpenProcess, PROCESS_QUERY_INFORMATION, PROCESS_VM_READ};

    #[repr(C)]
    struct BasicInfo {
        exit_status: isize,
        peb: usize,
        affinity: usize,
        priority: isize,
        pid: usize,
        parent: usize,
    }
    #[link(name = "ntdll")]
    extern "system" {
        fn NtQueryInformationProcess(h: HANDLE, class: u32, info: *mut c_void, len: u32, ret: *mut u32) -> i32;
    }

    fn read<T: Copy + Default>(h: HANDLE, addr: usize) -> Option<T> {
        let mut out = T::default();
        let mut got = 0usize;
        let ok = unsafe { ReadProcessMemory(h, addr as *const c_void, &mut out as *mut T as *mut c_void, std::mem::size_of::<T>(), &mut got) };
        (ok != 0 && got == std::mem::size_of::<T>()).then_some(out)
    }

    if cfg!(not(target_pointer_width = "64")) { return None; }
    unsafe {
        let h = OpenProcess(PROCESS_QUERY_INFORMATION | PROCESS_VM_READ, 0, pid);
        if h.is_null() { return None; }
        let result = (|| {
            let mut info = BasicInfo { exit_status: 0, peb: 0, affinity: 0, priority: 0, pid: 0, parent: 0 };
            let mut ret = 0u32;
            let status = NtQueryInformationProcess(h, 0, &mut info as *mut BasicInfo as *mut c_void, std::mem::size_of::<BasicInfo>() as u32, &mut ret);
            if status < 0 || info.peb == 0 { return None; }
            let params: usize = read(h, info.peb + 0x20)?;
            // RTL_USER_PROCESS_PARAMETERS.CurrentDirectory.DosPath (UNICODE_STRING) 은 0x38
            let length: u16 = read(h, params + 0x38)?;
            let buffer: usize = read(h, params + 0x40)?;
            if length == 0 || buffer == 0 || length > 1024 { return None; }
            let mut text = vec![0u16; (length / 2) as usize];
            let mut got = 0usize;
            let ok = ReadProcessMemory(h, buffer as *const c_void, text.as_mut_ptr() as *mut c_void, length as usize, &mut got);
            if ok == 0 { return None; }
            let mut path = String::from_utf16_lossy(&text);
            while path.len() > 3 && (path.ends_with('\\') || path.ends_with('/')) { path.pop(); }
            Some(path)
        })();
        CloseHandle(h);
        result
    }
}

#[cfg(not(windows))]
pub fn read_process_cwd(_pid: u32) -> Option<String> { None }
