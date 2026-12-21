//! 텍스트·JSON 편집: 읽기(줄 끝·BOM 정보 포함)와 저장.
//! 화면에는 줄 끝을 \n 으로 통일해 넘기고, 저장할 때 원래 줄 끝(CRLF/LF)과 BOM 을 되돌려 놓는다.
//! 변경 감시는 마크다운 열람과 같은 것(md_watch)을 쓴다.

use serde::Serialize;
use std::path::Path;

const MAX_TEXT: u64 = 20 * 1024 * 1024;

pub fn is_editable(path: &Path) -> bool {
    matches!(
        path.extension().map(|e| e.to_string_lossy().to_lowercase()).as_deref(),
        Some("txt") | Some("json") | Some("jsonc") | Some("log")
    )
}

#[derive(Serialize)]
pub struct TextFile {
    pub text: String,
    /// "crlf" 또는 "lf"
    pub eol: &'static str,
    pub bom: bool,
}

pub fn read(path: &str) -> Result<TextFile, String> {
    let file = Path::new(path);
    if !is_editable(file) {
        return Err("텍스트(.txt, .log)와 JSON(.json, .jsonc) 파일만 열 수 있습니다".into());
    }
    let size = std::fs::metadata(file).map_err(|e| e.to_string())?.len();
    if size > MAX_TEXT {
        return Err("파일이 20MB 를 넘습니다".into());
    }
    let bytes = std::fs::read(file).map_err(|e| e.to_string())?;
    let (bom, body) = match bytes.strip_prefix(&[0xEF, 0xBB, 0xBF]) {
        Some(rest) => (true, rest),
        None => (false, &bytes[..]),
    };
    let text = std::str::from_utf8(body).map_err(|_| "UTF-8 이 아닌 파일은 열 수 없습니다")?;
    let crlf = text.matches("\r\n").count();
    let lf = text.matches('\n').count() - crlf;
    Ok(TextFile {
        text: text.replace("\r\n", "\n"),
        eol: if crlf > lf { "crlf" } else { "lf" },
        bom,
    })
}

pub fn write(path: &str, text: &str, eol: &str, bom: bool) -> Result<(), String> {
    if !is_editable(Path::new(path)) {
        return Err("텍스트(.txt, .log)와 JSON(.json, .jsonc) 파일만 저장할 수 있습니다".into());
    }
    let body = text.replace("\r\n", "\n");
    let body = if eol == "crlf" { body.replace('\n', "\r\n") } else { body };
    let mut bytes = Vec::with_capacity(body.len() + 3);
    if bom {
        bytes.extend_from_slice(&[0xEF, 0xBB, 0xBF]);
    }
    bytes.extend_from_slice(body.as_bytes());
    std::fs::write(path, bytes).map_err(|e| e.to_string())
}
