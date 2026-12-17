use serde::Serialize;
use std::path::PathBuf;

#[derive(Clone, Serialize)]
pub struct Profile {
    pub id: String,
    pub name: String,
    pub path: String,
    pub args: Vec<String>,
}

fn find_in_path(file: &str) -> Option<PathBuf> {
    let paths = std::env::var_os("PATH")?;
    std::env::split_paths(&paths)
        .map(|dir| dir.join(file))
        .find(|p| p.exists())
}

fn build_profile(id: &str, name: &str, path: PathBuf, args: &[&str]) -> Profile {
    Profile {
        id: id.into(),
        name: name.into(),
        path: path.to_string_lossy().into_owned(),
        args: args.iter().map(|a| a.to_string()).collect(),
    }
}

pub fn detect_profiles() -> Vec<Profile> {
    let mut found = Vec::new();
    if let Some(p) = find_in_path("pwsh.exe") {
        found.push(build_profile("pwsh", "PowerShell 7", p, &[]));
    }
    if let Some(p) = find_in_path("powershell.exe") {
        found.push(build_profile("powershell", "PowerShell", p, &[]));
    }
    if let Some(p) = find_in_path("cmd.exe") {
        found.push(build_profile("cmd", "명령 프롬프트", p, &[]));
    }
    found
}
