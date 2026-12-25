use crate::document::{engine, CoreError, Document};
use crate::embed::new_sink;
use pdfium_render::prelude::*;
use ttf_parser::{Face, OutlineBuilder};

const SUBTYPE_FREE_TEXT: i32 = 3;
const FLAG_PRINT: i32 = 4;
const DEFAULT_SIZE_PT: f32 = 12.0;

#[derive(Clone, Debug)]
pub struct TextBox {
    pub id: u32,
    pub page_index: usize,
    pub left_pt: f32,
    pub top_pt: f32,
    pub text: String,
    pub size_pt: f32,
    pub color: (u8, u8, u8),
}

pub struct ExtractedTextBoxes {
    pub boxes: Vec<TextBox>,
    pub stripped: Vec<u8>,
}

struct OutlineOps {
    ops: String,
    last: (f32, f32),
    origin: (f32, f32),
    scale: f32,
}

impl OutlineOps {
    fn point(&self, x: f32, y: f32) -> (f32, f32) {
        (self.origin.0 + x * self.scale, self.origin.1 + y * self.scale)
    }
    fn cubic(&mut self, c1: (f32, f32), c2: (f32, f32), end: (f32, f32)) {
        self.ops += &format!("{:.2} {:.2} {:.2} {:.2} {:.2} {:.2} c\n", c1.0, c1.1, c2.0, c2.1, end.0, end.1);
    }
}

impl OutlineBuilder for OutlineOps {
    fn move_to(&mut self, x: f32, y: f32) {
        let p = self.point(x, y);
        self.ops += &format!("{:.2} {:.2} m\n", p.0, p.1);
        self.last = (x, y);
    }
    fn line_to(&mut self, x: f32, y: f32) {
        let p = self.point(x, y);
        self.ops += &format!("{:.2} {:.2} l\n", p.0, p.1);
        self.last = (x, y);
    }
    fn quad_to(&mut self, x1: f32, y1: f32, x: f32, y: f32) {
        let (x0, y0) = self.last;
        let c1 = self.point(x0 + 2.0 / 3.0 * (x1 - x0), y0 + 2.0 / 3.0 * (y1 - y0));
        let c2 = self.point(x + 2.0 / 3.0 * (x1 - x), y + 2.0 / 3.0 * (y1 - y));
        let end = self.point(x, y);
        self.cubic(c1, c2, end);
        self.last = (x, y);
    }
    fn curve_to(&mut self, x1: f32, y1: f32, x2: f32, y2: f32, x: f32, y: f32) {
        let (c1, c2, end) = (self.point(x1, y1), self.point(x2, y2), self.point(x, y));
        self.cubic(c1, c2, end);
        self.last = (x, y);
    }
    fn close(&mut self) {
        self.ops += "h\n";
    }
}

fn glyph_advance(face: &Face, c: char) -> f32 {
    face.glyph_index(c).and_then(|g| face.glyph_hor_advance(g)).unwrap_or(face.units_per_em() / 2) as f32
}

fn line_metrics(face: &Face, size_pt: f32) -> (f32, f32) {
    let scale = size_pt / face.units_per_em() as f32;
    let ascent = face.ascender() as f32 * scale;
    (ascent, ascent - face.descender() as f32 * scale)
}

pub fn measure_text(font: &[u8], text: &str, size_pt: f32) -> Result<(f32, f32), CoreError> {
    let face = Face::parse(font, 0).map_err(|e| CoreError::Annotation(e.to_string()))?;
    let scale = size_pt / face.units_per_em() as f32;
    let (_, line_height) = line_metrics(&face, size_pt);
    let mut width: f32 = 0.0;
    let mut lines = 0usize;
    for line in text.split('\n') {
        lines += 1;
        width = width.max(line.chars().map(|c| glyph_advance(&face, c)).sum::<f32>() * scale);
    }
    Ok((width.max(1.0), line_height * lines as f32))
}

fn build_appearance(face: &Face, text_box: &TextBox) -> String {
    let scale = text_box.size_pt / face.units_per_em() as f32;
    let (ascent, line_height) = line_metrics(face, text_box.size_pt);
    let (r, g, b) = text_box.color;
    let mut builder = OutlineOps { ops: format!("{:.4} {:.4} {:.4} rg\n", r as f32 / 255.0, g as f32 / 255.0, b as f32 / 255.0), last: (0.0, 0.0), origin: (0.0, 0.0), scale };
    for (line_index, line) in text_box.text.split('\n').enumerate() {
        let baseline = text_box.top_pt - ascent - line_index as f32 * line_height;
        let mut pen_x = text_box.left_pt;
        for c in line.chars() {
            if let Some(glyph) = face.glyph_index(c) {
                builder.origin = (pen_x, baseline);
                face.outline_glyph(glyph, &mut builder);
            }
            pen_x += glyph_advance(face, c) * scale;
        }
    }
    builder.ops += "f\n";
    builder.ops
}

fn read_string(bindings: &dyn PdfiumLibraryBindings, annot: FPDF_ANNOTATION, key: &str) -> String {
    let bytes = unsafe { bindings.FPDFAnnot_GetStringValue(annot, key, std::ptr::null_mut(), 0) };
    if bytes < 2 {
        return String::new();
    }
    let mut buffer = vec![0u16; (bytes as usize).div_ceil(2)];
    unsafe { bindings.FPDFAnnot_GetStringValue(annot, key, buffer.as_mut_ptr(), bytes) };
    String::from_utf16_lossy(&buffer).trim_end_matches('\0').to_string()
}

fn parse_default_appearance(da: &str) -> (f32, (u8, u8, u8)) {
    let tokens: Vec<&str> = da.split_whitespace().collect();
    let mut size = DEFAULT_SIZE_PT;
    let mut color = (0u8, 0u8, 0u8);
    for (i, token) in tokens.iter().enumerate() {
        if *token == "Tf" && i >= 1 {
            if let Ok(v) = tokens[i - 1].parse::<f32>() {
                if v > 0.0 {
                    size = v;
                }
            }
        }
        if *token == "rg" && i >= 3 {
            let channel = |s: &str| s.parse::<f32>().map(|v| (v.clamp(0.0, 1.0) * 255.0).round() as u8).unwrap_or(0);
            color = (channel(tokens[i - 3]), channel(tokens[i - 2]), channel(tokens[i - 1]));
        }
    }
    (size, color)
}

fn save_handle(bindings: &dyn PdfiumLibraryBindings, handle: FPDF_DOCUMENT) -> Result<Vec<u8>, CoreError> {
    let mut sink = new_sink();
    let saved = unsafe { bindings.FPDF_SaveAsCopy(handle, &mut sink.base as *mut FPDF_FILEWRITE, 0) };
    if !bindings.is_true(saved) {
        return Err(CoreError::Save("pdfium could not write the document".to_string()));
    }
    Ok(sink.bytes)
}

fn read_page_origin(bindings: &dyn PdfiumLibraryBindings, page: FPDF_PAGE) -> (f32, f32) {
    let (mut left, mut bottom, mut right, mut top) = (0.0f32, 0.0f32, 0.0f32, 0.0f32);
    if bindings.is_true(unsafe { bindings.FPDFPage_GetCropBox(page, &mut left, &mut bottom, &mut right, &mut top) })
        || bindings.is_true(unsafe { bindings.FPDFPage_GetMediaBox(page, &mut left, &mut bottom, &mut right, &mut top) })
    {
        (left, bottom)
    } else {
        (0.0, 0.0)
    }
}

pub fn extract_text_boxes(source: &[u8], password: Option<&str>) -> Result<Option<ExtractedTextBoxes>, CoreError> {
    let bindings = engine().bindings();
    let handle = unsafe { bindings.FPDF_LoadMemDocument64(source, password) };
    if handle.is_null() {
        return Err(CoreError::Open("could not read the document's text boxes".to_string()));
    }
    let mut boxes = Vec::new();
    let mut removed = 0usize;
    let page_count = unsafe { bindings.FPDF_GetPageCount(handle) };
    for page_index in 0..page_count {
        let page = unsafe { bindings.FPDF_LoadPage(handle, page_index) };
        if page.is_null() {
            continue;
        }
        let (origin_x, origin_y) = read_page_origin(bindings, page);
        let count = unsafe { bindings.FPDFPage_GetAnnotCount(page) };
        for index in (0..count).rev() {
            let annot = unsafe { bindings.FPDFPage_GetAnnot(page, index) };
            if annot.is_null() {
                continue;
            }
            let is_free_text = unsafe { bindings.FPDFAnnot_GetSubtype(annot) } as i32 == SUBTYPE_FREE_TEXT;
            if is_free_text {
                let mut rect = FS_RECTF { left: 0.0, top: 0.0, right: 0.0, bottom: 0.0 };
                let has_rect = bindings.is_true(unsafe { bindings.FPDFAnnot_GetRect(annot, &mut rect) });
                let text = read_string(bindings, annot, "Contents").replace("\r\n", "\n").replace('\r', "\n");
                let (size_pt, color) = parse_default_appearance(&read_string(bindings, annot, "DA"));
                if has_rect && !text.trim().is_empty() {
                    boxes.push(TextBox { id: 0, page_index: page_index as usize, left_pt: rect.left - origin_x, top_pt: rect.top - origin_y, text, size_pt, color });
                }
            }
            unsafe { bindings.FPDFPage_CloseAnnot(annot) };
            if is_free_text {
                unsafe { bindings.FPDFPage_RemoveAnnot(page, index) };
                removed += 1;
            }
        }
        unsafe { bindings.FPDF_ClosePage(page) };
    }
    let result = if removed == 0 { Ok(None) } else { save_handle(bindings, handle).map(|stripped| Some(ExtractedTextBoxes { boxes, stripped })) };
    unsafe { bindings.FPDF_CloseDocument(handle) };
    result
}

pub fn write_text_boxes(source: &[u8], password: Option<&str>, boxes: &[TextBox], font: &[u8]) -> Result<Vec<u8>, CoreError> {
    let face = Face::parse(font, 0).map_err(|e| CoreError::Annotation(e.to_string()))?;
    let bindings = engine().bindings();
    let handle = unsafe { bindings.FPDF_LoadMemDocument64(source, password) };
    if handle.is_null() {
        return Err(CoreError::Save("could not reload the document to write text boxes".to_string()));
    }
    let result = write_into_handle(bindings, handle, boxes, font, &face);
    unsafe { bindings.FPDF_CloseDocument(handle) };
    result
}

fn write_into_handle(bindings: &dyn PdfiumLibraryBindings, handle: FPDF_DOCUMENT, boxes: &[TextBox], font: &[u8], face: &Face) -> Result<Vec<u8>, CoreError> {
    let fail = |what: &str| CoreError::Annotation(format!("could not write a text box: {what}"));
    for source_box in boxes.iter().filter(|b| !b.text.trim().is_empty()) {
        let (width, height) = measure_text(font, &source_box.text, source_box.size_pt)?;
        let page = unsafe { bindings.FPDF_LoadPage(handle, source_box.page_index as i32) };
        if page.is_null() {
            continue;
        }
        let (origin_x, origin_y) = read_page_origin(bindings, page);
        let text_box = &TextBox { left_pt: source_box.left_pt + origin_x, top_pt: source_box.top_pt + origin_y, text: source_box.text.clone(), ..*source_box };
        let annot = unsafe { bindings.FPDFPage_CreateAnnot(page, SUBTYPE_FREE_TEXT as _) };
        let outcome = if annot.is_null() {
            Err(fail("create"))
        } else {
            let rect = FS_RECTF { left: text_box.left_pt, top: text_box.top_pt, right: text_box.left_pt + width, bottom: text_box.top_pt - height };
            let (r, g, b) = text_box.color;
            let da = format!("/Helv {} Tf {:.4} {:.4} {:.4} rg", text_box.size_pt, r as f32 / 255.0, g as f32 / 255.0, b as f32 / 255.0);
            let ok = bindings.is_true(unsafe { bindings.FPDFAnnot_SetRect(annot, &rect) })
                && bindings.is_true(unsafe { bindings.FPDFAnnot_SetStringValue_str(annot, "Contents", &text_box.text) })
                && bindings.is_true(unsafe { bindings.FPDFAnnot_SetStringValue_str(annot, "DA", &da) })
                && bindings.is_true(unsafe { bindings.FPDFAnnot_SetAP_str(annot, 0, &build_appearance(face, text_box)) })
                && bindings.is_true(unsafe { bindings.FPDFAnnot_SetFlags(annot, FLAG_PRINT) });
            unsafe { bindings.FPDFPage_CloseAnnot(annot) };
            if ok { Ok(()) } else { Err(fail("set values")) }
        };
        unsafe { bindings.FPDF_ClosePage(page) };
        outcome?;
    }
    save_handle(bindings, handle)
}

impl Document {
    pub fn save_with_text_boxes(&self, dest: &std::path::Path, password: Option<&str>, remove_password: bool, boxes: &[TextBox], font: &[u8]) -> Result<(), CoreError> {
        let mut bytes = self.save_to_bytes()?;
        if !boxes.is_empty() {
            bytes = write_text_boxes(&bytes, password, boxes, font)?;
        }
        if remove_password {
            let password = password.ok_or_else(|| CoreError::Save("This document was not opened with a password".to_string()))?;
            crate::embed::write_unprotected_copy(&bytes, password, dest)
        } else {
            std::fs::write(dest, &bytes).map_err(|e| CoreError::Save(e.to_string()))
        }
    }

    pub fn save_to_bytes(&self) -> Result<Vec<u8>, CoreError> {
        self.inner.save_to_bytes().map_err(|e| CoreError::Save(e.to_string()))
    }
}
