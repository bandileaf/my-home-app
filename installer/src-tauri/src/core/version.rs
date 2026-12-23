use semver::Version;

/// "v0.0.48", "bulletin-v0.1.1", "0.1.0" 모두 처리한다.
pub fn parse_version(text: &str) -> Option<Version> {
    let chars: Vec<(usize, char)> = text.char_indices().collect();
    for (n, (i, c)) in chars.iter().enumerate() {
        if !c.is_ascii_digit() { continue; }
        let prev_ok = n == 0 || matches!(chars[n - 1].1, 'v' | 'V');
        if !prev_ok { continue; }
        if let Ok(v) = Version::parse(text[*i..].trim()) {
            return Some(v);
        }
    }
    None
}

/// 기록한 태그보다 최신 태그가 새것인지. 기록이 없으면(알 수 없음 = 0.0.0) 항상 새것이다.
/// 둘 다 숫자 버전으로 읽히면 크기를 비교하고, 아니면 이름이 다르기만 하면 새것으로 본다.
pub fn is_newer_tag(recorded: Option<&str>, latest: &str) -> bool {
    let Some(rec) = recorded else { return true };
    match (parse_version(rec), parse_version(latest)) {
        (Some(r), Some(l)) => l > r,
        _ => rec != latest,
    }
}

/// 화면에 보여줄 태그: 숫자 버전이 있으면 "v0.0.1", 없으면 태그 그대로.
pub fn show_tag(tag: &str) -> String {
    parse_version(tag).map(|v| format!("v{}", v)).unwrap_or_else(|| tag.to_string())
}
