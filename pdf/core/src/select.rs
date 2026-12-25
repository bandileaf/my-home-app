use crate::document::{CoreError, Document};
use pdfium_render::prelude::PdfPageTextChars;
use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
pub struct SelectedText {
    pub text: String,
    pub rects: Vec<(f32, f32, f32, f32)>,
}

struct CharBox {
    index: usize,
    left: f32,
    bottom: f32,
    right: f32,
    top: f32,
}

fn distance_to_box(b: &CharBox, x: f32, y: f32) -> f32 {
    let dx = (b.left - x).max(0.0).max(x - b.right);
    let dy = (b.bottom - y).max(0.0).max(y - b.top);
    dx * dx + dy * dy
}

fn nearest_char(boxes: &[CharBox], x: f32, y: f32) -> Option<usize> {
    boxes
        .iter()
        .min_by(|a, b| distance_to_box(a, x, y).total_cmp(&distance_to_box(b, x, y)))
        .map(|b| b.index)
}

#[derive(Debug, Clone, Serialize)]
pub struct TextMark {
    pub page_index: usize,
    pub char_index: usize,
    pub rect: (f32, f32, f32, f32),
}

fn read_char_boxes(chars: &PdfPageTextChars<'_>) -> Vec<CharBox> {
    let mut boxes: Vec<CharBox> = Vec::new();
    for i in 0..chars.len() {
        let Ok(ch) = chars.get(i) else { continue };
        let Ok(b) = ch.loose_bounds() else { continue };
        let (left, bottom, right, top) = (b.left().value, b.bottom().value, b.right().value, b.top().value);
        if right <= left || top <= bottom {
            continue;
        }
        boxes.push(CharBox { index: i as usize, left, bottom, right, top });
    }
    boxes
}

fn collect_selection(chars: &PdfPageTextChars<'_>, boxes: &[CharBox], first: usize, last: usize) -> SelectedText {
    let mut out = String::new();
    for i in first..=last {
        if let Ok(ch) = chars.get(i as _) {
            if let Some(s) = ch.unicode_string() {
                out.push_str(&s);
            }
        }
    }
    let mut rects: Vec<(f32, f32, f32, f32)> = Vec::new();
    for b in boxes.iter().filter(|b| b.index >= first && b.index <= last) {
        let middle = (b.bottom + b.top) / 2.0;
        match rects.last_mut() {
            Some(line) if middle >= line.1 && middle <= line.3 => {
                line.0 = line.0.min(b.left);
                line.1 = line.1.min(b.bottom);
                line.2 = line.2.max(b.right);
                line.3 = line.3.max(b.top);
            }
            _ => rects.push((b.left, b.bottom, b.right, b.top)),
        }
    }
    SelectedText { text: out, rects }
}

impl Document {
    pub fn select_text(&self, page_index: usize, from: (f32, f32), to: (f32, f32)) -> Result<SelectedText, CoreError> {
        let page = self.page_at(page_index)?;
        let text = page.text().map_err(|e| CoreError::Render(e.to_string()))?;
        let chars = text.chars();
        let boxes = read_char_boxes(&chars);
        let (Some(a), Some(b)) = (nearest_char(&boxes, from.0, from.1), nearest_char(&boxes, to.0, to.1)) else {
            return Ok(SelectedText { text: String::new(), rects: Vec::new() });
        };
        let (first, last) = if a <= b { (a, b) } else { (b, a) };
        Ok(collect_selection(&chars, &boxes, first, last))
    }

    pub fn locate_text_mark(&self, page_index: usize, point: (f32, f32)) -> Result<Option<TextMark>, CoreError> {
        let page = self.page_at(page_index)?;
        let text = page.text().map_err(|e| CoreError::Render(e.to_string()))?;
        let boxes = read_char_boxes(&text.chars());
        let Some(index) = nearest_char(&boxes, point.0, point.1) else { return Ok(None) };
        let b = boxes.iter().find(|b| b.index == index).ok_or_else(|| CoreError::Render("character box missing".to_string()))?;
        Ok(Some(TextMark { page_index, char_index: index, rect: (b.left, b.bottom, b.right, b.top) }))
    }

    pub fn select_char_range(&self, page_index: usize, first: Option<usize>, last: Option<usize>) -> Result<SelectedText, CoreError> {
        let page = self.page_at(page_index)?;
        let text = page.text().map_err(|e| CoreError::Render(e.to_string()))?;
        let chars = text.chars();
        let count = chars.len() as usize;
        if count == 0 {
            return Ok(SelectedText { text: String::new(), rects: Vec::new() });
        }
        let first = first.unwrap_or(0);
        let last = last.unwrap_or(count - 1).min(count - 1);
        if first > last {
            return Ok(SelectedText { text: String::new(), rects: Vec::new() });
        }
        Ok(collect_selection(&chars, &read_char_boxes(&chars), first, last))
    }
}
