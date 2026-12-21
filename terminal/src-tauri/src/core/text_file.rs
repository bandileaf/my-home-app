//! 텍스트·JSON 편집: 읽기(인코딩·줄 끝·BOM 판별)와 저장.
//! 화면에는 UTF-8 로 바꾼 글, 줄 끝은 \n 으로 통일해 넘기고, 저장할 때 원래(또는 고른) 인코딩·줄 끝·BOM 으로 되돌린다.
//! 큰 파일(200MB 까지)을 JSON 문자열로 감싸 보내면 느리고 메모리를 많이 쓰므로, 읽기·쓰기 모두 바이트 그대로 주고받는다.
//! 변경 감시는 마크다운 열람과 같은 것(md_watch)을 쓴다.

use encoding_rs::{Encoding, BIG5, EUC_KR, GBK, SHIFT_JIS, UTF_16BE, UTF_16LE, UTF_8, WINDOWS_1252};
use serde::Serialize;
use std::path::Path;

const MAX_TEXT: u64 = 200 * 1024 * 1024;

pub fn is_editable(path: &Path) -> bool {
    matches!(
        path.extension().map(|e| e.to_string_lossy().to_lowercase()).as_deref(),
        Some("txt") | Some("json") | Some("jsonc") | Some("jsonl") | Some("ndjson") | Some("log")
    )
}

// 화면과 주고받는 인코딩 이름. cp949 는 encoding_rs 의 EUC-KR(= windows-949)이다
fn find_encoding(name: &str) -> Option<&'static Encoding> {
    match name {
        "utf-8" => Some(UTF_8),
        "utf-16le" => Some(UTF_16LE),
        "utf-16be" => Some(UTF_16BE),
        "cp949" => Some(EUC_KR),
        "shift_jis" => Some(SHIFT_JIS),
        "gbk" => Some(GBK),
        "big5" => Some(BIG5),
        "windows-1252" => Some(WINDOWS_1252),
        _ => None,
    }
}

#[derive(Serialize)]
struct Meta {
    encoding: String,
    /// "crlf" 또는 "lf"
    eol: &'static str,
    bom: bool,
}

/// 응답 바이트: [메타 JSON 길이(4바이트, 리틀엔디언)][메타 JSON][UTF-8 본문]
pub fn read(path: &str, forced: Option<&str>) -> Result<Vec<u8>, String> {
    let file = Path::new(path);
    if !is_editable(file) {
        return Err("텍스트(.txt, .log)와 JSON(.json, .jsonc, .jsonl, .ndjson) 파일만 열 수 있습니다".into());
    }
    let size = std::fs::metadata(file).map_err(|e| e.to_string())?.len();
    if size > MAX_TEXT {
        return Err("파일이 200MB 를 넘습니다".into());
    }
    let bytes = std::fs::read(file).map_err(|e| e.to_string())?;
    let (text, encoding, bom) = decode(&bytes, forced)?;
    let crlf = text.matches("\r\n").count();
    let lf = text.matches('\n').count() - crlf;
    let body = if crlf > 0 { text.replace("\r\n", "\n") } else { text };
    let meta = serde_json::to_vec(&Meta { encoding, eol: if crlf > lf { "crlf" } else { "lf" }, bom }).map_err(|e| e.to_string())?;
    let mut out = Vec::with_capacity(4 + meta.len() + body.len());
    out.extend_from_slice(&(meta.len() as u32).to_le_bytes());
    out.extend_from_slice(&meta);
    out.extend_from_slice(body.as_bytes());
    Ok(out)
}

// 인코딩을 고르지 않았으면 BOM → 엄격한 UTF-8 → 엄격한 CP949 → Windows-1252(어떤 바이트든 읽힘) 순으로 판별한다
fn decode(bytes: &[u8], forced: Option<&str>) -> Result<(String, String, bool), String> {
    if let Some(name) = forced.filter(|n| !n.is_empty()) {
        let enc = find_encoding(name).ok_or("알 수 없는 인코딩입니다")?;
        let (text, _) = enc.decode_with_bom_removal(bytes);
        let bom = Encoding::for_bom(bytes).map(|(e, _)| e == enc).unwrap_or(false);
        return Ok((text.into_owned(), name.to_string(), bom));
    }
    if let Some((enc, skip)) = Encoding::for_bom(bytes) {
        let name = if enc == UTF_8 { "utf-8" } else if enc == UTF_16LE { "utf-16le" } else { "utf-16be" };
        let (text, _) = enc.decode_without_bom_handling(&bytes[skip..]);
        return Ok((text.into_owned(), name.into(), true));
    }
    if let Ok(text) = std::str::from_utf8(bytes) {
        return Ok((text.to_string(), "utf-8".into(), false));
    }
    if let Some(text) = EUC_KR.decode_without_bom_handling_and_without_replacement(bytes) {
        return Ok((text.into_owned(), "cp949".into(), false));
    }
    let (text, _) = WINDOWS_1252.decode_without_bom_handling(bytes);
    Ok((text.into_owned(), "windows-1252".into(), false))
}

/// 저장. 고른 인코딩으로 표현할 수 없는 글자가 있으면 "UNMAPPABLE" 로 시작하는 오류를 돌려주고 아무것도 쓰지 않는다
pub fn write(path: &str, text: &[u8], encoding: &str, eol: &str, bom: bool) -> Result<(), String> {
    if !is_editable(Path::new(path)) {
        return Err("텍스트(.txt, .log)와 JSON(.json, .jsonc, .jsonl, .ndjson) 파일만 저장할 수 있습니다".into());
    }
    let text = std::str::from_utf8(text).map_err(|_| "화면의 글을 읽지 못했습니다")?;
    let body = if text.contains("\r\n") { text.replace("\r\n", "\n") } else { text.to_string() };
    let body = if eol == "crlf" { body.replace('\n', "\r\n") } else { body };
    let mut out: Vec<u8> = Vec::with_capacity(body.len() + 3);
    match encoding {
        "utf-8" => {
            if bom { out.extend_from_slice(&[0xEF, 0xBB, 0xBF]); }
            out.extend_from_slice(body.as_bytes());
        }
        // encoding_rs 는 UTF-16 으로 쓰는 기능이 없어서 직접 만든다
        "utf-16le" | "utf-16be" => {
            let le = encoding == "utf-16le";
            if bom { out.extend_from_slice(if le { &[0xFF, 0xFE] } else { &[0xFE, 0xFF] }); }
            for unit in body.encode_utf16() {
                out.extend_from_slice(&if le { unit.to_le_bytes() } else { unit.to_be_bytes() });
            }
        }
        "ascii" => {
            let bad = body.chars().filter(|c| !c.is_ascii()).count();
            if bad > 0 { return Err(format!("UNMAPPABLE:{bad}")); }
            out.extend_from_slice(body.as_bytes());
        }
        other => {
            let enc = find_encoding(other).ok_or("알 수 없는 인코딩입니다")?;
            let (bytes, _, had_errors) = enc.encode(&body);
            if had_errors {
                let bad = body.chars().filter(|c| enc.encode(&c.to_string()).2).count();
                return Err(format!("UNMAPPABLE:{bad}"));
            }
            out.extend_from_slice(&bytes);
        }
    }
    std::fs::write(path, out).map_err(|e| e.to_string())
}
