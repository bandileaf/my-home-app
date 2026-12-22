//! 이미지 파일을 화면(WebView)이 바로 쓸 수 있는 data URL 로 읽는다. 마크다운 문서 옆 이미지와 프로필 아이콘이 같이 쓴다.

use base64::{engine::general_purpose::STANDARD, Engine};
use std::path::Path;

pub fn image_data_url(file: &Path, max_bytes: u64) -> Result<String, String> {
    let ext = file.extension().map(|e| e.to_string_lossy().to_lowercase()).unwrap_or_default();
    let mime = match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "bmp" => "image/bmp",
        "ico" => "image/x-icon",
        "svg" => "image/svg+xml",
        _ => return Err("지원하지 않는 이미지 형식".into()),
    };
    let size = std::fs::metadata(file).map_err(|e| e.to_string())?.len();
    if size > max_bytes {
        return Err(format!("이미지가 {}MB 를 넘습니다", max_bytes / (1024 * 1024)));
    }
    let bytes = std::fs::read(file).map_err(|e| e.to_string())?;
    Ok(format!("data:{};base64,{}", mime, STANDARD.encode(bytes)))
}
