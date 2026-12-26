use super::profiles::{self, Profile};
use serde_json::Value;
use std::path::{Path, PathBuf};

pub struct Launch {
    pub path: String,
    pub args: Vec<String>,
    pub cwd: Option<PathBuf>,
    pub env: Vec<(String, String)>,
}

fn expand_env(text: &str) -> String {
    let parts: Vec<&str> = text.split('%').collect();
    let mut out = String::from(parts[0]);
    let mut i = 1;
    while i < parts.len() {
        let value = if i + 1 < parts.len() { std::env::var(parts[i]).ok() } else { None };
        match value {
            Some(v) => {
                out.push_str(&v);
                out.push_str(parts[i + 1]);
                i += 2;
            }
            None => {
                out.push('%');
                out.push_str(parts[i]);
                i += 1;
            }
        }
    }
    out
}

fn split_words(text: &str) -> Vec<String> {
    let mut words = Vec::new();
    let mut current = String::new();
    let (mut quoted, mut started) = (false, false);
    for c in text.chars() {
        match c {
            '"' => {
                quoted = !quoted;
                started = true;
            }
            c if c.is_whitespace() && !quoted => {
                if started {
                    words.push(std::mem::take(&mut current));
                    started = false;
                }
            }
            c => {
                current.push(c);
                started = true;
            }
        }
    }
    if started {
        words.push(current);
    }
    words
}

pub fn parse_commandline(line: &str) -> Result<(String, Vec<String>), String> {
    let expanded = expand_env(line.trim());
    let mut words = split_words(&expanded);
    if words.is_empty() {
        return Err("명령줄이 비어 있습니다".into());
    }
    if !expanded.starts_with('"') {
        for n in 2..=words.len() {
            let joined = words[..n].join(" ");
            if !Path::new(&words[0]).is_file() && Path::new(&joined).is_file() {
                words.splice(..n, [joined]);
                break;
            }
        }
    }
    let program = words.remove(0);
    let lower = program.to_lowercase();
    if lower.ends_with(".bat") || lower.ends_with(".cmd") {
        let mut args = vec!["/c".to_string(), program];
        args.extend(words);
        return Ok(("cmd.exe".into(), args));
    }
    Ok((program, words))
}

pub fn spawn_program(commandline: &str, target: &str) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    let (program, mut args) = parse_commandline(commandline)?;
    let mut placed = false;
    for arg in args.iter_mut() {
        if arg.contains("%1") {
            *arg = arg.replace("%1", target);
            placed = true;
        }
    }
    if !placed {
        args.push(target.to_string());
    }
    std::process::Command::new(&program)
        .args(&args)
        .creation_flags(0x0800_0000)
        .spawn()
        .map(|_| ())
        .map_err(|e| format!("{}: {}", program, e))
}

fn parse_arguments(text: &str) -> Vec<String> {
    split_words(&expand_env(text.trim()))
}

fn read_text<'a>(profile: &'a Value, key: &str) -> Option<&'a str> {
    profile.get(key)?.as_str().filter(|s| !s.is_empty())
}

pub fn resolve_launch(settings: &Value, profile_id: &str) -> Result<Launch, String> {
    let null = Value::Null;
    let own = settings.get("profiles").and_then(|p| p.get(profile_id)).unwrap_or(&null);

    let detected: Option<Profile> = profiles::detect_profiles().into_iter().find(|p| p.id == profile_id);
    let (path, args) = match detected {
        Some(p) => (p.path, p.args),
        None if own.get("custom").and_then(Value::as_bool) == Some(true) => {
            let (program, mut args) = parse_commandline(read_text(own, "commandline").unwrap_or(""))?;
            args.extend(parse_arguments(read_text(own, "arguments").unwrap_or("")));
            (program, args)
        }
        None => return Err(format!("unknown profile: {}", profile_id)),
    };

    let inherit = own.get("inheritCwd").and_then(Value::as_bool).unwrap_or(false);
    let cwd = if inherit {
        std::env::current_dir().ok()
    } else {
        read_text(own, "cwd").map(|p| PathBuf::from(expand_env(p)))
    };

    let mut env = vec![(
        "TERM".to_string(),
        read_text(own, "term").unwrap_or("xterm-256color").to_string(),
    )];
    if let Some(map) = own.get("env").and_then(Value::as_object) {
        for (key, value) in map {
            if let Some(text) = value.as_str() {
                env.push((key.clone(), expand_env(text)));
            }
        }
    }
    Ok(Launch { path, args, cwd, env })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_arguments_and_quotes() {
        let (program, args) = parse_commandline(r#"cmd /k "C:\my dir\a b" x"#).unwrap();
        assert_eq!(program, "cmd");
        assert_eq!(args, ["/k", r"C:\my dir\a b", "x"]);
    }

    #[test]
    fn parses_separate_arguments() {
        assert_eq!(parse_arguments(r#"rudi109@mini -p 22 "a b""#), ["rudi109@mini", "-p", "22", "a b"]);
        assert!(parse_arguments("  ").is_empty());
    }

    #[test]
    fn appends_arguments_after_commandline() {
        let settings = serde_json::json!({ "profiles": { "p": { "custom": true, "commandline": "ssh -v", "arguments": "rudi109@mini -p 22" } } });
        let launch = resolve_launch(&settings, "p").unwrap();
        assert_eq!(launch.path, "ssh");
        assert_eq!(launch.args, ["-v", "rudi109@mini", "-p", "22"]);
    }

    #[test]
    fn wraps_batch_files() {
        let (program, args) = parse_commandline(r"C:\x\run.bat one").unwrap();
        assert_eq!(program, "cmd.exe");
        assert_eq!(args, ["/c", r"C:\x\run.bat", "one"]);
    }

    #[test]
    fn expands_known_variables_only() {
        let root = std::env::var("SystemRoot").unwrap();
        assert_eq!(expand_env(r"%SystemRoot%\a"), format!(r"{}\a", root));
        assert_eq!(expand_env("100% %NO_SUCH_VAR_123%"), "100% %NO_SUCH_VAR_123%");
    }

    #[test]
    fn finds_unquoted_path_with_spaces() {
        let dir = std::env::temp_dir().join("family terminal test");
        std::fs::create_dir_all(&dir).unwrap();
        let exe = dir.join("tool.exe");
        std::fs::write(&exe, b"").unwrap();
        let (program, args) = parse_commandline(&format!("{} -v", exe.display())).unwrap();
        std::fs::remove_dir_all(&dir).unwrap();
        assert_eq!(program, exe.to_string_lossy());
        assert_eq!(args, ["-v"]);
    }

    #[test]
    fn rejects_unknown_profile() {
        assert!(resolve_launch(&Value::Null, "nope").is_err());
    }
}
