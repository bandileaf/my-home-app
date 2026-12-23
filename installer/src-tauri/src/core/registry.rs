use serde::Serialize;

#[derive(Clone, Serialize)]
pub struct AppDef {
    pub key: String,
    pub name: String,
    pub exe: String,
    pub color: String,
}

fn make_def(key: &str, name: &str, color: &str) -> AppDef {
    AppDef {
        key: key.to_string(),
        name: name.to_string(),
        exe: format!("family_{}.exe", key),
        color: color.to_string(),
    }
}

pub fn list_apps() -> Vec<AppDef> {
    vec![
        make_def("installer", "Installer", "#2dd4bf"),
        make_def("bulletin", "Bulletin", "#a78bfa"),
        make_def("media", "Media", "#60a5fa"),
        make_def("foldersize", "Folder size", "#fb923c"),
        make_def("pdf", "PDF", "#f87171"),
        make_def("terminal", "Terminal", "#4ade80"),
    ]
}

pub fn find_app(key: &str) -> Option<AppDef> {
    list_apps().into_iter().find(|a| a.key == key)
}

pub fn zip_name(key: &str) -> String {
    format!("family_{}.zip", key)
}
