use crate::document::{engine, CoreError, Document};
use pdfium_render::prelude::*;
use std::ffi::{c_ulong, c_void};
use std::path::Path;

pub const META_ATTACHMENT_NAME: &str = "family_pdf_meta.json";

const SAVE_INCREMENTAL: FPDF_DWORD = 1;
const SAVE_REMOVE_SECURITY: FPDF_DWORD = 3;

#[repr(C)]
pub(crate) struct ByteSink {
    pub(crate) base: FPDF_FILEWRITE,
    pub(crate) bytes: Vec<u8>,
}

unsafe extern "C" fn write_sink_block(this: *mut FPDF_FILEWRITE, data: *const c_void, size: c_ulong) -> std::ffi::c_int {
    let sink = unsafe { &mut *(this as *mut ByteSink) };
    let block = unsafe { std::slice::from_raw_parts(data as *const u8, size as usize) };
    sink.bytes.extend_from_slice(block);
    1
}

pub(crate) fn new_sink() -> ByteSink {
    ByteSink { base: FPDF_FILEWRITE { version: 1, WriteBlock: Some(write_sink_block) }, bytes: Vec::new() }
}

fn read_attachment_name(bindings: &dyn PdfiumLibraryBindings, attachment: FPDF_ATTACHMENT) -> String {
    let bytes = unsafe { bindings.FPDFAttachment_GetName(attachment, std::ptr::null_mut(), 0) };
    if bytes < 2 {
        return String::new();
    }
    let mut buffer = vec![0u16; (bytes as usize).div_ceil(2)];
    unsafe { bindings.FPDFAttachment_GetName(attachment, buffer.as_mut_ptr(), bytes) };
    String::from_utf16_lossy(&buffer).trim_end_matches('\0').to_string()
}

pub(crate) fn write_unprotected_copy(source: &[u8], password: &str, dest: &Path) -> Result<(), CoreError> {
    let bindings = engine().bindings();
    let handle = unsafe { bindings.FPDF_LoadMemDocument64(source, Some(password)) };
    if handle.is_null() {
        return Err(CoreError::Save("could not reload the document to remove its password".to_string()));
    }
    let mut sink = new_sink();
    let saved = unsafe { bindings.FPDF_SaveAsCopy(handle, &mut sink.base as *mut FPDF_FILEWRITE, SAVE_REMOVE_SECURITY) };
    unsafe { bindings.FPDF_CloseDocument(handle) };
    if !bindings.is_true(saved) {
        return Err(CoreError::Save("pdfium could not write the document without its password".to_string()));
    }
    std::fs::write(dest, &sink.bytes).map_err(|e| CoreError::Save(e.to_string()))
}

pub fn embed_attachment(source: &[u8], password: Option<&str>, name: &str, content: &[u8]) -> Result<Vec<u8>, CoreError> {
    let bindings = engine().bindings();
    let handle = unsafe { bindings.FPDF_LoadMemDocument64(source, password) };
    if handle.is_null() {
        return Err(CoreError::Save("could not reload the document to embed data".to_string()));
    }
    let result = embed_into_handle(bindings, handle, source, name, content);
    unsafe { bindings.FPDF_CloseDocument(handle) };
    result
}

fn find_bytes(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack.windows(needle.len()).position(|w| w == needle)
}

fn rfind_bytes(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    haystack.windows(needle.len()).rposition(|w| w == needle)
}

fn repair_xref_stream(bytes: &mut Vec<u8>, source_len: usize) {
    let Some(startxref) = rfind_bytes(bytes, b"startxref") else { return };
    let digits: String = bytes[startxref + 9..]
        .iter()
        .skip_while(|b| b.is_ascii_whitespace())
        .take_while(|b| b.is_ascii_digit())
        .map(|&b| b as char)
        .collect();
    let Ok(offset) = digits.parse::<usize>() else { return };
    if offset < source_len || offset >= startxref || !bytes[offset].is_ascii_digit() {
        return;
    }
    let section = &bytes[offset..startxref];
    let (Some(dict_start), Some(stream_at), Some(end_stream)) =
        (find_bytes(section, b"<<"), find_bytes(section, b"stream"), rfind_bytes(section, b"endstream"))
    else {
        return;
    };
    let dict = &section[dict_start..stream_at.max(dict_start)];
    if find_bytes(dict, b"/W[").is_none() && find_bytes(dict, b"/W [").is_none() {
        return;
    }
    let needs_endobj = find_bytes(&section[end_stream + 9..], b"endobj").is_none();
    let needs_type = find_bytes(dict, b"/Type").is_none();
    if needs_endobj {
        let at = offset + end_stream + 9;
        bytes.splice(at..at, b"\r\nendobj".iter().copied());
    }
    if needs_type {
        let at = offset + dict_start + 2;
        bytes.splice(at..at, b"/Type/XRef".iter().copied());
    }
}

fn embed_into_handle(
    bindings: &dyn PdfiumLibraryBindings,
    handle: FPDF_DOCUMENT,
    source: &[u8],
    name: &str,
    content: &[u8],
) -> Result<Vec<u8>, CoreError> {
    let count = unsafe { bindings.FPDFDoc_GetAttachmentCount(handle) };
    for index in (0..count).rev() {
        let attachment = unsafe { bindings.FPDFDoc_GetAttachment(handle, index) };
        if !attachment.is_null() && read_attachment_name(bindings, attachment) == name {
            unsafe { bindings.FPDFDoc_DeleteAttachment(handle, index) };
        }
    }
    let attachment = unsafe { bindings.FPDFDoc_AddAttachment_str(handle, name) };
    if attachment.is_null() {
        return Err(CoreError::Attachment("could not add the attachment".to_string()));
    }
    let set = unsafe { bindings.FPDFAttachment_SetFile(attachment, handle, content.as_ptr() as *const c_void, content.len() as c_ulong) };
    if !bindings.is_true(set) {
        return Err(CoreError::Attachment("could not fill the attachment".to_string()));
    }
    let mut sink = new_sink();
    let saved = unsafe { bindings.FPDF_SaveAsCopy(handle, &mut sink.base as *mut FPDF_FILEWRITE, SAVE_INCREMENTAL) };
    if !bindings.is_true(saved) {
        return Err(CoreError::Save("pdfium could not save the update".to_string()));
    }
    if !sink.bytes.starts_with(source) {
        return Err(CoreError::Save("the incremental save rewrote the original bytes".to_string()));
    }
    let mut bytes = sink.bytes;
    repair_xref_stream(&mut bytes, source.len());
    Ok(bytes)
}

impl Document {
    pub fn get_meta(&self) -> Option<String> {
        self.get_attachment(META_ATTACHMENT_NAME)
    }

    pub fn set_meta(&mut self, json: &str) -> Result<(), CoreError> {
        self.set_attachment(META_ATTACHMENT_NAME, json)
    }
}
