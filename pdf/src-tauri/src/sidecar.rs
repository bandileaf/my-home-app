use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};

// The AI panel's Keep/Outline data, stored next to the PDF instead of inside
// it when readonly_file is true (see session.rs) — so the original file's
// bytes are never touched by these two features, avoiding pdfium's
// full-re-encode Save entirely for them.
#[derive(Default, Serialize, Deserialize, Clone)]
pub struct SidecarData {
    #[serde(default)]
    pub chat_history: Option<String>,
    #[serde(default)]
    pub custom_outline: Option<String>,
    // Bookmarks + sticky notes, stored here instead of as a real pdfium Text
    // annotation when meta_all_record is true (see session.rs).
    #[serde(default)]
    pub annotations: Vec<SidecarAnnotation>,
    // Highlights + pencil strokes, stored here instead of as real pdfium page
    // content objects when meta_all_record is true. One type for both, same
    // reason the in-memory pdfium-side `highlights` registry in core::Document
    // doesn't split them either — a pencil stroke is just a highlight-shaped
    // record with points instead of rects.
    #[serde(default)]
    pub marks: Vec<SidecarMark>,
    #[serde(default)]
    pub text_boxes: Vec<SidecarTextBox>,
}

#[derive(Serialize, Deserialize, Clone)]
pub struct SidecarTextBox {
    pub id: u32,
    pub page_index: usize,
    pub left_pt: f32,
    pub top_pt: f32,
    pub text: String,
    pub size_pt: f32,
    pub color: (u8, u8, u8),
}

#[derive(Serialize, Deserialize, Clone)]
pub struct SidecarAnnotation {
    pub id: u64,
    pub page_index: usize,
    pub kind: String, // "bookmark" | "note"
    pub text: String,
    pub x_pt: f32,
    pub y_pt: f32,
    pub created_at: Option<i64>,
}

#[derive(Serialize, Deserialize, Clone)]
pub struct SidecarMark {
    pub id: u64,
    pub page_index: usize,
    pub kind: String, // "highlight" | "drawing"
    #[serde(default)]
    pub rects: Vec<(f32, f32, f32, f32)>, // highlight: one per touched line
    #[serde(default)]
    pub points: Vec<(f32, f32)>, // drawing: the stroke's polyline
    pub color: (u8, u8, u8),
    pub width_pt: Option<f32>, // drawing only
    pub created_at: Option<i64>,
}

impl SidecarMark {
    // The combined bounding box over rects (highlight) or points (drawing) —
    // whichever this mark actually uses, the other is always empty. Same
    // shape core::Document::list_highlights computes from a HighlightRecord's
    // rects, so a merged-in sidecar entry fits the same HighlightInfo bbox.
    pub fn bounds(&self) -> (f32, f32, f32, f32) {
        let (mut l, mut b, mut r, mut t) = (f32::MAX, f32::MAX, f32::MIN, f32::MIN);
        for &(left, bottom, right, top) in &self.rects {
            l = l.min(left);
            b = b.min(bottom);
            r = r.max(right);
            t = t.max(top);
        }
        for &(x, y) in &self.points {
            l = l.min(x);
            b = b.min(y);
            r = r.max(x);
            t = t.max(y);
        }
        (l, b, r, t)
    }
}

// Current time as nanoseconds since the epoch — good enough as a stable id
// for a single app's own session-scale usage; collisions would need two
// adds to land in the same nanosecond.
pub fn new_id() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos() as u64)
        .unwrap_or(0)
}

// Erase mode's direct-click fallback for a sidecar-backed pencil stroke —
// mirrors core::Document::delete_object_at's bounds-with-tolerance hit test,
// but against a polyline instead of an object's bounding box, since a
// stroke's own bounds can be much larger than the thin line itself.
pub fn point_near_polyline(x: f32, y: f32, points: &[(f32, f32)], tolerance: f32) -> bool {
    if points.len() < 2 {
        return points.iter().any(|&(px, py)| (px - x).hypot(py - y) <= tolerance);
    }
    points.windows(2).any(|w| {
        let (x1, y1) = w[0];
        let (x2, y2) = w[1];
        let (dx, dy) = (x2 - x1, y2 - y1);
        let len_sq = dx * dx + dy * dy;
        let t = if len_sq <= f32::EPSILON { 0.0 } else { (((x - x1) * dx + (y - y1) * dy) / len_sq).clamp(0.0, 1.0) };
        let (cx, cy) = (x1 + t * dx, y1 + t * dy);
        (cx - x).hypot(cy - y) <= tolerance
    })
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
