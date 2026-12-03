// 셸에 열기/인쇄를 위임하는 대신(기본 연결 프로그램이 브라우저인 PC도 많고,
// 그런 경우 "인쇄" 쉘 동작 자체가 등록돼 있지 않은 경우가 흔해서 — print_pdf의
// "open으로 대체" 로그 참고), 우리가 직접 Windows 프린터 API(GDI)로 렌더링한
// 페이지를 보낸다. 어떤 PDF 연결 프로그램이 깔려 있는지와 무관하게 항상 동작한다.
use family_pdf_core::Document;
use windows::core::PCWSTR;
use windows::Win32::Foundation::{GlobalFree, HWND};
use windows::Win32::Graphics::Gdi::{
    BITMAPINFO, BITMAPINFOHEADER, BI_RGB, DIB_RGB_COLORS, DeleteDC, GetDeviceCaps, HALFTONE, HORZRES, SRCCOPY,
    SetStretchBltMode, StretchDIBits, VERTRES,
};
use windows::Win32::Storage::Xps::{AbortDoc, DOCINFOW, EndDoc, EndPage, StartDocW, StartPage};
use windows::Win32::UI::Controls::Dialogs::{PD_NOPAGENUMS, PD_RETURNDC, PD_USEDEVMODECOPIESANDCOLLATE, PRINTDLGW, PrintDlgW};

// 화면 dpi보다 높여서 인쇄 품질을 확보한다 — 그래도 StretchDIBits가 실제
// 프린터 해상도까지 한 번 더 늘려 그린다(HALFTONE 모드로 품질 보정).
const PRINT_DPI: f32 = 300.0;

pub fn print_document(owner: HWND, doc: &Document, page_count: usize, doc_name: &str) -> Result<(), String> {
    let mut pd = PRINTDLGW { lStructSize: std::mem::size_of::<PRINTDLGW>() as u32, hwndOwner: owner, ..Default::default() };
    pd.Flags = PD_RETURNDC | PD_NOPAGENUMS | PD_USEDEVMODECOPIESANDCOLLATE;

    let accepted = unsafe { PrintDlgW(&mut pd) };
    // PrintDlgW가 할당해 준 DEVMODE/DEVNAMES 핸들은 다 쓰고 나면 우리가 해제해야 한다.
    unsafe {
        if !pd.hDevMode.is_invalid() { let _ = GlobalFree(Some(pd.hDevMode)); }
        if !pd.hDevNames.is_invalid() { let _ = GlobalFree(Some(pd.hDevNames)); }
    }
    if !accepted.as_bool() {
        // 에러 코드가 0이면 그냥 사용자가 취소한 것 — 조용히 끝낸다.
        let err = unsafe { windows::Win32::UI::Controls::Dialogs::CommDlgExtendedError() };
        return if err.0 == 0 { Ok(()) } else { Err(format!("Print dialog error: {}", err.0)) };
    }

    let hdc = pd.hDC;
    if hdc.is_invalid() {
        return Err("Print dialog did not return a printer device context".to_string());
    }

    let result = print_pages(hdc, doc, page_count, doc_name);
    if result.is_err() {
        unsafe { AbortDoc(hdc) };
    }
    unsafe { let _ = DeleteDC(hdc); };
    result
}

fn print_pages(hdc: windows::Win32::Graphics::Gdi::HDC, doc: &Document, page_count: usize, doc_name: &str) -> Result<(), String> {
    let printable_w = unsafe { GetDeviceCaps(Some(hdc), HORZRES) } as f32;
    let printable_h = unsafe { GetDeviceCaps(Some(hdc), VERTRES) } as f32;
    if printable_w <= 0.0 || printable_h <= 0.0 {
        return Err("Printer reported an empty printable area".to_string());
    }

    let doc_name_wide: Vec<u16> = doc_name.encode_utf16().chain(std::iter::once(0)).collect();
    let di = DOCINFOW {
        cbSize: std::mem::size_of::<DOCINFOW>() as i32,
        lpszDocName: PCWSTR(doc_name_wide.as_ptr()),
        lpszOutput: PCWSTR::null(),
        lpszDatatype: PCWSTR::null(),
        fwType: 0,
    };
    if unsafe { StartDocW(hdc, &di) } <= 0 {
        return Err("StartDoc failed".to_string());
    }

    unsafe { SetStretchBltMode(hdc, HALFTONE) };

    for page_index in 0..page_count {
        let page_size = doc.page_size(page_index).map_err(|e| e.to_string())?;
        let (src_w, src_h, rgba) = doc.render_page_rgba(page_index, PRINT_DPI, 0).map_err(|e| e.to_string())?;
        if src_w == 0 || src_h == 0 {
            continue;
        }

        // GDI의 32bpp BI_RGB DIB는 픽셀당 B,G,R,X 순서를 기대한다 — pdfium이 주는
        // R,G,B,A 순서에서 R/B만 맞바꾼다(알파는 인쇄에 쓰지 않음).
        let mut bgra = rgba;
        for px in bgra.chunks_exact_mut(4) {
            px.swap(0, 2);
        }

        let scale = (printable_w / page_size.width).min(printable_h / page_size.height);
        let dest_w = (page_size.width * scale).round() as i32;
        let dest_h = (page_size.height * scale).round() as i32;
        let dest_x = ((printable_w - dest_w as f32) / 2.0).round() as i32;
        let dest_y = ((printable_h - dest_h as f32) / 2.0).round() as i32;

        let bmi = BITMAPINFO {
            bmiHeader: BITMAPINFOHEADER {
                biSize: std::mem::size_of::<BITMAPINFOHEADER>() as u32,
                biWidth: src_w as i32,
                biHeight: -(src_h as i32), // 음수 = top-down(위에서 아래로) 행 순서
                biPlanes: 1,
                biBitCount: 32,
                biCompression: BI_RGB.0 as u32,
                ..Default::default()
            },
            ..Default::default()
        };

        if unsafe { StartPage(hdc) } <= 0 {
            return Err("StartPage failed".to_string());
        }
        unsafe {
            StretchDIBits(
                hdc, dest_x, dest_y, dest_w, dest_h,
                0, 0, src_w as i32, src_h as i32,
                Some(bgra.as_ptr() as *const core::ffi::c_void),
                &bmi, DIB_RGB_COLORS, SRCCOPY,
            );
        }
        if unsafe { EndPage(hdc) } <= 0 {
            return Err("EndPage failed".to_string());
        }
    }

    if unsafe { EndDoc(hdc) } <= 0 {
        return Err("EndDoc failed".to_string());
    }
    Ok(())
}
