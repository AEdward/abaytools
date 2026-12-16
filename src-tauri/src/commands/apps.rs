//! "More apps by Abay Tools": the list of downloadable apps from abaytools.com, so a new app
//! shows up in every installed app without an update. Read-only GET; the window keeps a copy
//! and has a built-in list for when it is offline.

use crate::error::{AppError, AppResult};
use serde::{Deserialize, Serialize};
use std::time::Duration;

const CATALOG: &str = "https://abaytools.com/api/apps";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CatalogApp {
    pub slug: String,
    pub name: String,
    pub description: String,
    pub icon: String,
    pub page: String,
    pub download: String,
}

#[derive(Deserialize)]
struct Answer {
    apps: Vec<CatalogApp>,
}

/// Only links to our own site are passed on.
fn ours(url: &str) -> bool {
    url.starts_with("https://abaytools.com/") || url.starts_with("https://downloads.abaytools.com/")
}

pub fn parse(json: &str) -> AppResult<Vec<CatalogApp>> {
    let a: Answer = serde_json::from_str(json).map_err(|_| AppError::Other("Unexpected app list.".into()))?;
    Ok(a.apps.into_iter().filter(|x| ours(&x.page) && ours(&x.download) && (x.icon.is_empty() || ours(&x.icon))).take(100).collect())
}

#[tauri::command]
pub async fn more_apps() -> AppResult<Vec<CatalogApp>> {
    let client = reqwest::Client::builder().timeout(Duration::from_secs(8)).build().map_err(|e| AppError::Other(e.to_string()))?;
    let res = client.get(CATALOG).send().await.map_err(|e| AppError::Other(e.to_string()))?;
    if !res.status().is_success() {
        return Err(AppError::Other(format!("app list: HTTP {}", res.status())));
    }
    parse(&res.text().await.map_err(|e| AppError::Other(e.to_string()))?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_only_our_links() {
        let json = r#"{"apps":[
          {"slug":"a","name":"A","description":"","icon":"https://abaytools.com/brand/a.svg","page":"https://abaytools.com/a","download":"https://downloads.abaytools.com/a/a.exe"},
          {"slug":"b","name":"B","description":"","icon":"","page":"https://evil.example/b","download":"https://downloads.abaytools.com/b.exe"}
        ]}"#;
        let l = parse(json).unwrap();
        assert_eq!(l.len(), 1);
        assert_eq!(l[0].slug, "a");
        assert!(parse("nope").is_err());
    }
}
