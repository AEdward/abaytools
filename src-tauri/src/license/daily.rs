//! Free plan: a daily number of uses per app (one file, recording or screenshot = one use).
//! The same numbers apply on the website's free online tools. Paid plans have no daily limit.
//! Days follow the computer's local date, from the license clock that never runs backwards.

use crate::error::{AppError, AppResult};
use crate::jobs::ToolId;
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::Mutex;

/// Free uses per day, per app (pricing decision 2026-12-08, "generous").
pub fn free_daily(tool: ToolId) -> u32 {
    match tool {
        ToolId::Video => 10,
        ToolId::Image => 50,
        ToolId::Docs => 20,
        ToolId::Pdf => 20,
        ToolId::Compress => 10,
        ToolId::Recorder => 5,
        ToolId::Screenshot => 50,
        ToolId::Audio => 20,
    }
}

#[derive(Debug, Default, Clone, PartialEq, Serialize, Deserialize)]
pub struct Usage {
    /// "2026-12-08"; counts reset when the day changes.
    pub day: String,
    pub counts: BTreeMap<String, u32>,
}

impl Usage {
    pub fn used(&self, tool: ToolId, day: &str) -> u32 {
        if self.day == day { self.counts.get(tool.as_str()).copied().unwrap_or(0) } else { 0 }
    }

    /// Adds `n` uses if they fit under `limit` (None = unlimited). Pure.
    pub fn take(&mut self, tool: ToolId, n: u32, limit: Option<u32>, day: &str) -> AppResult<()> {
        let Some(limit) = limit else { return Ok(()) };
        let used = self.used(tool, day);
        if used + n > limit {
            let left = limit.saturating_sub(used);
            let what = if tool == ToolId::Recorder { "recordings" } else if tool == ToolId::Screenshot { "screenshots" } else { "files" };
            return Err(AppError::Limit(if left == 0 {
                format!("the free version allows {limit} {what} a day in this app; more tomorrow, or upgrade for no daily limit")
            } else {
                format!("the free version allows {limit} {what} a day in this app; {left} left today")
            }));
        }
        if self.day != day {
            *self = Usage { day: day.to_string(), counts: BTreeMap::new() };
        }
        *self.counts.entry(tool.as_str().to_string()).or_default() += n;
        Ok(())
    }
}

/// App state: today's counts, kept in a small file so restarting the app does not reset them.
pub struct DailyUsage {
    usage: Mutex<Usage>,
    path: Option<PathBuf>,
}

impl DailyUsage {
    pub fn load(path: Option<PathBuf>) -> Self {
        let usage = path.as_ref().and_then(|p| std::fs::read_to_string(p).ok()).and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default();
        Self { usage: Mutex::new(usage), path }
    }

    pub fn used(&self, tool: ToolId, day: &str) -> u32 {
        self.usage.lock().unwrap().used(tool, day)
    }

    pub fn take(&self, tool: ToolId, n: u32, limit: Option<u32>, day: &str) -> AppResult<()> {
        let mut u = self.usage.lock().unwrap();
        u.take(tool, n, limit, day)?;
        if let (Some(p), Ok(json)) = (&self.path, serde_json::to_string(&*u)) {
            if let Some(dir) = p.parent() {
                let _ = std::fs::create_dir_all(dir);
            }
            let _ = std::fs::write(p, json);
        }
        Ok(())
    }
}

/// The day used for counting: local date of the trusted license time.
pub fn day_of(t: chrono::DateTime<chrono::Utc>) -> String {
    t.with_timezone(&chrono::Local).format("%Y-%m-%d").to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_per_app_and_resets_each_day() {
        let mut u = Usage::default();
        assert!(u.take(ToolId::Video, 8, Some(10), "2026-12-08").is_ok());
        let e = u.take(ToolId::Video, 3, Some(10), "2026-12-08").unwrap_err().to_string();
        assert!(e.starts_with("Plan limit:") && e.contains("2 left today"), "{e}");
        assert!(u.take(ToolId::Video, 2, Some(10), "2026-12-08").is_ok());
        assert!(u.take(ToolId::Video, 1, Some(10), "2026-12-08").unwrap_err().to_string().contains("more tomorrow"));
        // Other apps have their own count; a new day starts again.
        assert!(u.take(ToolId::Image, 50, Some(50), "2026-12-08").is_ok());
        assert!(u.take(ToolId::Video, 10, Some(10), "2026-12-09").is_ok());
        assert_eq!(u.used(ToolId::Image, "2026-12-09"), 0);
        // Paid: no limit, nothing counted.
        assert!(u.take(ToolId::Video, 1000, None, "2026-12-09").is_ok());
        assert_eq!(u.used(ToolId::Video, "2026-12-09"), 10);
    }

    #[test]
    fn survives_a_restart() {
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("usage.json");
        DailyUsage::load(Some(p.clone())).take(ToolId::Pdf, 5, Some(20), "2026-12-08").unwrap();
        assert_eq!(DailyUsage::load(Some(p)).used(ToolId::Pdf, "2026-12-08"), 5);
    }

    #[test]
    fn heavier_apps_get_fewer() {
        assert!(free_daily(ToolId::Video) < free_daily(ToolId::Image));
        assert_eq!(free_daily(ToolId::Recorder), 5);
    }
}
