use crate::document::{CoreError, Document};

impl Document {
    pub fn page_origin(&self, page_index: usize) -> Result<(f32, f32), CoreError> {
        let page = self.page_at(page_index)?;
        let boundaries = page.boundaries();
        let origin = boundaries
            .crop()
            .or_else(|_| boundaries.media())
            .map(|b| (b.bounds.left().value, b.bounds.bottom().value))
            .unwrap_or((0.0, 0.0));
        Ok(origin)
    }
}
