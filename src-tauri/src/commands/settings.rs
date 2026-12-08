//! App-wide preferences from the Settings screen that the backend must enforce: parallel jobs
//! and hardware encoding. They can only lower what the license allows, never raise it.

use crate::error::{AppError, AppResult};
use crate::jobs::{JobQueue, ToolId};
use crate::license::{Limits, LicenseManager};
use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::RwLock;
use tauri::{AppHandle, Manager, State};

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct AppPrefs {
    /// Jobs at the same time; None = as many as the license allows.
    pub parallel_jobs: Option<usize>,
    /// Use the graphics card for H.264 when the license allows it.
    pub hardware_encoding: bool,
}

impl Default for AppPrefs {
    fn default() -> Self {
        Self { parallel_jobs: None, hardware_encoding: true }
    }
}

impl AppPrefs {
    /// The license limits, lowered by the user's choices.
    pub fn apply(&self, mut limits: Limits) -> Limits {
        limits.hardware_encoding &= self.hardware_encoding;
        limits.max_parallel = self.parallel_jobs.map_or(limits.max_parallel, |n| n.clamp(1, limits.max_parallel));
        limits
    }
}

#[derive(Default)]
pub struct Prefs(RwLock<AppPrefs>);

impl Prefs {
    pub fn get(&self) -> AppPrefs {
        self.0.read().unwrap().clone()
    }
}

fn path(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|d| d.join("app.json"))
}

pub fn load(app: &AppHandle) -> Prefs {
    let p = path(app).and_then(|p| std::fs::read(p).ok()).and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default();
    Prefs(RwLock::new(p))
}

/// License limits for a tool with the user's preferences applied. Use this, not `limits_for`.
pub fn effective_limits(app: &AppHandle, tool: ToolId) -> Limits {
    let limits = app.state::<LicenseManager>().limits_for(tool, chrono::Utc::now());
    app.state::<Prefs>().0.read().unwrap().apply(limits)
}

/// Free plan: counts `n` uses of `tool` today, or refuses with a "Plan limit:" error.
pub fn take_daily(app: &AppHandle, tool: ToolId, n: u32) -> crate::error::AppResult<()> {
    let limit = effective_limits(app, tool).daily;
    let day = crate::license::daily::day_of(app.state::<LicenseManager>().clock(chrono::Utc::now()));
    app.state::<crate::license::daily::DailyUsage>().take(tool, n, limit, &day)
}

/// Uses left today in `tool` (None = no daily limit).
#[tauri::command]
pub fn daily_left(app: AppHandle, tool: ToolId) -> Option<u32> {
    let limit = effective_limits(&app, tool).daily?;
    let day = crate::license::daily::day_of(app.state::<LicenseManager>().clock(chrono::Utc::now()));
    Some(limit.saturating_sub(app.state::<crate::license::daily::DailyUsage>().used(tool, &day)))
}

/// Parallel jobs for the queue: the license maximum, lowered by the preference.
pub fn max_parallel(app: &AppHandle) -> usize {
    let lic = app.state::<LicenseManager>().max_parallel(chrono::Utc::now());
    app.state::<Prefs>().0.read().unwrap().parallel_jobs.map_or(lic, |n| n.clamp(1, lic))
}

/// Brings the job queue in line with the license and preferences.
pub fn sync_queue(app: &AppHandle) {
    let (queue, wanted) = (app.state::<JobQueue>(), max_parallel(app));
    if queue.max_parallel() != wanted {
        queue.set_max_parallel(wanted);
    }
}

#[tauri::command]
pub fn app_prefs(prefs: State<'_, Prefs>) -> AppPrefs {
    prefs.0.read().unwrap().clone()
}

#[tauri::command]
pub fn set_app_prefs(app: AppHandle, prefs: AppPrefs) -> AppResult<AppPrefs> {
    if prefs.parallel_jobs.is_some_and(|n| !(1..=16).contains(&n)) {
        return Err(AppError::InvalidOptions("parallel jobs must be between 1 and 16".into()));
    }
    let p = path(&app).ok_or_else(|| AppError::Other("no settings folder".into()))?;
    if let Some(dir) = p.parent() {
        std::fs::create_dir_all(dir)?;
    }
    std::fs::write(&p, serde_json::to_vec_pretty(&prefs).map_err(|e| AppError::Other(e.to_string()))?)?;
    *app.state::<Prefs>().0.write().unwrap() = prefs.clone();
    sync_queue(&app);
    Ok(prefs)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prefs_only_lower_the_license() {
        let paid = Limits::paid();
        let all = AppPrefs::default().apply(paid.clone());
        assert_eq!(all.max_parallel, paid.max_parallel);
        assert_eq!(all.hardware_encoding, paid.hardware_encoding);

        let lowered = AppPrefs { parallel_jobs: Some(1), hardware_encoding: false }.apply(paid.clone());
        assert_eq!(lowered.max_parallel, 1);
        assert!(!lowered.hardware_encoding);

        // Asking for more than the license allows changes nothing.
        let free = AppPrefs { parallel_jobs: Some(8), hardware_encoding: true }.apply(Limits::free());
        assert_eq!(free.max_parallel, Limits::free().max_parallel);
        assert!(!free.hardware_encoding);
    }

    #[test]
    fn old_or_partial_files_load() {
        let p: AppPrefs = serde_json::from_str("{}").unwrap();
        assert_eq!(p, AppPrefs::default());
    }
}
