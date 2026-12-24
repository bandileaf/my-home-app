use crate::document::{engine, CoreError};
use std::path::Path;

pub fn extract_page(input: &str, password: Option<&str>, page_index: u16, output: &Path) -> Result<(), CoreError> {
    let pdfium = engine();
    let bytes = std::fs::read(input).map_err(|e| CoreError::Open(format!("{}: {}", input, e)))?;
    let source = pdfium
        .load_pdf_from_byte_vec(bytes, password)
        .map_err(|e| CoreError::Open(format!("{}: {}", input, e)))?;
    let mut target = pdfium.create_new_pdf().map_err(|e| CoreError::Save(e.to_string()))?;
    target
        .pages_mut()
        .copy_page_from_document(&source, page_index.into(), 0)
        .map_err(|e| CoreError::Save(e.to_string()))?;
    target.save_to_file(output).map_err(|e| CoreError::Save(e.to_string()))
}
