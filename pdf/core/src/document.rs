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
                "pdfium 라이브러리를 찾을 수 없습니다. 실행 파일과 같은 폴더에 \
                 pdfium.dll(Windows) 또는 libpdfium.so(Linux)를 배치하세요.",
            );
        Pdfium::new(bindings)
    })
}

#[derive(Debug, Error)]
pub enum CoreError {
    #[error("PDF 파일을 열 수 없습니다: {0}")]
    Open(String),
    #[error("페이지 번호가 범위를 벗어났습니다: {0}")]
    PageOutOfRange(usize),
    #[error("페이지 렌더링에 실패했습니다: {0}")]
    Render(String),
}

#[derive(Debug, Serialize)]
pub struct Metadata {
    pub title: Option<String>,
    pub author: Option<String>,
    #[serde(rename = "pageCount")]
    pub page_count: usize,
}

#[derive(Debug, Serialize)]
pub struct SearchMatch {
    #[serde(rename = "pageIndex")]
    pub page_index: usize,
    pub snippet: String,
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

    /// dpi 기준으로 페이지를 PNG로 렌더링한다. 뷰어의 본문 페이지와 썸네일이
    /// dpi 값만 다르게 주고 동일한 경로를 공유한다.
    pub fn render_page_png(&self, page_index: usize, dpi: f32) -> Result<Vec<u8>, CoreError> {
        let page = self.page_at(page_index)?;

        let target_width = ((page.width().value * dpi / 72.0) as i32).max(1);
        let target_height = ((page.height().value * dpi / 72.0) as i32).max(1);

        let render_config = PdfRenderConfig::new()
            .set_target_width(target_width)
            .set_maximum_height(target_height);

        let bitmap = page
            .render_with_config(&render_config)
            .map_err(|e| CoreError::Render(e.to_string()))?;

        let image = bitmap
            .as_image()
            .map_err(|e| CoreError::Render(e.to_string()))?;

        let mut buf = std::io::Cursor::new(Vec::new());
        image
            .write_to(&mut buf, image::ImageFormat::Png)
            .map_err(|e| CoreError::Render(e.to_string()))?;

        Ok(buf.into_inner())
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

    pub fn search_text(&self, query: &str) -> Vec<SearchMatch> {
        let query_lower = query.to_lowercase();
        self.inner
            .pages()
            .iter()
            .enumerate()
            .filter_map(|(page_index, page)| {
                let text = page.text().ok()?.all();
                if text.to_lowercase().contains(&query_lower) {
                    Some(SearchMatch { page_index, snippet: text })
                } else {
                    None
                }
            })
            .collect()
    }
}
