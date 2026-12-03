use pdfium_render::prelude::*;
use serde::Serialize;
use std::path::Path;
use std::sync::OnceLock;
use thiserror::Error;

static PDFIUM: OnceLock<Pdfium> = OnceLock::new();

// 실행 파일과 같은 폴더를 우선 탐색 (배포 시 exe 옆에 pdfium.dll/libpdfium.so를 둔다).
fn exe_dir() -> std::path::PathBuf {
    std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|p| p.to_path_buf()))
        .unwrap_or_else(|| std::path::PathBuf::from("."))
}

// Pdfium 바인딩을 프로세스 전역에서 한 번만 로드해서 'static 참조로 공유한다.
// 이렇게 하면 PdfDocument<'static>을 그대로 구조체에 담아 Tauri AppState / Mutex에
// 보관할 수 있어 self-referential 구조 없이 여러 명령 호출에서 재사용 가능하다.
fn engine() -> &'static Pdfium {
    PDFIUM.get_or_init(|| {
        let dir = exe_dir();
        let bindings = Pdfium::bind_to_library(Pdfium::pdfium_platform_library_name_at_path(&dir))
            .or_else(|_| Pdfium::bind_to_system_library())
            .expect(
                "Could not find the pdfium library. Place pdfium.dll (Windows) or \
                 libpdfium.so (Linux) next to the executable.",
            );
        Pdfium::new(bindings)
    })
}

#[derive(Debug, Error)]
pub enum CoreError {
    #[error("Could not open PDF file: {0}")]
    Open(String),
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
}

// 포인트(1/72인치) 단위 페이지 크기 — 연속 스크롤 뷰어가 각 페이지를 실제로
// 렌더링하기 전에도 미리 높이를 계산해 스크롤 영역 전체 크기를 잡을 수 있게 해준다.
// 대부분의 PDF는 모든 페이지 크기가 동일하므로, 0번 페이지 크기 하나만 받아와
// 문서 전체에 재사용한다.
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

// 검색어와 일치한 한 지점 — snippet은 그 지점 앞뒤 문맥을 포함한 짧은 한 줄이고,
// highlightStart/End는 그 snippet 안에서 실제로 일치한 구간의 문자(char) 범위(하이라이트용) —
// 바이트 범위가 아니다. 프론트(JS)의 String.slice가 UTF-16 코드유닛 기준이라 맞춰줬다.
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

// 포스트잇/북마크 둘 다 같은 Text annotation으로 만들고, contents 맨 앞의
// "[!mark]" 접두어로만 구분한다(PDF 스펙에 북마크 전용 필드가 없어서) —
// 프론트에는 그 접두어를 뗀 text와 "bookmark"/"note" 구분만 넘긴다.
#[derive(Debug, Serialize, Clone)]
pub struct AnnotationInfo {
    #[serde(rename = "pageIndex")]
    pub page_index: usize,
    #[serde(rename = "annotationIndex")]
    pub annotation_index: usize,
    pub kind: String,
    pub text: String,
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

// first_child()/next_sibling()는 소유권을 넘겨주므로 참조로 돌지 않고
// Option<PdfBookmark>를 그대로 받아 체인을 따라간다.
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

pub struct Document {
    inner: PdfDocument<'static>,
}

impl Document {
    pub fn open(path: &Path) -> Result<Self, CoreError> {
        let inner = engine()
            .load_pdf_from_file(path, None)
            .map_err(|e| CoreError::Open(e.to_string()))?;
        Ok(Self { inner })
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
        self.inner
            .pages()
            .iter()
            .nth(page_index)
            .ok_or(CoreError::PageOutOfRange(page_index))
    }

    pub fn page_size(&self, page_index: usize) -> Result<PageSize, CoreError> {
        let page = self.page_at(page_index)?;
        Ok(PageSize { width: page.width().value, height: page.height().value })
    }

    /// 뷰어 본문/썸네일이 쓰는 PNG 인코딩 경로.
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

    /// 인쇄용 경로 — PNG로 압축했다 다시 풀 필요 없이, GDI에 바로 넘길 수 있는
    /// (너비, 높이, RGBA 바이트)를 돌려준다.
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

    // x_pt/y_pt는 그 페이지 자신의(회전 적용 전) PDF 좌표 — 왼쪽 아래가 원점,
    // 위로 갈수록 y가 커진다. 프론트가 지금 보고 있는 회전/dpi를 역산해서
    // 이 좌표로 넘겨준다. 아이콘 한 변 길이만큼의 정사각형을 클릭한 지점에
    // 겹치게(세로 중앙 정렬) 두고, 페이지 밖으로 나가지 않게 clamp한다.
    pub fn add_text_annotation(&self, page_index: usize, x_pt: f32, y_pt: f32, text: &str) -> Result<(), CoreError> {
        let mut page = self.page_at(page_index)?;
        let size = STICKY_NOTE_SIZE;
        let width_pt = page.width().value;
        let height_pt = page.height().value;
        let left = x_pt.clamp(0.0, (width_pt - size).max(0.0));
        let bottom = (y_pt - size / 2.0).clamp(0.0, (height_pt - size).max(0.0));
        let bounds = PdfRect::new_from_values(bottom, left, bottom + size, left + size);

        let mut annotation = page
            .annotations_mut()
            .create_text_annotation(text)
            .map_err(|e| CoreError::Annotation(e.to_string()))?;
        annotation
            .set_bounds(bounds)
            .map_err(|e| CoreError::Annotation(e.to_string()))?;
        Ok(())
    }

    pub fn save(&self, path: &Path) -> Result<(), CoreError> {
        self.inner.save_to_file(path).map_err(|e| CoreError::Save(e.to_string()))
    }

    // 우클릭한 지점 근처 한 "줄"의 텍스트를 뽑아 북마크 라벨로 쓰고, 그 줄의
    // 오른쪽 끝(페이지 끝)에 마크 아이콘을 둔다. y_pt는 add_text_annotation과
    // 같은 좌표계(페이지 자신의, 왼쪽 아래 원점). 아이콘 x는 width_pt를 그대로
    // 넘겨서 add_text_annotation의 clamp가 알아서 오른쪽 끝에 붙이게 한다.
    pub fn add_bookmark(&self, page_index: usize, y_pt: f32) -> Result<String, CoreError> {
        const LINE_BAND: f32 = 7.0;
        let page = self.page_at(page_index)?;
        let width_pt = page.width().value;
        let rect = PdfRect::new_from_values((y_pt - LINE_BAND).max(0.0), 0.0, y_pt + LINE_BAND, width_pt);
        let line_text = page.text().map_err(|e| CoreError::Render(e.to_string()))?.inside_rect(rect);
        let line_text = line_text.trim().to_string();

        self.add_text_annotation(page_index, width_pt, y_pt, &format!("{BOOKMARK_PREFIX}{line_text}"))?;
        Ok(line_text)
    }

    // 포스트잇/북마크로 추가한 Text annotation을 전부 모아 온다 — 다른 도구가
    // 만들었을 수 있는 다른 종류의 annotation은 건드리지 않는다.
    pub fn list_annotations(&self) -> Vec<AnnotationInfo> {
        let mut out = Vec::new();
        for (page_index, page) in self.inner.pages().iter().enumerate() {
            for (annotation_index, annotation) in page.annotations().iter().enumerate() {
                if annotation.annotation_type() != PdfPageAnnotationType::Text {
                    continue;
                }
                let contents = annotation.contents().unwrap_or_default();
                let (kind, text) = match contents.strip_prefix(BOOKMARK_PREFIX) {
                    Some(rest) => ("bookmark".to_string(), rest.to_string()),
                    None => ("note".to_string(), contents),
                };
                out.push(AnnotationInfo { page_index, annotation_index, kind, text });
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
                // 줄바꿈을 공백으로 바꿔도 바이트 길이가 같아 오프셋이 그대로 유효하다.
                let text = raw.replace('\r', " ").replace('\n', " ");
                let matches: Vec<LineMatch> = re
                    .find_iter(&text)
                    .map(|m| build_line_match(&text, m.start(), m.end()))
                    .collect();
                if matches.is_empty() { None } else { Some(SearchMatch { page_index, matches }) }
            })
            .collect())
    }
}

const SNIPPET_CONTEXT_BYTES: usize = 40;
const STICKY_NOTE_SIZE: f32 = 18.0;
const BOOKMARK_PREFIX: &str = "[!mark]";

// render_page_png/render_page_rgba가 공유하는 렌더 설정 계산. rotation_degrees는
// 0/90/180/270만 유효하며, 90/270일 때는 가로/세로가 뒤바뀐다.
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

    // do_rotate_constraints=false: target_width/height는 이미 회전을 반영해
    // 직접 계산해뒀으므로, 라이브러리가 제약을 다시 뒤바꾸지 않게 한다.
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

    // 프론트(JS)는 문자열을 UTF-16 코드유닛 기준으로 slice하는데, 여기서 쓰는
    // 바이트 오프셋은 Rust &str 기준이라 한글처럼 1글자가 3바이트인 문자가
    // 섞이면 하이라이트 위치가 엉뚱하게 밀린다. snippet 안에서의 "문자 개수"로
    // 환산해서 보내야 JS의 slice(highlightStart, highlightEnd)와 맞는다.
    let highlight_start_byte = ((start - snip_start).saturating_sub(leading_ws)).min(snippet.len());
    let highlight_end_byte = ((end - snip_start).saturating_sub(leading_ws)).min(snippet.len());

    LineMatch {
        highlight_start: snippet[..highlight_start_byte].chars().count(),
        highlight_end: snippet[..highlight_end_byte].chars().count(),
        snippet: snippet.to_string(),
    }
}
