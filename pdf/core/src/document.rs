use chrono::Utc;
use pdfium_render::prelude::*;
use serde::Serialize;
use std::collections::HashMap;
use std::path::Path;
use std::sync::{Mutex, OnceLock};
use thiserror::Error;

static PDFIUM: OnceLock<Pdfium> = OnceLock::new();

const SAVE_REMOVE_SECURITY: FPDF_DWORD = 3;

#[repr(C)]
struct ByteSink {
    base: FPDF_FILEWRITE,
    bytes: Vec<u8>,
}

unsafe extern "C" fn write_sink_block(
    this: *mut FPDF_FILEWRITE,
    data: *const std::ffi::c_void,
    size: std::ffi::c_ulong,
) -> std::ffi::c_int {
    let sink = unsafe { &mut *(this as *mut ByteSink) };
    let block = unsafe { std::slice::from_raw_parts(data as *const u8, size as usize) };
    sink.bytes.extend_from_slice(block);
    1
}

fn write_unprotected_copy(source: &[u8], password: &str, dest: &Path) -> Result<(), CoreError> {
    let bindings = engine().bindings();
    let handle = unsafe { bindings.FPDF_LoadMemDocument64(source, Some(password)) };
    if handle.is_null() {
        return Err(CoreError::Save("could not reload the document to remove its password".to_string()));
    }
    let mut sink = ByteSink {
        base: FPDF_FILEWRITE { version: 1, WriteBlock: Some(write_sink_block) },
        bytes: Vec::new(),
    };
    let saved = unsafe {
        bindings.FPDF_SaveAsCopy(handle, &mut sink.base as *mut FPDF_FILEWRITE, SAVE_REMOVE_SECURITY)
    };
    unsafe { bindings.FPDF_CloseDocument(handle) };
    if !bindings.is_true(saved) {
        return Err(CoreError::Save("pdfium could not write the document without its password".to_string()));
    }
    std::fs::write(dest, &sink.bytes).map_err(|e| CoreError::Save(e.to_string()))
}

// Look next to the executable first (at deploy time, pdfium.dll/libpdfium.so sits beside the exe).
fn exe_dir() -> std::path::PathBuf {
    std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|p| p.to_path_buf()))
        .unwrap_or_else(|| std::path::PathBuf::from("."))
}

// Load the Pdfium bindings once per process and share them as a 'static reference.
// This lets us store PdfDocument<'static> directly in a struct kept in Tauri
// AppState / a Mutex, reusable across command calls without a self-referential struct.
fn engine() -> &'static Pdfium {
    PDFIUM.get_or_init(|| {
        let dir = exe_dir();
        let data_dir = dir.join("Data").join("pdf");
        let bindings = Pdfium::bind_to_library(Pdfium::pdfium_platform_library_name_at_path(&data_dir))
            .or_else(|_| Pdfium::bind_to_library(Pdfium::pdfium_platform_library_name_at_path(&dir)))
            .or_else(|_| Pdfium::bind_to_system_library())
            .expect(
                "Could not find the pdfium library. Place pdfium.dll (Windows) or \
                 libpdfium.so (Linux) in Data\\pdf next to the executable.",
            );
        Pdfium::new(bindings)
    })
}

#[derive(Debug, Error)]
pub enum CoreError {
    #[error("Could not open PDF file: {0}")]
    Open(String),
    #[error("PASSWORD_REQUIRED")]
    PasswordRequired,
    #[error("PASSWORD_INCORRECT")]
    PasswordIncorrect,
    #[error("Page number out of range: {0}")]
    PageOutOfRange(usize),
    #[error("Failed to render page: {0}")]
    Render(String),
    #[error("Invalid search pattern: {0}")]
    InvalidSearchPattern(String),
    #[error("Failed to add annotation: {0}")]
    Annotation(String),
    #[error("Failed to save PDF file: {0}")]
    Save(String),
    #[error("Failed to modify PDF attachments: {0}")]
    Attachment(String),
}

// Page size in points (1/72 inch) — lets the continuous-scroll viewer compute the
// total scrollable area's height before it has actually rendered every page. Most
// PDFs use the same size for every page, so we fetch page 0's size once and reuse
// it for the whole document.
#[derive(Debug, Clone, Copy, Serialize)]
pub struct PageSize {
    pub width: f32,
    pub height: f32,
}

#[derive(Debug, Serialize)]
pub struct Metadata {
    pub title: Option<String>,
    pub author: Option<String>,
    #[serde(rename = "pageCount")]
    pub page_count: usize,
}

// One point where the query matched — snippet is a short line of surrounding
// context, and highlightStart/End are the char (not byte) range within that
// snippet that actually matched. The frontend's String.slice works in UTF-16
// code units, so we report char counts to match it.
#[derive(Debug, Serialize, Clone)]
pub struct LineMatch {
    pub snippet: String,
    #[serde(rename = "highlightStart")]
    pub highlight_start: usize,
    #[serde(rename = "highlightEnd")]
    pub highlight_end: usize,
}

#[derive(Debug, Serialize)]
pub struct SearchMatch {
    #[serde(rename = "pageIndex")]
    pub page_index: usize,
    pub matches: Vec<LineMatch>,
}

// Sticky notes and bookmarks are both created as the same Text annotation, and
// told apart only by a "[!mark]" prefix on the contents (PDF has no dedicated
// bookmark field) — the frontend gets just the prefix-stripped text plus a
// "bookmark"/"note" kind.
#[derive(Debug, Serialize, Clone)]
pub struct AnnotationInfo {
    #[serde(rename = "pageIndex")]
    pub page_index: usize,
    #[serde(rename = "annotationIndex")]
    pub annotation_index: usize,
    pub kind: String,
    pub text: String,
    // The icon's own square bounds (left/bottom), in that page's coordinate
    // system — same one add_text_annotation takes. The frontend draws its own
    // marker here instead of pdfium's hidden default icon.
    #[serde(rename = "xPt")]
    pub x_pt: f32,
    #[serde(rename = "yPt")]
    pub y_pt: f32,
    // Unix seconds, from the annotation's own /CreationDate — None for an
    // annotation some other tool created without one.
    #[serde(rename = "createdAt")]
    pub created_at: Option<i64>,
}

// Parses the "D:YYYYMMDDHHmmSS[offset]" PDF date string set_creation_date
// writes (see pdfium-render's date_time_to_pdf_string) into Unix seconds.
// Ignores the timezone offset suffix — we always write these ourselves in UTC,
// so this is only ever used to sort our own annotations against each other.
fn parse_pdf_date(raw: &str) -> Option<i64> {
    let digits = raw.strip_prefix("D:")?;
    if digits.len() < 14 {
        return None;
    }
    chrono::NaiveDateTime::parse_from_str(&digits[..14], "%Y%m%d%H%M%S")
        .ok()
        .map(|d| d.and_utc().timestamp())
}

#[derive(Debug, Serialize)]
pub struct OutlineNode {
    pub title: String,
    #[serde(rename = "pageIndex")]
    pub page_index: Option<usize>,
    pub children: Vec<OutlineNode>,
}

fn build_outline_node(bookmark: &PdfBookmark) -> OutlineNode {
    let title = bookmark.title().unwrap_or_default();
    let page_index = bookmark
        .destination()
        .and_then(|d| d.page_index().ok())
        .map(|i| i as usize);
    let children = match bookmark.first_child() {
        Some(child) => collect_outline_siblings(child),
        None => Vec::new(),
    };
    OutlineNode { title, page_index, children }
}

// first_child()/next_sibling() hand over ownership rather than borrowing, so we
// follow the chain by holding an Option<PdfBookmark> instead of a reference.
fn collect_outline_siblings(first: PdfBookmark) -> Vec<OutlineNode> {
    let mut nodes = Vec::new();
    let mut current = Some(first);
    while let Some(bookmark) = current {
        let next = bookmark.next_sibling();
        nodes.push(build_outline_node(&bookmark));
        current = next;
    }
    nodes
}

// The exact fill alpha add_highlight always uses below — also doubles as
// the signature ensure_highlights_loaded scans existing page content for,
// to recognize a highlight that survived a save/reopen (see its own doc
// comment for why that's needed at all).
const HIGHLIGHT_FILL_ALPHA: u8 = 110;

// The exact stroke alpha add_drawing always uses — one shy of fully opaque
// (255), so a pen stroke still reads as solid ink to the eye, but is a
// distinctive-enough signature for ensure_highlights_loaded to recognize a
// stroke that survived a save/reopen, the same way HIGHLIGHT_FILL_ALPHA
// does for highlights. Note fill_color() is *not* part of this check, even
// though add_drawing never sets a fill: an unfilled Path object's
// fill_color() still returns Ok with some opaque default (255) rather than
// Err, confirmed empirically (pdf/core/examples/drawing_reopen_test.rs,
// since deleted) — there's no "has no fill" signal to combine this with,
// so DRAWING_STROKE_ALPHA alone is what has to carry the whole signature.
// An ordinary opaque line is common in unrelated PDF content at the default
// 255, but one at exactly 254 is not — the same kind of improbable-by-
// construction trade-off already accepted for HIGHLIGHT_FILL_ALPHA.
const DRAWING_STROKE_ALPHA: u8 = 254;

// One drag-to-highlight action's worth of page content objects: a single
// highlight can cover several lines, each drawn as its own path object
// (see add_highlight), so this tracks all of their indices into that page's
// object list together as one selectable/deletable unit. Purely in-memory
// — a new Document instance starts with an empty registry even though any
// highlights or pen strokes saved in a previous session are still visible,
// baked into the page content — but ensure_highlights_loaded rebuilds a
// best-effort approximation of it (one record per surviving object, each on
// its own rather than regrouped by original drag/stroke) the first time
// this page is touched. object_indices and rects are always the same
// length, in the same order.
//
// add_drawing also pushes one of these per pen stroke (always a single
// object_index/rect, since a stroke is one path object) — Edit/Erase mode's
// outline-and-delete logic only needs a bounding rect and an object index to
// remove, which is exactly this shape, so a pen stroke doesn't need its own
// parallel registry/type.
struct HighlightRecord {
    object_indices: Vec<usize>,
    rects: Vec<(f32, f32, f32, f32)>,
}

// The combined bounding box over a HighlightRecord's rects — what the
// frontend needs to draw a selection outline and hit-test a click, without
// caring how many lines/objects make it up underneath.
#[derive(Debug, Serialize, Clone)]
pub struct HighlightInfo {
    #[serde(rename = "pageIndex")]
    pub page_index: usize,
    #[serde(rename = "highlightIndex")]
    pub highlight_index: usize,
    #[serde(rename = "leftPt")]
    pub left_pt: f32,
    #[serde(rename = "bottomPt")]
    pub bottom_pt: f32,
    #[serde(rename = "rightPt")]
    pub right_pt: f32,
    #[serde(rename = "topPt")]
    pub top_pt: f32,
    // Only set (by lib.rs, not by this struct's own core-side constructor
    // below) for a sidecar-backed entry merged in when meta_all_record is
    // on — a legacy pdfium-scanned entry never tracked its color, so there's
    // nothing to show here even though it's still visible, baked into the
    // page bitmap. The frontend's new fill-overlay rendering uses this to
    // tell which entries it needs to draw itself.
    pub color: Option<(u8, u8, u8)>,
}

pub struct Document {
    inner: PdfDocument<'static>,
    highlights: Mutex<HashMap<usize, Vec<HighlightRecord>>>,
}

impl Document {
    pub fn open(path: &Path, password: Option<&str>) -> Result<Self, CoreError> {
        let inner = engine()
            .load_pdf_from_file(path, password)
            .map_err(|e| match e {
                PdfiumError::PdfiumLibraryInternalError(PdfiumInternalError::PasswordError) => {
                    if password.is_some() { CoreError::PasswordIncorrect } else { CoreError::PasswordRequired }
                }
                other => CoreError::Open(other.to_string()),
            })?;
        Ok(Self { inner, highlights: Mutex::new(HashMap::new()) })
    }

    pub fn page_count(&self) -> usize {
        self.inner.pages().len() as usize
    }

    pub fn metadata(&self) -> Metadata {
        let md = self.inner.metadata();
        Metadata {
            title: md
                .get(PdfDocumentMetadataTagType::Title)
                .map(|t| t.value().to_string())
                .filter(|s| !s.is_empty()),
            author: md
                .get(PdfDocumentMetadataTagType::Author)
                .map(|t| t.value().to_string())
                .filter(|s| !s.is_empty()),
            page_count: self.page_count(),
        }
    }

    fn page_at(&self, page_index: usize) -> Result<PdfPage<'_>, CoreError> {
        // Deliberately not `.pages().iter().nth(page_index)`: PdfPagesIterator's
        // `next()` turns any single failed FPDF_LoadPage into `None`, and the
        // standard Iterator contract treats that `None` as permanent exhaustion
        // — so if even one earlier page index ever fails to load, `.nth()`
        // reports every later index as out of range too, even though `.get()`
        // on that later index directly would have worked fine. `.get()` loads
        // only the requested page, so one bad page can't cascade into others.
        self.inner
            .pages()
            .get(page_index as PdfPageIndex)
            .map_err(|_| CoreError::PageOutOfRange(page_index))
    }

    pub fn page_size(&self, page_index: usize) -> Result<PageSize, CoreError> {
        let page = self.page_at(page_index)?;
        Ok(PageSize { width: page.width().value, height: page.height().value })
    }

    /// PNG-encoding path used by the viewer's main page view and thumbnails.
    pub fn render_page_png(&self, page_index: usize, dpi: f32, rotation_degrees: u16) -> Result<Vec<u8>, CoreError> {
        let page = self.page_at(page_index)?;
        let config = page_render_config(&page, dpi, rotation_degrees);
        let bitmap = page.render_with_config(&config).map_err(|e| CoreError::Render(e.to_string()))?;

        let image = bitmap
            .as_image()
            .map_err(|e| CoreError::Render(e.to_string()))?;

        let mut buf = std::io::Cursor::new(Vec::new());
        image
            .write_to(&mut buf, image::ImageFormat::Png)
            .map_err(|e| CoreError::Render(e.to_string()))?;

        Ok(buf.into_inner())
    }

    /// Printing path — returns (width, height, RGBA bytes) that can go straight
    /// to GDI, without the round trip of compressing to PNG and decoding again.
    pub fn render_page_rgba(&self, page_index: usize, dpi: f32, rotation_degrees: u16) -> Result<(u32, u32, Vec<u8>), CoreError> {
        let page = self.page_at(page_index)?;
        let config = page_render_config(&page, dpi, rotation_degrees);
        let bitmap = page.render_with_config(&config).map_err(|e| CoreError::Render(e.to_string()))?;
        let width = bitmap.width() as u32;
        let height = bitmap.height() as u32;
        Ok((width, height, bitmap.as_rgba_bytes()))
    }

    pub fn extract_text(&self, page_index: usize) -> Result<String, CoreError> {
        let page = self.page_at(page_index)?;
        let text = page.text().map_err(|e| CoreError::Render(e.to_string()))?;
        Ok(text.all())
    }

    pub fn outline(&self) -> Vec<OutlineNode> {
        match self.inner.bookmarks().root() {
            Some(root) => collect_outline_siblings(root),
            None => Vec::new(),
        }
    }

    // The square mark icon's clamped (left, bottom) for a click at (x_pt,
    // y_pt) — same coordinate system as add_text_annotation (that page's
    // own, origin bottom-left). Split out so the sidecar-backed path (when
    // meta_all_record is on) can place its own icon identically without
    // going through pdfium at all.
    pub fn clamp_mark_bounds(&self, page_index: usize, x_pt: f32, y_pt: f32) -> Result<(f32, f32), CoreError> {
        let page = self.page_at(page_index)?;
        let size = STICKY_NOTE_SIZE;
        let width_pt = page.width().value;
        let height_pt = page.height().value;
        let left = x_pt.clamp(0.0, (width_pt - size).max(0.0));
        let bottom = (y_pt - size / 2.0).clamp(0.0, (height_pt - size).max(0.0));
        Ok((left, bottom))
    }

    // x_pt/y_pt are in that page's own PDF coordinates (origin bottom-left,
    // rotation not applied) — the frontend inverts whatever rotation/dpi it's
    // currently viewing at before sending this. We center a square icon of one
    // side length on the clicked point and clamp it to stay within the page.
    pub fn add_text_annotation(&self, page_index: usize, x_pt: f32, y_pt: f32, text: &str) -> Result<(), CoreError> {
        let mut page = self.page_at(page_index)?;
        let size = STICKY_NOTE_SIZE;
        let (left, bottom) = self.clamp_mark_bounds(page_index, x_pt, y_pt)?;
        let bounds = PdfRect::new_from_values(bottom, left, bottom + size, left + size);

        let mut annotation = page
            .annotations_mut()
            .create_text_annotation(text)
            .map_err(|e| CoreError::Annotation(e.to_string()))?;
        annotation
            .set_bounds(bounds)
            .map_err(|e| CoreError::Annotation(e.to_string()))?;
        // pdfium's own default icon for a Text annotation (a yellow note/comment
        // glyph) isn't ours to style, so we hide it from both screen and print and
        // let the frontend draw its own marker at these bounds instead.
        annotation
            .set_is_hidden(true)
            .map_err(|e| CoreError::Annotation(e.to_string()))?;
        // Best-effort — sort-by-time just falls back to page order without it.
        let _ = annotation.set_creation_date(Utc::now());
        Ok(())
    }

    pub fn save(&self, path: &Path) -> Result<(), CoreError> {
        self.inner.save_to_file(path).map_err(|e| CoreError::Save(e.to_string()))
    }

    pub fn save_without_password(&self, path: &Path, password: &str) -> Result<(), CoreError> {
        let bytes = self.inner.save_to_bytes().map_err(|e| CoreError::Save(e.to_string()))?;
        write_unprotected_copy(&bytes, password, path)
    }

    // Diagnostic only — doesn't block or change the save itself. pdfium's
    // save (FPDF_SaveAsCopy) fully re-encodes the whole PDF rather than
    // appending an incremental update, and that re-encoding can silently
    // mangle a page with unusual content while leaving the page count
    // metadata unchanged (seen in practice with a PowerPoint-exported PDF
    // where several pages stopped loading entirely after a save). Caller
    // reopens the just-saved file and passes it here to log whether that
    // happened, so there's evidence next time instead of guessing. Returns
    // the first page index that no longer loads, if any.
    pub fn find_unloadable_page(&self) -> Option<usize> {
        (0..self.page_count()).find(|&i| self.page_at(i).is_err())
    }

    // The text of the "line" near y_pt, used as a bookmark's label — split out
    // so the sidecar-backed path (when meta_all_record is on) can compute the
    // same label without creating a real pdfium annotation at all. Same
    // coordinate system as add_text_annotation (that page's own, origin
    // bottom-left).
    pub fn line_text_near(&self, page_index: usize, y_pt: f32) -> Result<String, CoreError> {
        const LINE_BAND: f32 = 7.0;
        let page = self.page_at(page_index)?;
        let width_pt = page.width().value;
        let rect = PdfRect::new_from_values((y_pt - LINE_BAND).max(0.0), 0.0, y_pt + LINE_BAND, width_pt);
        let line_text = page.text().map_err(|e| CoreError::Render(e.to_string()))?.inside_rect(rect);
        Ok(line_text.trim().to_string())
    }

    // Places the mark icon at the right edge of the line near the
    // right-clicked point (the page's right edge). We pass width_pt as the
    // icon's x so add_text_annotation's own clamp pins it to the right edge
    // for us.
    pub fn add_bookmark(&self, page_index: usize, y_pt: f32) -> Result<String, CoreError> {
        let page = self.page_at(page_index)?;
        let width_pt = page.width().value;
        let line_text = self.line_text_near(page_index, y_pt)?;

        self.add_text_annotation(page_index, width_pt, y_pt, &format!("{BOOKMARK_PREFIX}{line_text}"))?;
        Ok(line_text)
    }

    // Finds the actual text within the dragged rect and returns one merged
    // bounding rect per line it touches (left, bottom, right, top — same
    // coordinate system as add_text_annotation), so a highlight can hug just
    // the characters instead of the raw drag rectangle. Walks char indices
    // directly rather than `text.chars().iter()` — that iterator stops dead
    // at the first char that ever fails to load (same cascading-failure
    // pattern as the page iterator bug above), which would silently drop
    // every later line's text too.
    pub fn text_line_rects_in_rect(&self, page_index: usize, rect: (f32, f32, f32, f32)) -> Result<Vec<(f32, f32, f32, f32)>, CoreError> {
        let (sel_left, sel_bottom, sel_right, sel_top) = rect;
        let page = self.page_at(page_index)?;
        let text = page.text().map_err(|e| CoreError::Render(e.to_string()))?;
        let chars = text.chars();

        struct Line { left: f32, bottom: f32, right: f32, top: f32 }
        let mut lines: Vec<Line> = Vec::new();

        for i in 0..chars.len() {
            let Ok(ch) = chars.get(i) else { continue };
            let Ok(b) = ch.loose_bounds() else { continue };
            let (l, bo, r, t) = (b.left().value, b.bottom().value, b.right().value, b.top().value);
            if r < sel_left || l > sel_right || t < sel_bottom || bo > sel_top {
                continue;
            }
            let center_y = (bo + t) / 2.0;
            match lines.iter_mut().find(|ln| center_y >= ln.bottom - 2.0 && center_y <= ln.top + 2.0) {
                Some(line) => {
                    line.left = line.left.min(l);
                    line.right = line.right.max(r);
                    line.bottom = line.bottom.min(bo);
                    line.top = line.top.max(t);
                }
                None => lines.push(Line { left: l, bottom: bo, right: r, top: t }),
            }
        }

        Ok(lines.into_iter().map(|ln| (ln.left, ln.bottom, ln.right, ln.top)).collect())
    }

    // Every text line's rect on the whole page — used by the frontend to
    // show an I-beam cursor over real text while in highlight mode, without
    // round-tripping to the backend on every mouse move.
    pub fn text_line_rects_on_page(&self, page_index: usize) -> Result<Vec<(f32, f32, f32, f32)>, CoreError> {
        let size = self.page_size(page_index)?;
        self.text_line_rects_in_rect(page_index, (0.0, 0.0, size.width, size.height))
    }

    // rect is (left, bottom, right, top) in that page's own PDF coordinates
    // (same system as add_text_annotation) — the raw area a drag covered.
    // Always narrowed down to just the lines of text the drag actually
    // touches (falling back to the raw rect if there was no text there) —
    // there used to be a user-facing choice between this and highlighting
    // the raw rect as-is, but that toggle was repurposed into edit mode
    // (select/delete existing highlights) instead, so this is unconditional now.
    //
    // This draws the highlight as a plain page content object per touched
    // line (a translucent, Multiply-blended rectangle) instead of a real
    // Highlight annotation: pdfium only auto-generates a visible appearance
    // for a markup annotation created through FPDFAnnot_AppendAttachmentPoints
    // if the page already had one to copy, which a fresh annotation never
    // does — it was created successfully (list_annotations would even find
    // it) but rendered as nothing at all. A page content object doesn't have
    // that problem (adding one always triggers content regeneration), at the
    // cost of needing our own in-memory registry (see HighlightRecord) for
    // edit mode instead of the Sticky Notes/Bookmarks-style annotation list.
    // Edit/Erase mode's dashed-outline overlay depends entirely on the
    // in-memory `highlights` registry, which starts empty every time a
    // Document is opened — so a highlight or pen stroke that was created
    // and saved in a previous session is otherwise invisible to it: no
    // outline, not selectable, not erasable, even though it's still
    // rendered (baked into the saved page content). Runs once per page,
    // the first time any highlight-registry function touches it, and scans
    // that page's existing content objects for ones matching either
    // add_highlight's signature (a Path object filled with exactly
    // HIGHLIGHT_FILL_ALPHA) or add_drawing's (a Path object stroked at
    // exactly DRAWING_STROKE_ALPHA — see its own doc comment for why that's
    // the only signal available), rebuilding standalone single-rect records
    // for them. This is a heuristic, not a guarantee —
    // nothing in the PDF ever recorded which objects belonged together as
    // one multi-line highlight drag, so a reopened highlight that
    // originally spanned several lines comes back as that many separate
    // single-rect highlights instead of one — but it's enough to make
    // every surviving highlight and pen stroke selectable and erasable
    // again, which is the point.
    fn ensure_highlights_loaded(&self, page_index: usize, page: &PdfPage) {
        let mut guard = self.highlights.lock().unwrap();
        if guard.contains_key(&page_index) {
            return;
        }
        let mut found = Vec::new();
        for (object_index, object) in page.objects().iter().enumerate() {
            if object.object_type() != PdfPageObjectType::Path {
                continue;
            }
            let is_highlight = object.fill_color().map(|c| c.alpha() == HIGHLIGHT_FILL_ALPHA).unwrap_or(false);
            let is_drawing = object.stroke_color().map(|c| c.alpha() == DRAWING_STROKE_ALPHA).unwrap_or(false);
            if !is_highlight && !is_drawing {
                continue;
            }
            let Ok(bounds) = object.bounds() else { continue };
            let rect = (bounds.left().value, bounds.bottom().value, bounds.right().value, bounds.top().value);
            found.push(HighlightRecord { object_indices: vec![object_index], rects: vec![rect] });
        }
        guard.insert(page_index, found);
    }

    pub fn add_highlight(&self, page_index: usize, rect: (f32, f32, f32, f32), color: (u8, u8, u8)) -> Result<(), CoreError> {
        let found = self.text_line_rects_in_rect(page_index, rect)?;
        let rects = if found.is_empty() { vec![rect] } else { found };
        if rects.is_empty() {
            return Err(CoreError::Annotation("No area to highlight".to_string()));
        }

        let mut page = self.page_at(page_index)?;
        self.ensure_highlights_loaded(page_index, &page);
        let fill = PdfColor::new(color.0, color.1, color.2, HIGHLIGHT_FILL_ALPHA);
        let mut object_indices = Vec::with_capacity(rects.len());
        for &(left, bottom, right, top) in &rects {
            let pdf_rect = PdfRect::new_from_values(bottom, left, top, right);
            let mut obj = PdfPagePathObject::new_rect(&self.inner, pdf_rect, None, None, Some(fill))
                .map_err(|e| CoreError::Annotation(e.to_string()))?;
            obj.set_blend_mode(PdfPageObjectBlendMode::Multiply)
                .map_err(|e| CoreError::Annotation(e.to_string()))?;
            let index = page.objects().len();
            page.objects_mut()
                .add_path_object(obj)
                .map_err(|e| CoreError::Annotation(e.to_string()))?;
            object_indices.push(index);
        }

        self.highlights
            .lock()
            .unwrap()
            .entry(page_index)
            .or_default()
            .push(HighlightRecord { object_indices, rects });
        Ok(())
    }

    // Edit mode's dashed-outline overlay reads this per visible page — the
    // in-memory registry recorded by add_highlight and add_drawing alike,
    // topped up by ensure_highlights_loaded for anything that survived a
    // save/reopen (highlights only — see HighlightRecord's doc comment for
    // why a pen stroke can't be recovered the same way).
    pub fn list_highlights(&self, page_index: usize) -> Vec<HighlightInfo> {
        let Ok(page) = self.page_at(page_index) else { return Vec::new() };
        self.ensure_highlights_loaded(page_index, &page);
        let guard = self.highlights.lock().unwrap();
        let Some(list) = guard.get(&page_index) else { return Vec::new() };
        list.iter()
            .enumerate()
            .map(|(highlight_index, record)| {
                let (mut l, mut b, mut r, mut t) = (f32::MAX, f32::MAX, f32::MIN, f32::MIN);
                for &(left, bottom, right, top) in &record.rects {
                    l = l.min(left);
                    b = b.min(bottom);
                    r = r.max(right);
                    t = t.max(top);
                }
                HighlightInfo { page_index, highlight_index, left_pt: l, bottom_pt: b, right_pt: r, top_pt: t, color: None }
            })
            .collect()
    }

    // highlight_index is a position within that page's current list (as
    // list_highlights just returned it) — always refetch after a delete
    // rather than reusing a stale index, since every later highlight on
    // that page shifts down by one.
    pub fn delete_highlight(&self, page_index: usize, highlight_index: usize) -> Result<(), CoreError> {
        let mut page = self.page_at(page_index)?;
        self.ensure_highlights_loaded(page_index, &page);
        let mut guard = self.highlights.lock().unwrap();
        let list = guard.entry(page_index).or_default();
        if highlight_index >= list.len() {
            return Err(CoreError::Annotation("No highlight at that index".to_string()));
        }
        let record = list.remove(highlight_index);
        Self::remove_objects_and_shift(&mut page, list, record.object_indices)
    }

    // Erase mode's direct click-to-delete fallback. The dashed-outline list
    // (list_highlights/ensure_highlights_loaded) only ever shows highlights
    // and pen strokes this app can actually recognize by signature — but
    // any other opaque vector content already on the page (a pen stroke
    // saved before DRAWING_STROKE_ALPHA existed, or ordinary pre-existing
    // PDF ink: a border, an underline, a diagram line) has no such
    // signature and never will, so it can never show an outline or appear
    // in that list. Clicking directly on it while Erase mode is on is
    // still an unambiguous, deliberate action, so this does a raw hit-test
    // against every Path object on the page instead — topmost (highest
    // index, drawn last) first, with a small tolerance around each one's
    // bounds so a thin line is still easy to land on — and deletes
    // whichever one the point falls inside, tracked or not. Returns false
    // (not an error) if nothing was under the point, so the frontend can
    // tell "clicked empty space" apart from a real failure.
    pub fn delete_object_at(&self, page_index: usize, x: f32, y: f32) -> Result<bool, CoreError> {
        let mut page = self.page_at(page_index)?;
        self.ensure_highlights_loaded(page_index, &page);

        const CLICK_TOLERANCE_PT: f32 = 3.0;
        let mut hit = None;
        {
            let objects = page.objects();
            for i in (0..objects.len()).rev() {
                let object = objects.get(i).map_err(|e| CoreError::Annotation(e.to_string()))?;
                if object.object_type() != PdfPageObjectType::Path {
                    continue;
                }
                let Ok(bounds) = object.bounds() else { continue };
                if x >= bounds.left().value - CLICK_TOLERANCE_PT
                    && x <= bounds.right().value + CLICK_TOLERANCE_PT
                    && y >= bounds.bottom().value - CLICK_TOLERANCE_PT
                    && y <= bounds.top().value + CLICK_TOLERANCE_PT
                {
                    hit = Some(i);
                    break;
                }
            }
        }
        let Some(object_index) = hit else { return Ok(false) };

        let mut guard = self.highlights.lock().unwrap();
        let list = guard.entry(page_index).or_default();
        let indices = match list.iter().position(|r| r.object_indices.contains(&object_index)) {
            Some(pos) => list.remove(pos).object_indices,
            None => vec![object_index],
        };
        Self::remove_objects_and_shift(&mut page, list, indices)?;
        Ok(true)
    }

    // Shared by delete_highlight and delete_object_at: removes the given
    // object indices from the page — highest first, so each removal's
    // "shift every later index down by one" correction can be applied
    // immediately without two removals interfering with each other — and
    // applies that same shift to every record still left in the registry.
    fn remove_objects_and_shift(
        page: &mut PdfPage,
        list: &mut Vec<HighlightRecord>,
        mut indices: Vec<usize>,
    ) -> Result<(), CoreError> {
        indices.sort_unstable_by(|a, b| b.cmp(a));
        for object_index in indices {
            page.objects_mut()
                .remove_object_at_index(object_index)
                .map_err(|e| CoreError::Annotation(e.to_string()))?;
            for other in list.iter_mut() {
                for oi in other.object_indices.iter_mut() {
                    if *oi > object_index {
                        *oi -= 1;
                    }
                }
            }
        }
        Ok(())
    }

    // Freehand stroke from the Pencil tool — points are already in that
    // page's own PDF coordinates (same system as add_highlight's rect),
    // sampled from the drag as it happened. Built as a single open polyline
    // (move to the first point, line to every point after), stroked only
    // (no fill) in the given color/width. Registers in the same highlights
    // registry add_highlight uses (see HighlightRecord's doc comment) so
    // Edit/Erase mode already cover pen strokes too, with no separate
    // registry/command/frontend plumbing needed.
    pub fn add_drawing(&self, page_index: usize, points: &[(f32, f32)], color: (u8, u8, u8), width_pt: f32) -> Result<(), CoreError> {
        if points.len() < 2 {
            return Err(CoreError::Annotation("Not enough points to draw".to_string()));
        }
        let mut page = self.page_at(page_index)?;
        self.ensure_highlights_loaded(page_index, &page);
        let stroke = PdfColor::new(color.0, color.1, color.2, DRAWING_STROKE_ALPHA);
        let (x0, y0) = points[0];
        let mut obj = PdfPagePathObject::new(
            &self.inner,
            PdfPoints::new(x0),
            PdfPoints::new(y0),
            Some(stroke),
            Some(PdfPoints::new(width_pt)),
            None,
        )
        .map_err(|e| CoreError::Annotation(e.to_string()))?;
        // Round, not the default miter/butt — a mitered corner on a dense
        // freehand path full of sharp mouse-move angles looks spiky, and a
        // butt cap would leave a visible gap at the very start/end of the
        // stroke. Best-effort: a stroke still draws fine without these.
        let _ = obj.set_line_join(PdfPageObjectLineJoin::Round);
        let _ = obj.set_line_cap(PdfPageObjectLineCap::Round);
        for &(x, y) in &points[1..] {
            obj.line_to(PdfPoints::new(x), PdfPoints::new(y))
                .map_err(|e| CoreError::Annotation(e.to_string()))?;
        }
        let object_index = page.objects().len();
        let added = page
            .objects_mut()
            .add_path_object(obj)
            .map_err(|e| CoreError::Annotation(e.to_string()))?;
        let bounds = added.bounds().map_err(|e| CoreError::Annotation(e.to_string()))?;
        let rect = (bounds.left().value, bounds.bottom().value, bounds.right().value, bounds.top().value);

        self.highlights
            .lock()
            .unwrap()
            .entry(page_index)
            .or_default()
            .push(HighlightRecord { object_indices: vec![object_index], rects: vec![rect] });
        Ok(())
    }

    // Collects every Text annotation we've added as a sticky note or bookmark —
    // leaves any other annotation type (possibly created by another tool) alone.
    pub fn list_annotations(&self) -> Vec<AnnotationInfo> {
        let mut out = Vec::new();
        // Walk indices directly (via page_at/`.get()`) rather than
        // `.pages().iter()` — that iterator stops at the first page that
        // fails to load, which would silently drop every later page's
        // annotations too (see the comment on page_at).
        for page_index in 0..self.page_count() {
            let Ok(page) = self.page_at(page_index) else { continue };
            for (annotation_index, annotation) in page.annotations().iter().enumerate() {
                if annotation.annotation_type() != PdfPageAnnotationType::Text {
                    continue;
                }
                let contents = annotation.contents().unwrap_or_default();
                let (kind, text) = match contents.strip_prefix(BOOKMARK_PREFIX) {
                    Some(rest) => ("bookmark".to_string(), rest.to_string()),
                    None => ("note".to_string(), contents),
                };
                let bounds = annotation.bounds().unwrap_or(PdfRect::ZERO);
                let created_at = annotation.creation_date().and_then(|d| parse_pdf_date(&d));
                out.push(AnnotationInfo {
                    page_index,
                    annotation_index,
                    kind,
                    text,
                    x_pt: bounds.left().value,
                    y_pt: bounds.bottom().value,
                    created_at,
                });
            }
        }
        out
    }

    pub fn delete_annotation(&self, page_index: usize, annotation_index: usize) -> Result<(), CoreError> {
        let mut page = self.page_at(page_index)?;
        let annotation = page
            .annotations_mut()
            .get(annotation_index)
            .map_err(|e| CoreError::Annotation(e.to_string()))?;
        page.annotations_mut()
            .delete_annotation(annotation)
            .map_err(|e| CoreError::Annotation(e.to_string()))
    }

    // Re-applies the "[!mark]" prefix when `kind` is "bookmark", so editing a
    // bookmark's label doesn't quietly turn it into a sticky note.
    pub fn update_annotation(&self, page_index: usize, annotation_index: usize, kind: &str, text: &str) -> Result<(), CoreError> {
        let mut page = self.page_at(page_index)?;
        let mut annotation = page
            .annotations_mut()
            .get(annotation_index)
            .map_err(|e| CoreError::Annotation(e.to_string()))?;
        let contents = if kind == "bookmark" { format!("{BOOKMARK_PREFIX}{text}") } else { text.to_string() };
        annotation
            .set_contents(&contents)
            .map_err(|e| CoreError::Annotation(e.to_string()))
    }

    pub fn search_text(
        &self,
        query: &str,
        match_case: bool,
        whole_word: bool,
        use_regex: bool,
    ) -> Result<Vec<SearchMatch>, CoreError> {
        if query.is_empty() {
            return Ok(vec![]);
        }
        let base_pattern = if use_regex { query.to_string() } else { regex::escape(query) };
        let pattern = if whole_word { format!(r"\b{}\b", base_pattern) } else { base_pattern };
        let re = regex::RegexBuilder::new(&pattern)
            .case_insensitive(!match_case)
            .build()
            .map_err(|e| CoreError::InvalidSearchPattern(e.to_string()))?;

        Ok(self
            .inner
            .pages()
            .iter()
            .enumerate()
            .filter_map(|(page_index, page)| {
                let raw = page.text().ok()?.all();
                // Replacing newlines with spaces keeps the byte length the same, so offsets stay valid.
                let text = raw.replace('\r', " ").replace('\n', " ");
                let matches: Vec<LineMatch> = re
                    .find_iter(&text)
                    .map(|m| build_line_match(&text, m.start(), m.end()))
                    .collect();
                if matches.is_empty() { None } else { Some(SearchMatch { page_index, matches }) }
            })
            .collect())
    }

    // Both the AI chat history and the AI-generated custom outline are
    // stored as standard PDF file attachments (/EmbeddedFiles) rather than
    // anything custom — pdfium has no general write access to document-level
    // structures like the real Outline tree, but attachments are a
    // first-class feature it fully supports creating, reading and deleting,
    // and they survive save() (FPDF_SaveAsCopy) like any other document
    // content. Looked up by name since pdfium only offers index-based
    // attachment access, not a find-by-name call.
    fn find_attachment_index(&self, name: &str) -> Option<PdfAttachmentIndex> {
        self.inner
            .attachments()
            .iter()
            .position(|a| a.name() == name)
            .map(|i| i as PdfAttachmentIndex)
    }

    // None means "nothing has ever been kept under this name" — distinct
    // from an empty value, which callers represent however they like (e.g.
    // the chat history frontend uses "[]").
    fn get_attachment(&self, name: &str) -> Option<String> {
        let index = self.find_attachment_index(name)?;
        let bytes = self.inner.attachments().get(index).ok()?.save_to_bytes().ok()?;
        String::from_utf8(bytes).ok()
    }

    // Replaces whatever was previously kept under this name (if any) with
    // `content`, verbatim — the caller owns the shape of this data, we just
    // store and retrieve bytes.
    fn set_attachment(&mut self, name: &str, content: &str) -> Result<(), CoreError> {
        if let Some(index) = self.find_attachment_index(name) {
            self.inner
                .attachments_mut()
                .delete_at_index(index)
                .map_err(|e| CoreError::Attachment(e.to_string()))?;
        }
        self.inner
            .attachments_mut()
            .create_attachment_from_bytes(name, content.as_bytes())
            .map(|_| ())
            .map_err(|e| CoreError::Attachment(e.to_string()))
    }

    // No-op (Ok) if nothing was ever kept under this name — "delete" always
    // succeeds.
    fn delete_attachment(&mut self, name: &str) -> Result<(), CoreError> {
        if let Some(index) = self.find_attachment_index(name) {
            self.inner
                .attachments_mut()
                .delete_at_index(index)
                .map_err(|e| CoreError::Attachment(e.to_string()))?;
        }
        Ok(())
    }

    pub fn get_chat_history(&self) -> Option<String> {
        self.get_attachment(CHAT_HISTORY_ATTACHMENT_NAME)
    }

    pub fn set_chat_history(&mut self, json: &str) -> Result<(), CoreError> {
        self.set_attachment(CHAT_HISTORY_ATTACHMENT_NAME, json)
    }

    pub fn delete_chat_history(&mut self) -> Result<(), CoreError> {
        self.delete_attachment(CHAT_HISTORY_ATTACHMENT_NAME)
    }

    // The custom outline is the app's own stand-in for documents that have
    // no real PDF Outline — pdfium's Outline (/Bookmark) API is read-only,
    // so we can't write one of those either. Stored as raw text, one entry
    // per line ("<level>\t<page>\t<title>", 1-based level and page) — both
    // generated by the AI and hand-edited by the user in the same format,
    // so there's no separate schema to keep in sync.
    pub fn get_custom_outline(&self) -> Option<String> {
        self.get_attachment(CUSTOM_OUTLINE_ATTACHMENT_NAME)
    }

    pub fn set_custom_outline(&mut self, raw: &str) -> Result<(), CoreError> {
        self.set_attachment(CUSTOM_OUTLINE_ATTACHMENT_NAME, raw)
    }

    pub fn delete_custom_outline(&mut self) -> Result<(), CoreError> {
        self.delete_attachment(CUSTOM_OUTLINE_ATTACHMENT_NAME)
    }
}

const SNIPPET_CONTEXT_BYTES: usize = 40;
const STICKY_NOTE_SIZE: f32 = 18.0;
const BOOKMARK_PREFIX: &str = "[!mark]";
const CHAT_HISTORY_ATTACHMENT_NAME: &str = "family_pdf_ai_chat.json";
const CUSTOM_OUTLINE_ATTACHMENT_NAME: &str = "family_pdf_custom_outline.txt";

// Shared render-config computation for render_page_png/render_page_rgba.
// rotation_degrees is only valid as 0/90/180/270; 90/270 swap width and height.
fn page_render_config(page: &PdfPage, dpi: f32, rotation_degrees: u16) -> PdfRenderConfig {
    let rotation = match rotation_degrees % 360 {
        90 => PdfPageRenderRotation::Degrees90,
        180 => PdfPageRenderRotation::Degrees180,
        270 => PdfPageRenderRotation::Degrees270,
        _ => PdfPageRenderRotation::None,
    };
    let swapped = matches!(rotation, PdfPageRenderRotation::Degrees90 | PdfPageRenderRotation::Degrees270);
    let (raw_w, raw_h) = (page.width().value, page.height().value);
    let (base_w, base_h) = if swapped { (raw_h, raw_w) } else { (raw_w, raw_h) };

    let target_width = ((base_w * dpi / 72.0) as i32).max(1);
    let target_height = ((base_h * dpi / 72.0) as i32).max(1);

    // do_rotate_constraints=false: target_width/height already account for the
    // rotation ourselves, so don't let the library swap them again.
    PdfRenderConfig::new()
        .set_target_width(target_width)
        .set_maximum_height(target_height)
        .rotate(rotation, false)
}

fn floor_char_boundary(s: &str, mut idx: usize) -> usize {
    while idx > 0 && !s.is_char_boundary(idx) { idx -= 1; }
    idx
}

fn ceil_char_boundary(s: &str, mut idx: usize) -> usize {
    while idx < s.len() && !s.is_char_boundary(idx) { idx += 1; }
    idx
}

fn build_line_match(text: &str, start: usize, end: usize) -> LineMatch {
    let snip_start = floor_char_boundary(text, start.saturating_sub(SNIPPET_CONTEXT_BYTES));
    let snip_end = ceil_char_boundary(text, (end + SNIPPET_CONTEXT_BYTES).min(text.len()));
    let snippet = &text[snip_start..snip_end];

    let leading_ws = snippet.len() - snippet.trim_start().len();
    let trimmed_end_len = snippet.trim_end().len();
    let snippet = &snippet[leading_ws..trimmed_end_len];

    // The frontend (JS) slices strings by UTF-16 code units, but the offsets
    // here are Rust &str byte offsets — multi-byte characters (e.g. 3 bytes per
    // Korean syllable) would throw the highlight off. Convert to a char count
    // within the snippet so it lines up with JS's slice(highlightStart, highlightEnd).
    let highlight_start_byte = ((start - snip_start).saturating_sub(leading_ws)).min(snippet.len());
    let highlight_end_byte = ((end - snip_start).saturating_sub(leading_ws)).min(snippet.len());

    LineMatch {
        highlight_start: snippet[..highlight_start_byte].chars().count(),
        highlight_end: snippet[..highlight_end_byte].chars().count(),
        snippet: snippet.to_string(),
    }
}
