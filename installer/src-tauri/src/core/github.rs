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

/// 앱의 zip 을 가진 릴리즈 중 가장 높은 버전을 고른다. 태그 형식은 가리지 않는다.
pub fn pick_latest(releases: &[GhRelease], app_key: &str, include_pre: bool) -> Option<Remote> {
    let want = zip_name(app_key);
    let mut best: Option<(Version, Remote)> = None;
    for rel in releases {
        if rel.draft || (rel.prerelease && !include_pre) { continue; }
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
