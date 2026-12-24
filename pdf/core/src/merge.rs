use crate::document::{engine, CoreError};
use pdfium_render::prelude::*;
use std::path::Path;

pub fn merge_documents(inputs: &[(String, Option<String>)], output: &Path) -> Result<usize, CoreError> {
    let pdfium = engine();
    let mut merged = pdfium.create_new_pdf().map_err(|e| CoreError::Save(e.to_string()))?;
    for (path, password) in inputs {
        let bytes = std::fs::read(path).map_err(|e| CoreError::Open(format!("{}: {}", path, e)))?;
        let source = pdfium
            .load_pdf_from_byte_vec(bytes, password.as_deref())
            .map_err(|e| CoreError::Open(format!("{}: {}", path, e)))?;
        merged
            .pages_mut()
            .append(&source)
            .map_err(|e| CoreError::Save(format!("{}: {}", path, e)))?;
    }
    let page_count = merged.pages().len() as usize;
    merged.save_to_file(output).map_err(|e| CoreError::Save(e.to_string()))?;
    Ok(page_count)
}
