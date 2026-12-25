use crate::document::{CoreError, Document};
use pdfium_render::prelude::*;
use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PageLink {
    pub rect: (f32, f32, f32, f32),
    pub page_index: Option<usize>,
    pub uri: Option<String>,
}

impl Document {
    pub fn list_page_links(&self, page_index: usize) -> Result<Vec<PageLink>, CoreError> {
        let (origin_x, origin_y) = self.page_origin(page_index)?;
        let page = self.page_at(page_index)?;
        let mut found = Vec::new();
        for link in page.links().iter() {
            let Ok(rect) = link.rect() else { continue };
            let mut target_page = None;
            let mut uri = None;
            if let Some(action) = link.action() {
                match action.action_type() {
                    PdfActionType::Uri => {
                        uri = action.as_uri_action().and_then(|a| a.uri().ok());
                    }
                    PdfActionType::GoToDestinationInSameDocument => {
                        target_page = action
                            .as_local_destination_action()
                            .and_then(|a| a.destination().ok())
                            .and_then(|d| d.page_index().ok())
                            .map(|i| i as usize);
                    }
                    _ => {}
                }
            }
            if target_page.is_none() && uri.is_none() {
                target_page = link.destination().and_then(|d| d.page_index().ok()).map(|i| i as usize);
            }
            if target_page.is_none() && uri.is_none() {
                continue;
            }
            found.push(PageLink {
                rect: (rect.left().value - origin_x, rect.bottom().value - origin_y, rect.right().value - origin_x, rect.top().value - origin_y),
                page_index: target_page,
                uri,
            });
        }
        Ok(found)
    }
}
