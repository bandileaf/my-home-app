mod document;
mod embed;
mod merge;

pub use document::{AnnotationInfo, CoreError, Document, HighlightInfo, LineMatch, Metadata, OutlineNode, PageSize, SearchMatch};
pub use embed::{embed_attachment, META_ATTACHMENT_NAME};
pub use merge::merge_documents;
