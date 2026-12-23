use semver::Version;
use serde::{Deserialize, Serialize};
use std::time::Duration;

use super::registry::zip_name;
use super::version::parse_version;

#[derive(Deserialize)]
pub struct GhAsset {
    pub name: String,
    pub browser_download_url: String,
    #[serde(default)]
    pub digest: Option<String>,
    #[serde(default)]
    pub size: u64,
}

#[derive(Deserialize)]
pub struct GhRelease {
    pub tag_name: String,
    #[serde(default)]
    pub draft: bool,
    #[serde(default)]
    pub prerelease: bool,
    #[serde(default)]
    pub assets: Vec<GhAsset>,
}

#[derive(Clone, Serialize)]
pub struct Remote {
    pub version: String,
    pub tag: String,
    pub url: String,
    pub sha256: Option<String>,
    pub size: u64,
}

pub async fn fetch_releases(repo: &str) -> Result<Vec<GhRelease>, String> {
    let url = format!("https://api.github.com/repos/{}/releases?per_page=50", repo);
    let resp = reqwest::Client::new()
        .get(&url)
        .header("User-Agent", "family-installer")
        .header("Accept", "application/vnd.github+json")
        .timeout(Duration::from_secs(15))
        .send()
        .await
        .map_err(|e| format!("Release lookup failed: {}", e))?;
    if !resp.status().is_success() {
        return Err(format!("Release lookup failed: HTTP {}", resp.status()));
    }
    resp.json::<Vec<GhRelease>>()
        .await
        .map_err(|e| format!("Release parse failed: {}", e))
}

/// 태그가 "<앱>-..." 로 시작하면 그 앱 전용 태그다 (예: pdf-v0.0.1).
fn is_app_tag(tag: &str, app_key: &str) -> bool {
    let prefix = format!("{}-", app_key.to_lowercase());
    tag.to_lowercase().starts_with(&prefix)
}

/// 앱의 zip 을 가진 릴리즈 중 최신을 고른다.
/// 앱 전용 태그(<앱>-v...)가 하나라도 있으면 그 태그들 중에서만 고르고,
/// 없을 때만 나머지(전체 릴리즈 v... 등) 중에서 고른다. 각 묶음 안에서는 가장 높은 버전이다.
pub fn pick_latest(releases: &[GhRelease], app_key: &str, include_pre: bool) -> Option<Remote> {
    pick_best(releases, app_key, include_pre, true)
        .or_else(|| pick_best(releases, app_key, include_pre, false))
}

fn pick_best(releases: &[GhRelease], app_key: &str, include_pre: bool, app_tags: bool) -> Option<Remote> {
    let want = zip_name(app_key);
    let mut best: Option<(Version, Remote)> = None;
    for rel in releases {
        if rel.draft || (rel.prerelease && !include_pre) { continue; }
        if is_app_tag(&rel.tag_name, app_key) != app_tags { continue; }
        let Some(ver) = parse_version(&rel.tag_name) else { continue };
        let Some(asset) = rel.assets.iter().find(|a| a.name == want) else { continue };
        if best.as_ref().map_or(false, |(b, _)| *b >= ver) { continue; }
        let sha256 = asset
            .digest
            .as_deref()
            .and_then(|d| d.strip_prefix("sha256:"))
            .map(|h| h.to_lowercase());
        best = Some((
            ver.clone(),
            Remote {
                version: ver.to_string(),
                tag: rel.tag_name.clone(),
                url: asset.browser_download_url.clone(),
                sha256,
                size: asset.size,
            },
        ));
    }
    best.map(|(_, r)| r)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rel(tag: &str, zip: &str) -> GhRelease {
        GhRelease {
            tag_name: tag.to_string(),
            draft: false,
            prerelease: false,
            assets: vec![GhAsset { name: zip.to_string(), browser_download_url: format!("https://x/{}", tag), digest: None, size: 1 }],
        }
    }

    #[test]
    fn app_tags_win_over_higher_full_release() {
        let rels = vec![
            rel("v0.0.56", "family_pdf.zip"),
            rel("pdf-v0.0.1", "family_pdf.zip"),
            rel("pdf-v0.0.2", "family_pdf.zip"),
        ];
        assert_eq!(pick_latest(&rels, "pdf", false).unwrap().tag, "pdf-v0.0.2");
    }

    #[test]
    fn falls_back_to_full_release_without_app_tag() {
        let rels = vec![rel("v0.0.56", "family_bulletin.zip"), rel("v0.0.55", "family_bulletin.zip"), rel("pdf-v0.0.1", "family_pdf.zip")];
        assert_eq!(pick_latest(&rels, "bulletin", false).unwrap().tag, "v0.0.56");
    }

    #[test]
    fn other_apps_tags_are_not_mixed_in() {
        let rels = vec![rel("media-v0.0.2", "family_media.zip"), rel("v0.0.56", "family_pdf.zip")];
        assert_eq!(pick_latest(&rels, "pdf", false).unwrap().tag, "v0.0.56");
        assert_eq!(pick_latest(&rels, "media", false).unwrap().tag, "media-v0.0.2");
    }
}
