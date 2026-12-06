use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

// The AI panel's Keep/Outline data, stored next to the PDF instead of inside
// it when readonly_file is true (see session.rs) — so the original file's
// bytes are never touched by these two features, avoiding pdfium's
// full-re-encode Save entirely for them.
#[derive(Default, Serialize, Deserialize)]
pub struct SidecarData {
    #[serde(default)]
    pub chat_history: Option<String>,
    #[serde(default)]
    pub custom_outline: Option<String>,
}

// Appends .meta to the whole file name, including its own .pdf extension
// ("Merge Sort.pdf" -> "Merge Sort.pdf.meta") rather than trying to swap the
// extension out — this app's real-world PDF file names are irregular enough
// (unbalanced parentheses, etc.) that "find the extension and replace it"
// isn't reliably parseable, while appending is unambiguous.
fn path_for(pdf_path: &Path) -> PathBuf {
    let mut s = pdf_path.as_os_str().to_owned();
    s.push(".meta");
    PathBuf::from(s)
}

// Missing file or unparsable content both just mean "nothing kept yet" --
// this is user-visible app data, not something worth hard-failing a read over.
pub fn read(pdf_path: &Path) -> SidecarData {
    std::fs::read_to_string(path_for(pdf_path))
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default()
}

pub fn write(pdf_path: &Path, data: &SidecarData) -> std::io::Result<()> {
    let json = serde_json::to_string_pretty(data).map_err(std::io::Error::other)?;
    std::fs::write(path_for(pdf_path), json)
}
