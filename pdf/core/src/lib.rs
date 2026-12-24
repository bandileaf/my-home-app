mod document;
mod embed;

pub use document::{AnnotationInfo, CoreError, Document, HighlightInfo, LineMatch, Metadata, OutlineNode, PageSize, SearchMatch};
pub use embed::{embed_attachment, META_ATTACHMENT_NAME};
