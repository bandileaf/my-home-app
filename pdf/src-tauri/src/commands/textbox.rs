use family_pdf_core::TextBox;
use serde::Serialize;
use std::sync::Arc;
use crate::sidecar::SidecarTextBox;
use crate::state::{AppState, AS};
use crate::meta_store;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TextBoxInfo {
    id: u32,
    page_index: usize,
    left_pt: f32,
    top_pt: f32,
    text: String,
    size_pt: f32,
    color: (u8, u8, u8),
}

impl From<&SidecarTextBox> for TextBoxInfo {
    fn from(b: &SidecarTextBox) -> Self {
        Self { id: b.id, page_index: b.page_index, left_pt: b.left_pt, top_pt: b.top_pt, text: b.text.clone(), size_pt: b.size_pt, color: b.color }
    }
}

pub fn may_have_text_boxes(bytes: &[u8]) -> bool {
    let contains = |needle: &[u8]| bytes.windows(needle.len()).any(|w| w == needle);
    contains(b"FreeText") || contains(b"ObjStm")
}

pub fn text_boxes_of(state: &AppState, path: &str) -> Vec<TextBox> {
    meta_store::read(state, std::path::Path::new(path))
        .text_boxes
        .iter()
        .map(|b| TextBox { id: b.id, page_index: b.page_index, left_pt: b.left_pt, top_pt: b.top_pt, text: b.text.clone(), size_pt: b.size_pt, color: b.color })
        .collect()
}

pub fn load_text_font() -> Result<Vec<u8>, String> {
    let windir = std::env::var("WINDIR").unwrap_or_else(|_| "C:\\Windows".to_string());
    let fonts = std::path::Path::new(&windir).join("Fonts");
    for name in ["malgun.ttf", "segoeui.ttf", "arial.ttf"] {
        if let Ok(bytes) = std::fs::read(fonts.join(name)) {
            return Ok(bytes);
        }
    }
    Err("No font was found to draw text boxes with".to_string())
}

#[tauri::command]
pub async fn list_text_boxes(path: String, state: AS<'_>) -> Result<Vec<TextBoxInfo>, String> {
    let state = Arc::clone(state.inner());
    let data = meta_store::read(&state, std::path::Path::new(&path));
    Ok(data.text_boxes.iter().map(TextBoxInfo::from).collect())
}

#[tauri::command]
pub async fn add_text_box(
    path: String, page_index: usize, left_pt: f32, top_pt: f32, text: String, size_pt: f32, color: (u8, u8, u8), state: AS<'_>,
) -> Result<u32, String> {
    let state = Arc::clone(state.inner());
    let pdf_path = std::path::Path::new(&path);
    let mut data = meta_store::read(&state, pdf_path);
    let id = data.text_boxes.iter().map(|b| b.id).max().unwrap_or(0) + 1;
    data.text_boxes.push(SidecarTextBox { id, page_index, left_pt, top_pt, text, size_pt, color });
    meta_store::write(&state, pdf_path, &data).map_err(|e| e.to_string())?;
    state.log(&format!("add_text_box: 성공 path={} page_index={} id={}", path, page_index, id));
    Ok(id)
}

#[tauri::command]
pub async fn update_text_box(
    path: String, id: u32, text: String, size_pt: f32, color: (u8, u8, u8), left_pt: f32, top_pt: f32, state: AS<'_>,
) -> Result<(), String> {
    let state = Arc::clone(state.inner());
    let pdf_path = std::path::Path::new(&path);
    let mut data = meta_store::read(&state, pdf_path);
    let target = data.text_boxes.iter_mut().find(|b| b.id == id).ok_or("Text box not found")?;
    target.text = text;
    target.size_pt = size_pt;
    target.color = color;
    target.left_pt = left_pt;
    target.top_pt = top_pt;
    meta_store::write(&state, pdf_path, &data).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn delete_text_box(path: String, id: u32, state: AS<'_>) -> Result<(), String> {
    let state = Arc::clone(state.inner());
    let pdf_path = std::path::Path::new(&path);
    let mut data = meta_store::read(&state, pdf_path);
    data.text_boxes.retain(|b| b.id != id);
    meta_store::write(&state, pdf_path, &data).map_err(|e| e.to_string())?;
    state.log(&format!("delete_text_box: 성공 path={} id={}", path, id));
    Ok(())
}

