
use encoding_rs::{Encoding, BIG5, EUC_KR, GBK, SHIFT_JIS, UTF_16BE, UTF_16LE, UTF_8, WINDOWS_1252};
use serde::Serialize;
use std::path::Path;

const MAX_TEXT: u64 = 200 * 1024 * 1024;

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
    eol: &'static str,
    bom: bool,
}

pub fn read(path: &str, forced: Option<&str>) -> Result<Vec<u8>, String> {
    let file = Path::new(path);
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

pub fn decode_text(bytes: &[u8]) -> Result<String, String> {
    decode(bytes, None).map(|(text, _, _)| text)
}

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

pub fn write(path: &str, text: &[u8], encoding: &str, eol: &str, bom: bool) -> Result<(), String> {
    let text = std::str::from_utf8(text).map_err(|_| "화면의 글을 읽지 못했습니다")?;
    let body = if text.contains("\r\n") { text.replace("\r\n", "\n") } else { text.to_string() };
    let body = if eol == "crlf" { body.replace('\n', "\r\n") } else { body };
    let mut out: Vec<u8> = Vec::with_capacity(body.len() + 3);
    match encoding {
        "utf-8" => {
            if bom { out.extend_from_slice(&[0xEF, 0xBB, 0xBF]); }
            out.extend_from_slice(body.as_bytes());
        }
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
