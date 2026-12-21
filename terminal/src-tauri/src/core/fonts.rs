use serde::Serialize;
use std::collections::BTreeMap;

#[derive(Serialize)]
pub struct FontFamily {
    pub name: String,
    pub monospaced: bool,
    // 한국어 이름이 있는 글꼴만 (예: Malgun Gothic -> 맑은 고딕). 목록 표시와 찾기에만 쓴다
    pub korean: Option<String>,
}

pub fn list_families() -> Vec<FontFamily> {
    let mut db = fontdb::Database::new();
    db.load_system_fonts();
    let mut families: BTreeMap<String, (bool, Option<String>)> = BTreeMap::new();
    for face in db.faces() {
        // CSS 에서 그대로 쓸 수 있도록 영문 이름을 우선한다
        let name = face
            .families
            .iter()
            .find(|(_, lang)| lang.primary_language() == "English")
            .or_else(|| face.families.first());
        if let Some((name, _)) = name {
            if !name.starts_with('@') {
                let entry = families.entry(name.clone()).or_insert((false, None));
                entry.0 |= face.monospaced;
                if entry.1.is_none() {
                    entry.1 = face
                        .families
                        .iter()
                        .find(|(_, lang)| lang.primary_language() == "Korean")
                        .map(|(n, _)| n.clone());
                }
            }
        }
    }
    families
        .into_iter()
        .map(|(name, (monospaced, korean))| FontFamily { name, monospaced, korean })
        .collect()
}
