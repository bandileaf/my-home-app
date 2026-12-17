use serde::Serialize;
use std::collections::BTreeMap;

#[derive(Serialize)]
pub struct FontFamily {
    pub name: String,
    pub monospaced: bool,
}

pub fn list_families() -> Vec<FontFamily> {
    let mut db = fontdb::Database::new();
    db.load_system_fonts();
    let mut families: BTreeMap<String, bool> = BTreeMap::new();
    for face in db.faces() {
        // CSS 에서 그대로 쓸 수 있도록 영문 이름을 우선한다
        let name = face
            .families
            .iter()
            .find(|(_, lang)| lang.primary_language() == "English")
            .or_else(|| face.families.first());
        if let Some((name, _)) = name {
            if !name.starts_with('@') {
                *families.entry(name.clone()).or_insert(false) |= face.monospaced;
            }
        }
    }
    families
        .into_iter()
        .map(|(name, monospaced)| FontFamily { name, monospaced })
        .collect()
}
