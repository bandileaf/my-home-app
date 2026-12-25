mod document;
mod embed;
mod extract;
mod links;
mod page_box;
mod select;
mod merge;
mod textbox;

pub use document::{AnnotationInfo, CoreError, Document, HighlightInfo, LineMatch, Metadata, OutlineNode, PageSize, SearchMatch};
pub use embed::{embed_attachment, META_ATTACHMENT_NAME};
pub use extract::extract_page;
pub use links::PageLink;
pub use select::{SelectedText, TextMark};
pub use merge::merge_documents;
pub use textbox::{extract_text_boxes, measure_text, write_text_boxes, ExtractedTextBoxes, TextBox};
